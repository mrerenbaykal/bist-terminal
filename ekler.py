"""BIST Terminal ek özellik uçları:
- Dolar ($) bazlı mali tablolar ve çeyreklik finansal marj/oran hesapları
- Sektör rakipleriyle çarpan kıyaslaması ve medyan iskonto/prim analizi
- BIST genel temettü ve bedelli/bedelsiz sermaye artırımı takvimi
"""

from __future__ import annotations

import math
import re
import statistics
import time
from typing import Any

import borsapy as bp
from fastapi import FastAPI, HTTPException

from core import (
    cached, company_map, fx_history, index_members, note_error,
    num, pool, safe, ts_str, yf,
)

# Alt sektör endeksleri (geniş XUSIN/XUMAL sona bırakılır ki önce spesifik sektör bulunsun)
PEER_SECTOR_INDICES: list[tuple[str, str]] = [
    ("XBANK", "Bankacılık"),
    ("XHOLD", "Holding ve Yatırım"),
    ("XULAS", "Ulaştırma"),
    ("XTCRT", "Ticaret / Perakende"),
    ("XGIDA", "Gıda ve İçecek"),
    ("XUTEK", "Teknoloji"),
    ("XBLSM", "Bilişim"),
    ("XKMYA", "Kimya, Petrol, Plastik"),
    ("XMANA", "Metal Ana Sanayi"),
    ("XMESY", "Metal Eşya, Makine"),
    ("XTAST", "Taş ve Toprak (Çimento/Cam)"),
    ("XELKT", "Elektrik / Enerji"),
    ("XGMYO", "Gayrimenkul Yatırım Ortaklığı"),
    ("XSGRT", "Sigorta"),
    ("XFINK", "Finansal Kiralama ve Faktoring"),
    ("XINSA", "İnşaat"),
    ("XTRZM", "Turizm"),
    ("XTEKS", "Tekstil, Deri"),
    ("XKAGT", "Orman, Kağıt, Basım"),
    ("XMADN", "Madencilik"),
    ("XILTM", "İletişim"),
    ("XSPOR", "Spor"),
    ("XUSIN", "Sınai"),
    ("XUMAL", "Mali"),
]


# --------------------------------------------------------------------------
# 1. Dolar bazlı mali tablolar ve çeyreklik marj / rasyo hesapları
# --------------------------------------------------------------------------
def _usd_daily_map() -> list[tuple[str, float]]:
    """Son ~10 yıllık günlük USD/TRY kapanışları [(YYYY-MM-DD, kur), ...] sıralı."""
    def load() -> list[tuple[str, float]]:
        pts: dict[str, float] = {}
        for p in safe(lambda: fx_history("USD", "5y"), []) or []:
            d = str(p.get("t", ""))[:10]
            v = num(p.get("v"))
            if len(d) == 10 and v:
                pts[d] = v
        if yf is not None:
            try:
                df = yf.Ticker("USDTRY=X").history(period="10y", interval="1d")
                for idx, val in (df["Close"].items() if df is not None and "Close" in df.columns else []):
                    d = ts_str(idx)[:10]
                    v = num(val)
                    if len(d) == 10 and v:
                        pts.setdefault(d, v)
            except Exception as e:
                note_error("Yahoo USD 10Y", e)
        return sorted(pts.items())

    return cached("usd_10y_map", 12 * 3600, load, persist=True)


def _period_end_date(period_str: str) -> str | None:
    """'2026/9', '2026/09', '2025/12', '2025' -> 'YYYY-MM-DD'."""
    m = re.search(r"(\d{4})\D*(\d{1,2})?\D*$", str(period_str).strip())
    if not m:
        return None
    y = int(m.group(1))
    mo = int(m.group(2)) if m.group(2) else 12
    if re.search(r"[QÇ]", str(period_str), re.I) and 1 <= mo <= 4:
        mo = mo * 3
    mo = max(1, min(12, mo))
    last_day = {1: 31, 2: 29 if y % 4 == 0 else 28, 3: 31, 4: 30, 5: 31, 6: 30,
                7: 31, 8: 31, 9: 30, 10: 31, 11: 30, 12: 31}[mo]
    return f"{y:04d}-{mo:02d}-{last_day:02d}"


