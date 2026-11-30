"""BIST Terminal ek özellik uçları:
- Dolar ($) bazlı mali tablolar ve çeyreklik finansal marj/oran hesapları
- Sektör rakipleriyle çarpan kıyaslaması ve medyan iskonto/prim analizi
- BIST genel temettü ve bedelli/bedelsiz sermaye artırımı takvimi
"""

from __future__ import annotations

import math
import statistics
import threading
import time
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import date
from typing import Any

import borsapy as bp
from fastapi import FastAPI, HTTPException

import mali
import temettu
from core import cached, company_map, fx_history, index_members, note_error, num, safe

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
# 2. Sektör rakipleriyle kıyaslama (Peers)
# --------------------------------------------------------------------------
PEER_FIELDS = {"price": "7", "mcap": "8", "pe": "28", "pb": "30", "ev_ebitda": "29", "roe": "422",
               "div_yield": "33", "upside": "61", "foreign": "40", "ret_1y": "19"}
MIN_PEERS = 3  # medyanla kıyas rozeti için en az bu kadar şirkette değer olmalı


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
        if not any(out.values()):  # dosya alınamadıysa boş sonuç 12 saat saklanmasın
            raise RuntimeError("Borsa İstanbul endeks üyeleri alınamadı")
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


def peer_summary(symbol: str, members: list[dict[str, Any]], me: dict[str, Any] | None) -> dict[str, Any]:
    """Grup medyanları ve hissenin medyana göre farkı. Medyana yalnızca grup üyeleri girer."""
    med = {
        "pe": _pos_median([r.get("pe") for r in members]),
        "pb": _pos_median([r.get("pb") for r in members]),
        "ev_ebitda": _pos_median([r.get("ev_ebitda") for r in members]),
        "roe": _median([r.get("roe") for r in members]),
        "div_yield": _median([r.get("div_yield") for r in members if (r.get("div_yield") or 0) > 0]),
        "ret_1y": _median([r.get("ret_1y") for r in members]),
    }
    used = {k: sum(1 for r in members if r.get(k) is not None and 0 < r[k] < 500) for k in ("pe", "pb", "ev_ebitda")}
    used["roe"] = sum(1 for r in members if r.get("roe") is not None)
    rel: dict[str, float | None] = {}
    for k in ("pe", "pb", "ev_ebitda"):
        mv, sv = (me or {}).get(k), med[k]
        rel[k] = round((mv / sv - 1) * 100, 1) if used[k] >= MIN_PEERS and mv and mv > 0 and sv else None
    return {"median": med, "used": used, "relative_pct": rel}


# --------------------------------------------------------------------------
# 3. Temettü takvimi: hisseleri arka planda tarar, hazır olan kadarını döndürür
# --------------------------------------------------------------------------
_cal_pool = ThreadPoolExecutor(max_workers=6, thread_name_prefix="takvim")
_cal_jobs: dict[str, Any] = {}
_cal_failed: dict[str, float] = {}
_cal_lock = threading.Lock()
CAL_WAIT = 20  # saniye; bu sürede bitmeyenler sonraki istekte gelir
CAL_RETRY = 300  # alınamayan hisse bu kadar saniye sonra yeniden denenir


def collect_corporate(syms: list[str], wait_s: float = CAL_WAIT) -> tuple[dict[str, dict[str, Any]], int, list[str]]:
    """({sembol: veri}, henüz süren istek sayısı, alınamayan semboller)"""
    now = time.time()
    with _cal_lock:
        jobs = {}
        for s in syms:
            if now - _cal_failed.get(s, 0) < CAL_RETRY:
                continue
            if s not in _cal_jobs:
                _cal_jobs[s] = _cal_pool.submit(temettu.fetch_corporate, s)
            jobs[s] = _cal_jobs[s]
    wait(jobs.values(), timeout=wait_s)
    out, pending = {}, 0
    for s, job in jobs.items():
        if not job.done():
            pending += 1
            continue
        with _cal_lock:  # bitti: sonraki istek önbellekten (12 saat) okusun
            if _cal_jobs.get(s) is job:
                _cal_jobs.pop(s)
        try:
            out[s] = job.result()
            _cal_failed.pop(s, None)
        except Exception as e:
            note_error("Temettü takvimi", e)
            _cal_failed[s] = time.time()
    return out, pending, [s for s in syms if s in _cal_failed]


def peer_table(srv: Any) -> dict[str, dict[str, Any]]:
    table, _ = srv.isy_table(list(PEER_FIELDS.values()))
    out = {sym: {"symbol": sym, "name": r["name"] or sym, **{k: r["vals"].get(c) for k, c in PEER_FIELDS.items()}}
           for sym, r in table.items()}
    for r in out.values():
        if r["upside"] is not None and r["upside"] <= -99.9:  # hedef fiyat yok: kaynak 0 sayıp -%100 veriyor
            r["upside"] = None
    return out


