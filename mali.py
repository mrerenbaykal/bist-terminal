"""Mali tablolar: İş Yatırım'dan kalem koduyla çekme, USD/TRY kurları, marj ve oranlar.

borsapy'nin get_income_stmt / get_balance_sheet işlevleri bilinçli olarak kullanılmıyor:
- Dönemleri 4'erli çekip satırları ADLARINA göre birleştiriyor. "Finansal Borçlar" gibi bilançoda iki kez
  geçen kalemler çoğalıyor ve kısa/uzun vadeli borçların dönemleri birbirine karışıyor.
- 3. çeyreği aralıktan önce hiç istemiyor; şirketler kasımda açıklıyor.
Burada her kalem benzersiz kodu (itemCode) ile eşleştirilir ve açıklanmış en yeni dönem istenir.
"""

from __future__ import annotations

import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from typing import Any

import borsapy as bp

from core import cached, fx_history, note_error, num, safe, ts_str, yf

STMT_PREFIX = {"income": ("3",), "balance": ("1", "2"), "cashflow": ("4",)}
GROUPS = ("XI_29", "UFRS")  # sanayi şirketleri, bankalar
BATCH = 4  # kaynak tek istekte en fazla 4 dönem veriyor
SHOWN = {True: 8, False: 6}  # ekrandaki dönem sayısı (çeyreklik / yıllık)

# Ortak havuzu (core.pool) bekleyen isteklerle kilitlememek için ayrı havuz
_pool = ThreadPoolExecutor(max_workers=6, thread_name_prefix="mali")


# --------------------------------------------------------------------------
# Çekme
# --------------------------------------------------------------------------
def period_list(quarterly: bool, today: date | None = None) -> list[tuple[int, int]]:
    """Yeniden eskiye (yıl, ay) dönemleri. Henüz açıklanmamış olanlar sonradan ayıklanır.
    Çeyreklikte 16 dönem istenir: ekrandaki 8 çeyreğin her biri için 4 çeyreklik toplam gerekir."""
    today = today or date.today()
    if not quarterly:
        return [(today.year - 1 - i, 12) for i in range(2 * BATCH)]
    y, m = today.year, (today.month - 1) // 3 * 3  # biten son çeyrek
    out = []
    for _ in range(4 * BATCH):
        if m <= 0:
            y, m = y - 1, 12
        out.append((y, m))
        m -= 3
    return out


def _fetch_batch(symbol: str, group: str, batch: list[tuple[int, int]]) -> list[dict[str, Any]]:
    prov = bp.Ticker(symbol)._get_isyatirim()
    params: dict[str, Any] = {"companyCode": symbol, "exchange": "TRY", "financialGroup": group}
    for i, (y, m) in enumerate(batch, 1):
        params[f"year{i}"], params[f"period{i}"] = y, m
    last: Exception | None = None
    for _ in range(2):
        try:
            data = prov._get(f"{prov.BASE_URL}/Data.aspx/MaliTablo", params=params).json()
            if not isinstance(data, dict):
                raise RuntimeError("beklenmeyen yanıt")
            return data.get("value") or []
        except Exception as e:
            last = e
    raise RuntimeError(f"{symbol} mali tablo alınamadı") from last


def merge_batches(batches: list[tuple[list[tuple[int, int]], list[dict[str, Any]]]], quarterly: bool) -> dict[str, Any]:
    """Grupları kalem koduyla birleştirir; hiç verisi olmayan (açıklanmamış) dönemleri atar."""
    periods = [p for ps, _ in batches for p in ps]
    labels = [f"{y}Q{m // 3}" if quarterly else str(y) for y, m in periods]
    items: dict[str, dict[str, Any]] = {}
    off = 0
    for ps, rows in batches:
        for r in rows:
            code = str(r.get("itemCode") or "")
            if not code:
                continue
            it = items.setdefault(code, {"code": code, "item": str(r.get("itemDescTr") or r.get("itemDescEng") or code),
                                         "values": [None] * len(periods)})
            for i in range(len(ps)):
                it["values"][off + i] = num(r.get(f"value{i + 1}"))
        off += len(ps)
    keep = [i for i in range(len(periods)) if any(it["values"][i] for it in items.values())]
    return {"periods": [labels[i] for i in keep],
            "items": [{**it, "values": [it["values"][i] for i in keep]} for it in items.values()]}