def _period_month(period_str: str) -> int:
    m = re.search(r"(\d{4})\D*(\d{1,2})?\D*$", str(period_str).strip())
    if not m or not m.group(2):
        return 12
    mo = int(m.group(2))
    if re.search(r"[QÇ]", str(period_str), re.I) and 1 <= mo <= 4:
        return mo * 3
    return max(1, min(12, mo))


def usd_rates_for_periods(periods: list[str]) -> dict[str, dict[str, float | None]]:
    """Her bilanço dönemi için dönem sonu ve dönem ortalaması USD/TRY kurunu bulur."""
    daily = _usd_daily_map()
    if not daily:
        return {}
    out: dict[str, dict[str, float | None]] = {}
    for p in periods:
        end_d = _period_end_date(p)
        if not end_d:
            continue
        end_rate = None
        for d, v in daily:
            if d <= end_d:
                end_rate = v
            else:
                break
        if end_rate is None and daily:
            end_rate = daily[0][1]
        y = int(end_d[:4])
        mo = int(end_d[5:7])
        start_d = f"{y:04d}-{max(1, mo - 2):02d}-01"
        window = [v for d, v in daily if start_d <= d <= end_d]
        avg_rate = sum(window) / len(window) if window else end_rate
        out[str(p)] = {
            "end": round(end_rate, 4) if end_rate else None,
            "avg": round(avg_rate, 4) if avg_rate else None,
        }
    return out


def _find_row(rows: list[dict[str, Any]], patterns: list[str]) -> list[float | None] | None:
    for pat in patterns:
        rx = re.compile(pat, re.I)
        for r in rows:
            if rx.search(str(r.get("item", ""))):
                return r.get("values")
    return None


def _deaccumulate_quarters(periods: list[str], vals: list[float | None] | None) -> list[float | None] | None:
    """İş Yatırım kümülatif gelir tablosunu (3, 6, 9, 12 ay) tekil çeyreklere ayırır.
    periods eskiden yeniye sıralı olmalıdır."""
    if not vals:
        return None
    out: list[float | None] = []
    for i, v in enumerate(vals):
        if v is None:
            out.append(None)
            continue
        mo = _period_month(periods[i])
        if mo in (6, 9, 12) and i > 0 and vals[i - 1] is not None:
            prev_mo = _period_month(periods[i - 1])
            prev_yr = str(periods[i - 1])[:4]
            cur_yr = str(periods[i])[:4]
            if cur_yr == prev_yr and mo - prev_mo == 3:
                out.append(v - vals[i - 1])
                continue
        out.append(v)
    return out