def build_peers(srv: Any, symbol: str, sector: str = "") -> dict[str, Any]:
    symbol = symbol.upper().replace(".IS", "")
    try:
        all_map = peer_table(srv)
    except Exception as e:
        note_error("İş Yatırım tarama", e)
        raise HTTPException(502, "Rakip çarpanları alınamadı (İş Yatırım)")
    me = all_map.get(symbol)
    if not me:
        raise HTTPException(404, f"{symbol} için çarpan verisi bulunamadı")
    smap = safe(all_sector_members, {}) or {}

    if sector.startswith("IDX:"):
        code = sector[4:].upper()
        label = f"BIST {dict(PEER_SECTOR_INDICES).get(code, code)} ({code})"
        members = [all_map[s] for s in smap.get(code) or [] if s in all_map]
    elif sector:
        label = sector
        try:
            members = [all_map[s] for s in srv.isy_sector_symbols(sector) if s in all_map]
        except Exception as e:
            note_error("İş Yatırım tarama", e)
            raise HTTPException(502, "Sektör listesi alınamadı (İş Yatırım)")
    else:
        _, found, syms = find_peer_group(symbol) if smap else (None, None, [])
        members, label = [all_map[s] for s in syms if s in all_map], found or ""
        if len(members) < 2:
            label = "Benzer büyüklükteki şirketler"
            size = me.get("mcap") or 0
            ranked = sorted((r for r in all_map.values() if r.get("mcap")), key=lambda r: abs(r["mcap"] - size))
            members = ranked[:20] if size else [me]

    members.sort(key=lambda r: -(r.get("mcap") or 0))
    rows = members[:60]
    if me not in rows:  # başka bir gruba bakılıyorsa hisse tabloda görünür ama medyana girmez
        rows = sorted([*rows, me], key=lambda r: -(r.get("mcap") or 0))
    bist_opts = [{"key": f"IDX:{c}", "label": f"BIST {lbl} ({c})"} for c, lbl in PEER_SECTOR_INDICES if len(smap.get(c) or []) >= 2]
    isy_opts = [{"key": x, "label": x} for x in safe(lambda: cached("isy_sectors", 24 * 3600, bp.sectors, persist=True), []) or []]
    return {"symbol": symbol, "sector": label, "sectors": [{"key": "", "label": "Otomatik (Şirket Sektörü)"}] + bist_opts + isy_opts,
            "target": me, "count": len(members), "rows": rows, **peer_summary(symbol, members, me)}


# --------------------------------------------------------------------------
# FastAPI kayıt noktası
# --------------------------------------------------------------------------
def register(app: FastAPI, srv: Any) -> None:
    @app.get("/api/financials_ext/{symbol}")
    def financials_ext(symbol: str, stmt: str = "income", quarterly: bool = True):
        if stmt not in mali.STMT_PREFIX:
            raise HTTPException(400, "Geçersiz tablo")
        try:
            raw = mali.raw_statements(symbol.upper(), quarterly)
        except Exception as e:
            note_error("İş Yatırım mali tablo", e.__cause__ or e)
            return {"periods": [], "rows": [], "error": "Mali tablo alınamadı"}
        base = mali.statement(raw, stmt, quarterly)
        usd = safe(lambda: mali.usd_rates(base["periods"], mali.usd_daily()), {}) or {}
        return {**base, "usd_rates": usd, "ratios": mali.compute_ratios(raw, quarterly)}

    @app.get("/api/peers/{symbol}")
    def peers(symbol: str, sector: str = ""):
        return build_peers(srv, symbol, sector)

    @app.get("/api/corporate-calendar")
    def corporate_calendar(index: str = "XU100"):
        index = index.upper()
        if index not in ("XU030", "XU050", "XU100"):
            raise HTTPException(400, "Geçersiz endeks")
        members, approx = srv.members_or_fallback(index)
        names = {m["symbol"]: m.get("name") for m in members}
        cmap = safe(company_map, {}) or {}
        table = safe(lambda: srv.isy_table(["7", "33", "28"])[0], {}) or {}
        data, pending, failed = collect_corporate(list(names))
        today = date.today().isoformat()  # önbellekteki veriyle de "yaklaşan" her istekte yeniden belirlenir
        min_date = f"{int(today[:4]) - 1}-01-01"

        divs, splits = [], []
        for sym, d in data.items():
            base = {"symbol": sym, "name": names.get(sym) or cmap.get(sym) or sym}
            px = num((table.get(sym) or {}).get("vals", {}).get("7"))
            for r in d["dividends"]:
                if r["date"] >= min_date and r["amount"] > 0:
                    divs.append({**base, "date": r["date"], "upcoming": r["date"] >= today, "amount": r["amount"],
                                 "net_amount": round(r["amount"] * r["net_adj"] / r["amount_adj"], 4) if r["amount_adj"] else None,
                                 "yield_pct": round(r["amount_adj"] / px * 100, 2) if px else None})
            for r in d["splits"]:
                if r["date"] >= min_date and (r["rights"] or r["bonus_cap"] or r["bonus_div"]):
                    splits.append({**base, **r, "upcoming": r["date"] >= today})

        def order(rows, past):
            return (sorted((x for x in rows if x["upcoming"]), key=lambda x: x["date"])
                    + sorted((x for x in rows if not x["upcoming"]), key=lambda x: x["date"], reverse=True)[:past])

        top = [{"symbol": s, "name": table[s]["name"] or s, "price": table[s]["vals"].get("7"), "pe": table[s]["vals"].get("28"),
                "div_yield": table[s]["vals"]["33"]} for s in names if (table.get(s) or {}).get("vals", {}).get("33")]
        return {"index": index, "approx": approx, "updated": time.strftime("%H:%M"), "total": len(names), "done": len(data),
                "pending": pending, "failed": failed, "dividends": order(divs, 80), "splits": order(splits, 60),
                "top_yielders": sorted(top, key=lambda r: -r["div_yield"])[:25]}