def raw_statements(symbol: str, quarterly: bool) -> dict[str, Any]:
    """Üç tablonun tamamı, bütün dönemler (yeniden eskiye). Eksik grup varsa hata verir, eksik veri önbelleğe girmez."""
    def load():
        periods = period_list(quarterly)
        chunks = [periods[i:i + BATCH] for i in range(0, len(periods), BATCH)]
        for group in GROUPS:
            first = _fetch_batch(symbol, group, chunks[0])
            if not first:
                continue
            rest = list(_pool.map(lambda c: _fetch_batch(symbol, group, c), chunks[1:]))
            merged = merge_batches(list(zip(chunks, [first, *rest])), quarterly)
            if merged["periods"]:
                return {"group": group, **merged}
        raise RuntimeError(f"{symbol} mali tablo bulunamadı")

    return cached(f"mali:{symbol}:{quarterly}", 6 * 3600, load)


def statement(raw: dict[str, Any], stmt: str, quarterly: bool) -> dict[str, Any]:
    n = SHOWN[quarterly]
    rows = [{"code": it["code"], "item": it["item"], "values": it["values"][:n]} for it in raw["items"]
            if it["code"].startswith(STMT_PREFIX[stmt]) and any(v is not None for v in it["values"][:n])]
    return {"periods": raw["periods"][:n], "rows": rows, "group": raw["group"]}


# --------------------------------------------------------------------------
# USD/TRY kurları
# --------------------------------------------------------------------------
def usd_daily() -> list[tuple[str, float]]:
    """Son ~10 yıllık günlük USD/TRY kapanışları, tarihe göre sıralı."""
    def load() -> list[tuple[str, float]]:
        pts: dict[str, float] = {}
        if yf is not None:
            try:
                df = yf.Ticker("USDTRY=X").history(period="10y", interval="1d")
                for idx, val in df["Close"].items():
                    v = num(val)
                    if v:
                        pts[ts_str(idx)[:10]] = v
            except Exception as e:
                note_error("Yahoo USD 10Y", e)
        if len(pts) < 250:  # yedek: haftalık seri (günlüğe karıştırılmaz, ortalamayı bozmasın)
            pts = {str(p["t"])[:10]: p["v"] for p in safe(lambda: fx_history("USD", "5y"), []) or [] if num(p.get("v"))}
        if len(pts) < 50:
            raise RuntimeError("USD/TRY geçmişi alınamadı")
        return sorted(pts.items())

    return [(d, v) for d, v in cached("usd_daily_v2", 12 * 3600, load, persist=True)]


def _period_month(period: str) -> int:
    m = re.search(r"(\d{4})\D*(\d{1,2})?\D*$", str(period).strip())
    if not m or not m.group(2):
        return 12
    mo = int(m.group(2))
    if re.search(r"[QÇ]", str(period), re.I) and 1 <= mo <= 4:
        mo *= 3
    return max(1, min(12, mo))


def _period_end_date(period: str) -> str | None:
    """'2026Q3', '2026/9', '2025' -> dönemin son günü (YYYY-MM-DD)."""
    m = re.search(r"(\d{4})", str(period))
    if not m:
        return None
    y, mo = int(m.group(1)), _period_month(period)
    nxt = date(y + (mo == 12), mo % 12 + 1, 1)
    return date.fromordinal(nxt.toordinal() - 1).isoformat()


def usd_rates(periods: list[str], daily: list[tuple[str, float]]) -> dict[str, dict[str, float | None]]:
    """end: dönem sonu kuru (bilanço). avg: YILBAŞINDAN dönem sonuna ortalama kur (gelir tablosu ve nakit
    akışı yılbaşından beri birikimli olduğu için). Seri dönemi kapsamıyorsa None döner, tahmin edilmez."""
    out: dict[str, dict[str, float | None]] = {}
    for p in periods:
        end = _period_end_date(p)
        if not end or not daily:
            continue
        start = f"{end[:4]}-01-01"
        covered = daily[0][0] <= f"{end[:4]}-01-10" and daily[-1][0] >= end[:8] + "20"
        window = [v for d, v in daily if start <= d <= end]
        upto = [v for d, v in daily if d <= end]
        out[str(p)] = {"end": round(upto[-1], 4) if upto and covered else None,
                       "avg": round(sum(window) / len(window), 4) if window and covered else None}
    return out