def compute_financial_ratios(inc: dict[str, Any], bal: dict[str, Any], quarterly: bool) -> dict[str, Any]:
    """Gelir tablosu ve bilançodan çeyreklik/yıllık marj ve finansal oran serileri üretir."""
    inc_p = [str(p) for p in (inc.get("periods") or [])]
    inc_r = inc.get("rows") or []
    bal_p = [str(p) for p in (bal.get("periods") or [])]
    bal_r = bal.get("rows") or []
    if not inc_p and not bal_p:
        return {"periods": [], "series": []}

    if len(inc_p) > 1 and inc_p[0] > inc_p[-1]:
        inc_p = list(reversed(inc_p))
        inc_r = [{**r, "values": list(reversed(r["values"]))} for r in inc_r]
    if len(bal_p) > 1 and bal_p[0] > bal_p[-1]:
        bal_p = list(reversed(bal_p))
        bal_r = [{**r, "values": list(reversed(r["values"]))} for r in bal_r]

    periods = inc_p or bal_p
    rev_raw = _find_row(inc_r, [r"^satış gelirleri$", r"hasılat", r"satış gelir", r"net satış", r"faiz gelirleri"])
    gp_raw = _find_row(inc_r, [r"^brüt kar", r"ticari faaliyetlerden brüt", r"brüt kâr", r"net faiz geliri"])
    op_raw = _find_row(inc_r, [r"^esas faaliyet kar", r"faaliyet karı", r"esas faaliyet kâr"])
    da_raw = _find_row(inc_r, [r"amortisman", r"itfa"])
    net_raw = _find_row(inc_r, [r"ana ortaklık payları$", r"sürdürülen faaliyetler dönem kar", r"dönem net kar", r"dönem karı \(zararı\)", r"net dönem kar"])

    rev = _deaccumulate_quarters(inc_p, rev_raw) if quarterly else rev_raw
    gp = _deaccumulate_quarters(inc_p, gp_raw) if quarterly else gp_raw
    op = _deaccumulate_quarters(inc_p, op_raw) if quarterly else op_raw
    da = _deaccumulate_quarters(inc_p, da_raw) if quarterly else da_raw
    net = _deaccumulate_quarters(inc_p, net_raw) if quarterly else net_raw

    bal_idx = {p: i for i, p in enumerate(bal_p)}
    ca_raw = _find_row(bal_r, [r"^dönen varlıklar$"])
    cl_raw = _find_row(bal_r, [r"^kısa vadeli yükümlülükler$"])
    eq_raw = _find_row(bal_r, [r"ana ortaklığa ait özkaynaklar", r"^özkaynaklar$", r"toplam özkaynak"])
    cash_raw = _find_row(bal_r, [r"^nakit ve nakit benzerleri$"])
    fin_st = _find_row(bal_r, [r"^finansal borçlar$"])
    debt_rows = [r["values"] for r in bal_r if re.search(r"^finansal borçlar$|kısa vadeli borçlanmalar|uzun vadeli borçlanmalar", str(r.get("item", "")), re.I)]

    def bval(arr: list[float | None] | None, p: str) -> float | None:
        i = bal_idx.get(p)
        return arr[i] if arr is not None and i is not None and i < len(arr) else None

    def pct_div(a: float | None, b: float | None) -> float | None:
        if a is None or b is None or b <= 0:
            return None
        v = (a / b) * 100
        return round(v, 2) if abs(v) < 500 else None

    gross_m, ebitda_m, net_m, roe_s, cur_r, netdebt_eq = [], [], [], [], [], []
    for i, p in enumerate(periods):
        r_v = rev[i] if rev and i < len(rev) else None
        g_v = gp[i] if gp and i < len(gp) else None
        o_v = op[i] if op and i < len(op) else None
        d_v = abs(da[i]) if da and i < len(da) and da[i] is not None else 0.0
        n_v = net[i] if net and i < len(net) else None
        eb_v = (o_v + d_v) if o_v is not None else None

        gross_m.append(pct_div(g_v, r_v))
        ebitda_m.append(pct_div(eb_v, r_v))
        net_m.append(pct_div(n_v, r_v))

        eq_v = bval(eq_raw, p)
        if n_v is not None and eq_v and eq_v > 0:
            if quarterly and net and i >= 3 and all(net[j] is not None for j in range(i - 3, i + 1)):
                ttm_net = sum(net[j] for j in range(i - 3, i + 1) if net[j] is not None)
            else:
                ttm_net = n_v * (4 if quarterly else 1)
            rv = (ttm_net / eq_v) * 100
            roe_s.append(round(rv, 2) if abs(rv) < 500 else None)
        else:
            roe_s.append(None)

        ca_v, cl_v = bval(ca_raw, p), bval(cl_raw, p)
        cur_r.append(round(ca_v / cl_v, 2) if ca_v is not None and cl_v and cl_v > 0 else None)

        bi = bal_idx.get(p)
        if bi is not None and debt_rows and eq_v and eq_v > 0:
            tot_debt = sum((dr[bi] or 0.0) for dr in debt_rows if bi < len(dr) and dr[bi] is not None)
            cash_v = bval(cash_raw, p) or 0.0
            nd = ((tot_debt - cash_v) / eq_v) * 100
            netdebt_eq.append(round(nd, 1) if abs(nd) < 2000 else None)
        elif fin_st is not None and eq_v and eq_v > 0:
            fd = bval(fin_st, p)
            cash_v = bval(cash_raw, p) or 0.0
            netdebt_eq.append(round(((fd - cash_v) / eq_v) * 100, 1) if fd is not None else None)
        else:
            netdebt_eq.append(None)

    candidates = [
        {"key": "gross_margin", "label": "Brüt kâr marjı", "unit": "%", "values": gross_m},
        {"key": "ebitda_margin", "label": "FAVÖK marjı", "unit": "%", "values": ebitda_m},
        {"key": "net_margin", "label": "Net kâr marjı", "unit": "%", "values": net_m},
        {"key": "roe", "label": "Özsermaye kârlılığı (ROE)", "unit": "%", "values": roe_s},
        {"key": "current_ratio", "label": "Cari oran", "unit": "×", "values": cur_r},
        {"key": "netdebt_eq", "label": "Net borç / Özkaynak", "unit": "%", "values": netdebt_eq},
    ]
    valid = [s for s in candidates if any(v is not None for v in s["values"])]
    return {"periods": periods, "series": valid}


# --------------------------------------------------------------------------
# 2. Sektör rakipleriyle kıyaslama (Peers)
# --------------------------------------------------------------------------
PEER_CRITS = [
    ("7", "0", "1000000", "False"),
    ("8", "0", "100000000", "False"),
    ("28", "-100000", "100000", "False"),
    ("30", "-10000", "10000", "False"),
    ("29", "-10000", "10000", "False"),
    ("422", "-10000", "10000", "False"),
    ("33", "0", "1000", "False"),
    ("61", "-1000", "10000", "False"),
    ("40", "0", "100", "False"),
    ("19", "-100", "100000", "False"),
]


def _median(vals: list[float]) -> float | None:
    clean = [v for v in vals if v is not None and not math.isnan(v)]
    return round(statistics.median(clean), 2) if clean else None


def _pos_median(vals: list[float]) -> float | None:
    clean = [v for v in vals if v is not None and 0 < v < 500]
    return round(statistics.median(clean), 2) if clean else None


def all_sector_members() -> dict[str, list[str]]:
    """Borsa İstanbul CSV'si tek dosyadır; sıralı çağrılınca ilk endekste indirilir, diğer 23 endeks bellekten <1 ms'de okunur."""
    def _load() -> dict[str, list[str]]:
        out: dict[str, list[str]] = {}
        for code, _ in PEER_SECTOR_INDICES:
            ms = safe(lambda c=code: index_members(c), []) or []
            out[code] = [m["symbol"] for m in ms if m.get("symbol")]
        return out

    return cached("peer_sector_members", 12 * 3600, _load, persist=True)


def find_peer_group(symbol: str) -> tuple[str | None, str | None, list[str]]:
    smap = all_sector_members()
    for code, label in PEER_SECTOR_INDICES:
        syms = smap.get(code) or []
        if symbol in syms and len(syms) >= 2:
            return code, f"BIST {label} ({code})", syms
    return None, None, []


def gold_gram_daily(period: str, usd_map: dict[str, float]) -> dict[str, float]:
    """Gram altın geçmişi (TL): önce borsapy gram-altin, eksikse Ons Altın * USD/TRY / 31.1035."""
    pts = safe(lambda: fx_history("gram-altin", period), []) or []
    out = {str(p["t"])[:10]: float(p["v"]) for p in pts if num(p.get("v")) is not None and len(str(p.get("t", ""))) >= 10}
    if len(out) >= 5:
        return out
    ons = safe(lambda: fx_history("ons-altin", period), []) or []
    for p in ons:
        d = str(p.get("t", ""))[:10]
        v = num(p.get("v"))
        u = usd_map.get(d)
        if v and u:
            out[d] = round(v * u / 31.1034768, 4)
    return out