# --------------------------------------------------------------------------
# Marj ve oranlar
# --------------------------------------------------------------------------
def deaccumulate(periods: list[str], vals: list[float | None] | None) -> list[float | None] | None:
    """Yılbaşından birikimli değerleri tekil çeyreğe çevirir (periods eskiden yeniye).
    Aynı yılın önceki çeyreği yoksa None: 9 aylık toplam tek çeyrek gibi gösterilmez."""
    if not vals:
        return None
    out: list[float | None] = []
    for i, v in enumerate(vals):
        mo = _period_month(periods[i])
        if v is None or mo == 3:
            out.append(v)
        elif i and vals[i - 1] is not None and periods[i - 1][:4] == periods[i][:4] and mo - _period_month(periods[i - 1]) == 3:
            out.append(v - vals[i - 1])
        else:
            out.append(None)
    return out


def compute_ratios(raw: dict[str, Any], quarterly: bool) -> dict[str, Any]:
    """Sanayi şirketleri (XI_29) için marj ve oran serileri, eskiden yeniye.

    FAVÖK = Net Faaliyet Kârı (3H: brüt kâr − pazarlama − genel yönetim − Ar-Ge) + Amortisman (nakit akışı).
    Net borç = kısa + uzun vadeli finansal borçlar − nakit − kısa vadeli finansal yatırımlar.
    Çeyreklikte ROE son 4 çeyreğin net kârıyla hesaplanır; 4 çeyrek yoksa boş kalır.
    """
    if raw.get("group") != "XI_29":
        return {"periods": [], "series": []}
    periods = list(reversed(raw["periods"]))
    by = {it["code"]: list(reversed(it["values"])) for it in raw["items"]}
    n = len(periods)

    def col(*codes: str) -> list[float | None]:
        """İlk dolu (hepsi sıfır/boş olmayan) kalem."""
        return next((by[c] for c in codes if any(by.get(c) or [])), [None] * n)

    def flow(vals: list[float | None]) -> list[float | None]:
        return (deaccumulate(periods, vals) or vals) if quarterly else vals

    rev, gross, op, net = flow(col("3C")), flow(col("3D")), flow(col("3H")), flow(col("3Z", "3L"))
    da = flow([abs(v) if v is not None else None for v in col("4CAB", "4B")])
    cur_a, cur_l, equity = col("1A"), col("2A"), col("2O", "2N")
    cash, invest, st_debt, lt_debt = (by.get(c) or [None] * n for c in ("1AA", "1AB", "2AA", "2BA"))

    def pct(a: float | None, b: float | None, limit: float = 500) -> float | None:
        if a is None or b is None or b <= 0:
            return None
        v = a / b * 100
        return round(v, 2) if abs(v) < limit else None

    cols: dict[str, list[float | None]] = {k: [] for k in ("gross_margin", "ebitda_margin", "net_margin", "roe", "current_ratio", "netdebt_eq")}
    for i in range(n):
        ebitda = op[i] + da[i] if op[i] is not None and da[i] is not None else None
        cols["gross_margin"].append(pct(gross[i], rev[i]))
        cols["ebitda_margin"].append(pct(ebitda, rev[i]))
        cols["net_margin"].append(pct(net[i], rev[i]))
        if quarterly:
            last4 = net[i - 3:i + 1] if i >= 3 else []
            # Arada açıklanmamış çeyrek varsa 4 sütun 1 yıl etmez
            span = (int(periods[i][:4]) * 12 + _period_month(periods[i])) - (int(periods[i - 3][:4]) * 12 + _period_month(periods[i - 3])) if last4 else 0
            profit = sum(last4) if last4 and span == 9 and all(v is not None for v in last4) else None
        else:
            profit = net[i]
        cols["roe"].append(pct(profit, equity[i]))
        cols["current_ratio"].append(round(cur_a[i] / cur_l[i], 2) if cur_a[i] is not None and cur_l[i] and cur_l[i] > 0 else None)
        has_debt = st_debt[i] is not None or lt_debt[i] is not None
        nd = (st_debt[i] or 0) + (lt_debt[i] or 0) - (cash[i] or 0) - (invest[i] or 0) if has_debt else None
        cols["netdebt_eq"].append(pct(nd, equity[i], 2000))

    meta = [("gross_margin", "Brüt kâr marjı", "%"), ("ebitda_margin", "FAVÖK marjı", "%"), ("net_margin", "Net kâr marjı", "%"),
            ("roe", "Özsermaye kârlılığı (ROE)", "%"), ("current_ratio", "Cari oran", "×"), ("netdebt_eq", "Net borç / Özkaynak", "%")]
    k = SHOWN[quarterly]
    series = [{"key": key, "label": label, "unit": unit, "values": cols[key][-k:]} for key, label, unit in meta]
    return {"periods": periods[-k:], "series": [s for s in series if any(v is not None for v in s["values"])]}