# --------------------------------------------------------------------------
# FastAPI kayıt noktası
# --------------------------------------------------------------------------
def register(app: FastAPI) -> None:
    import server as srv

    def full_isy_map(sector: str | None = None) -> dict[str, dict[str, Any]]:
        key = f"isy_peers:{sector or 'ALL'}"

        def load():
            rows = srv.screener_raw(PEER_CRITS, sector=sector)
            out = {}
            for r in rows:
                v = r["vals"]
                out[r["symbol"]] = {
                    "symbol": r["symbol"],
                    "name": r.get("name") or r["symbol"],
                    "price": v.get("7"),
                    "mcap": v.get("8"),
                    "pe": v.get("28"),
                    "pb": v.get("30"),
                    "ev_ebitda": v.get("29"),
                    "roe": v.get("422"),
                    "div_yield": v.get("33"),
                    "upside": v.get("61"),
                    "foreign": v.get("40"),
                    "ret_1y": v.get("19"),
                }
            return out

        return cached(key, 3 * 3600, load, persist=(sector is None))

    @app.get("/api/financials_ext/{symbol}")
    def financials_ext(symbol: str, stmt: str = "income", quarterly: bool = True):
        symbol = symbol.upper()
        f_base = pool.submit(srv.financials, symbol, stmt, quarterly)
        f_inc = f_base if stmt == "income" else pool.submit(lambda: safe(lambda: srv.financials(symbol, "income", quarterly), {}) or {})
        f_bal = f_base if stmt == "balance" else pool.submit(lambda: safe(lambda: srv.financials(symbol, "balance", quarterly), {}) or {})
        base = f_base.result()
        periods = [str(p) for p in (base.get("periods") or [])]
        usd = safe(lambda: usd_rates_for_periods(periods), {}) or {}
        inc, bal = f_inc.result(), f_bal.result()
        ratios = safe(lambda: compute_financial_ratios(inc, bal, quarterly), {"periods": [], "series": []})
        return {**base, "usd_rates": usd, "ratios": ratios}

    @app.get("/api/peers/{symbol}")
    def peers(symbol: str, sector: str = ""):
        symbol = symbol.upper().replace(".IS", "")
        f_all = pool.submit(lambda: safe(lambda: full_isy_map(None), {}) or {})
        f_smap = pool.submit(all_sector_members)
        all_map = f_all.result()
        smap = f_smap.result()

        chosen_label = ""
        peer_rows: list[dict[str, Any]] = []

        if sector.startswith("IDX:"):
            idx_code = sector[4:].upper()
            lbl = dict(PEER_SECTOR_INDICES).get(idx_code, idx_code)
            chosen_label = f"BIST {lbl} ({idx_code})"
            syms = smap.get(idx_code) or []
            peer_rows = [all_map[s] for s in syms if s in all_map]
            if symbol in all_map and all(r["symbol"] != symbol for r in peer_rows):
                peer_rows.append(all_map[symbol])
        elif sector:
            sec_map = safe(lambda: full_isy_map(sector), {}) or {}
            chosen_label = sector
            peer_rows = list(sec_map.values())
            if symbol in all_map and symbol not in sec_map:
                peer_rows.append(all_map[symbol])
        else:
            code, label, syms = find_peer_group(symbol)
            if syms and all_map:
                chosen_label = label or code or ""
                peer_rows = [all_map[s] for s in syms if s in all_map]
            if len(peer_rows) < 2 and all_map:
                target_mc = (all_map.get(symbol) or {}).get("mcap") or 0
                ranked = sorted(
                    (r for r in all_map.values() if r.get("mcap")),
                    key=lambda r: abs((r["mcap"] or 0) - target_mc),
                )[:20]
                peer_rows = ranked
                chosen_label = "Benzer Büyüklükteki Şirketler"

        bist_opts = [
            {"key": f"IDX:{code}", "label": f"BIST {lbl} ({code})"}
            for code, lbl in PEER_SECTOR_INDICES
            if len(smap.get(code) or []) >= 2
        ]
        sectors_list = safe(lambda: cached("isy_sectors", 24 * 3600, bp.sectors, persist=True), []) or []
        isy_opts = [{"key": s, "label": s} for s in sectors_list]

        peer_rows.sort(key=lambda r: -(r.get("mcap") or 0))
        med = {
            "pe": _pos_median([r.get("pe") for r in peer_rows]),
            "pb": _pos_median([r.get("pb") for r in peer_rows]),
            "ev_ebitda": _pos_median([r.get("ev_ebitda") for r in peer_rows]),
            "roe": _median([r.get("roe") for r in peer_rows if r.get("roe") is not None]),
            "div_yield": _median([r.get("div_yield") for r in peer_rows if (r.get("div_yield") or 0) > 0]),
            "ret_1y": _median([r.get("ret_1y") for r in peer_rows if r.get("ret_1y") is not None]),
        }
        me = next((r for r in peer_rows if r["symbol"] == symbol), all_map.get(symbol))
        rel: dict[str, float | None] = {}
        if me:
            for k in ("pe", "pb", "ev_ebitda"):
                mv, sv = me.get(k), med.get(k)
                rel[k] = round((mv / sv - 1) * 100, 1) if mv and mv > 0 and sv and sv > 0 else None
        return {
            "symbol": symbol,
            "sector": chosen_label,
            "sectors": [{"key": "", "label": "Otomatik (Şirket Sektörü)"}] + bist_opts + isy_opts,
            "target": me,
            "median": med,
            "relative_pct": rel,
            "count": len(peer_rows),
            "rows": peer_rows[:60],
        }

    @app.get("/api/corporate-calendar")
    def corporate_calendar(index: str = "XU100"):
        index = index.upper()
        if index not in ("XU030", "XU050", "XU100"):
            raise HTTPException(400, "Geçersiz endeks")

        def load():
            members, approx = srv.members_or_fallback(index)
            syms = [m["symbol"] for m in members]
            nmap = {m["symbol"]: m.get("name", "") for m in members}
            cmap = safe(company_map, {}) or {}
            isy_all = safe(lambda: full_isy_map(None), {}) or {}
            today = time.strftime("%Y-%m-%d")
            min_date = f"{int(today[:4]) - 1}-01-01"

            divs_out: list[dict[str, Any]] = []
            splits_out: list[dict[str, Any]] = []

            def fetch_one(sym: str):
                return sym, safe(lambda: srv.dividends(sym), {"dividends": [], "splits": []})

            for sym, d in pool.map(fetch_one, syms):
                nm = nmap.get(sym) or cmap.get(sym) or (isy_all.get(sym) or {}).get("name") or sym
                px = num((isy_all.get(sym) or {}).get("price"))
                for r in (d.get("dividends") or [])[:4]:
                    dt = str(r.get("date") or "")[:10]
                    if dt and dt >= min_date and (r.get("amount") or 0) > 0:
                        amt = float(r["amount"])
                        net_amt = amt * (float(r["net"]) / float(r["gross"])) if r.get("gross") and r.get("net") else amt * 0.9
                        divs_out.append({
                            "symbol": sym,
                            "name": nm,
                            "date": dt,
                            "upcoming": dt >= today,
                            "amount": round(amt, 4),
                            "net_amount": round(net_amt, 4),
                            "gross_rate": r.get("gross"),
                            "yield_pct": round((amt / px) * 100, 2) if px else None,
                        })
                for r in (d.get("splits") or [])[:3]:
                    dt = str(r.get("date") or "")[:10]
                    if dt and dt >= min_date and any(r.get(k) for k in ("rights", "bonus_cap", "bonus_div")):
                        splits_out.append({
                            "symbol": sym,
                            "name": nm,
                            "date": dt,
                            "upcoming": dt >= today,
                            "rights": r.get("rights"),
                            "bonus_cap": r.get("bonus_cap"),
                            "bonus_div": r.get("bonus_div"),
                            "capital": r.get("capital"),
                        })

            upcoming_d = sorted([x for x in divs_out if x["upcoming"]], key=lambda x: x["date"])
            past_d = sorted([x for x in divs_out if not x["upcoming"]], key=lambda x: x["date"], reverse=True)
            upcoming_s = sorted([x for x in splits_out if x["upcoming"]], key=lambda x: x["date"])
            past_s = sorted([x for x in splits_out if not x["upcoming"]], key=lambda x: x["date"], reverse=True)

            top_yielders = sorted(
                (r for r in isy_all.values() if r["symbol"] in set(syms) and (r.get("div_yield") or 0) > 0),
                key=lambda r: -(r.get("div_yield") or 0),
            )[:25]

            return {
                "index": index,
                "approx": approx,
                "updated": time.strftime("%H:%M"),
                "dividends": upcoming_d + past_d[:80],
                "splits": upcoming_s + past_s[:60],
                "top_yielders": top_yielders,
            }

        return cached(f"corpcal:{index}", 6 * 3600, load, persist=True)
