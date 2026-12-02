"""Alım-satım geçmişi: pozisyonlar, satıştan kazanç ve gerçek getiri (ağdan ve dosyadan bağımsız hesaplar).

Portföydeki adet ve maliyet her zaman işlemlerden hesaplanır.
  acilis   : işlem geçmişi başlamadan önceki pozisyon. Tarihi bilinmiyorsa date None olur; tarih uydurulmaz.
  al / sat : tarihli alım ve satım (fee: komisyon, TL)
  bedelsiz : bedelsiz gelen pay (price 0); toplam maliyet değişmez, birim maliyet düşer
Maliyet yöntemi ağırlıklı ortalamadır. Alış komisyonu maliyete eklenir, satış komisyonu kazançtan düşülür.
"""

from __future__ import annotations

from bisect import bisect_right
from datetime import date, timedelta
from typing import Any, Iterable

EPS = 1e-9
MAX_GAP = 10  # gün: işlem gününde fiyat yoksa en fazla bu kadar sonraki ilk fiyat kabul edilir
PRICE_LIMIT = 0.35  # işlem fiyatı o günkü piyasa fiyatından bundan fazla farklıysa hesaba katılmaz

Key = tuple[str, str]  # (tür, sembol)


class TradeError(ValueError):
    """Kullanıcıya gösterilecek açıklamayla geçersiz işlem."""


def tr_date(iso: str) -> str:
    """2026-11-05 -> 05.11.2026"""
    return ".".join(reversed(iso.split("-")))


def key_of(t: dict[str, Any]) -> Key:
    return (t.get("kind") or "stock", t["symbol"])


def ordered(trades: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    """Tarihsiz başlangıç pozisyonları, sonra tarih sırası. Aynı gün içinde kayıt sırası korunur."""
    return sorted(trades, key=lambda t: t.get("date") or "")


def openings(portfolio: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    """Tarihi bilinmeyen eski pozisyonları başlangıç pozisyonuna çevirir. Kimlikler sabittir: kaydedilene
    kadar her okumada aynı sonuç çıkar."""
    merged: dict[Key, list[float]] = {}
    for p in portfolio:
        qty, cost = float(p.get("qty") or 0), float(p.get("cost") or 0)
        if p.get("symbol") and qty > EPS:
            m = merged.setdefault((p.get("type") or "stock", p["symbol"]), [0.0, 0.0])
            m[0] += qty
            m[1] += cost
    return [{"id": f"acilis-{kind}-{sym}", "type": "acilis", "kind": kind, "symbol": sym, "date": None,
             "qty": qty, "price": cost / qty, "fee": 0.0} for (kind, sym), (qty, cost) in merged.items()]


def compute(trades: Iterable[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    """{"positions": [{symbol, qty, cost, type}], "sales": [...]}. Eldekinden fazla satışta TradeError."""
    held: dict[Key, list[float]] = {}
    sales = []
    for t in ordered(trades):
        k, qty, price, fee = key_of(t), float(t["qty"]), float(t["price"]), float(t.get("fee") or 0)
        h = held.setdefault(k, [0.0, 0.0])  # adet, toplam maliyet
        when = tr_date(t["date"]) if t.get("date") else "başlangıç"
        if t["type"] in ("acilis", "al"):
            h[0] += qty
            h[1] += qty * price + fee
        elif t["type"] == "bedelsiz":
            if h[0] <= EPS:
                raise TradeError(f"{k[1]}: {when} tarihinde elde pay yokken bedelsiz eklenemez")
            h[0] += qty
        else:
            if qty > h[0] + max(EPS, h[0] * 1e-9):
                raise TradeError(f"{k[1]}: {when} tarihinde elde {h[0]:g} adet var, {qty:g} adet satılamaz")
            avg = h[1] / h[0]
            cost = h[1] if h[0] - qty <= EPS else avg * qty
            gain = qty * price - fee - cost
            sales.append({"id": t["id"], "date": t["date"], "symbol": k[1], "kind": k[0], "qty": qty, "price": price,
                          "avg": avg, "gain": gain, "pct": gain / cost * 100 if cost > 0 else None})
            h[0] -= qty
            h[1] -= cost
            if h[0] <= EPS:
                h[0] = h[1] = 0.0
    return {"positions": [{"symbol": s, "qty": q, "cost": round(max(c, 0.0), 8), "type": kind}
                          for (kind, s), (q, c) in held.items() if q > EPS], "sales": sales}


def bonus_factors(trades: list[dict[str, Any]]) -> dict[str, float]:
    """Tek varlığın bedelsiz işlemleri: {işlem kimliği: pay sayısının kaç katına çıktığı}."""
    qty, out = 0.0, {}
    for t in ordered(trades):
        if t["type"] == "bedelsiz":
            out[t["id"]] = (qty + t["qty"]) / qty if qty > EPS else 1.0
        qty += -t["qty"] if t["type"] == "sat" else t["qty"]
    return out


def _price_at(days: list[str], prices: dict[str, float], day: str) -> float | None:
    """O günkü ya da önceki son fiyat; yoksa en fazla MAX_GAP gün sonraki ilk fiyat."""
    i = bisect_right(days, day)
    if i:
        return prices[days[i - 1]]
    limit = (date.fromisoformat(day) + timedelta(days=MAX_GAP)).isoformat()
    return prices[days[0]] if days and days[0] <= limit else None


def performance(trades: list[dict[str, Any]], prices: dict[Key, dict[str, float]], bench: dict[str, float],
                today: str) -> dict[str, Any]:
    """Zaman ağırlıklı gerçek getiri (%) ve aynı günlerde BIST 100. Temettüler iki tarafta da yoktur.

    Günlük getiri iki adımdır; böylece para ekleyip çekmek getiriyi değiştirmez:
      1. önceki günden gelen paylar: (satılmayanların kapanış değeri + eski paylardan satış parası) / önceki değer
      2. o gün alınanlar: (gün sonu değeri + o gün alınıp satılanların parası) / (1. adımda kalan paylar + alışa giren para)
    Tek adımda (önceki değer + giren para)'ya bölmek, alış yapılan gün eldeki payların getirisini olduğundan küçük
    gösterir. Aynı gün hem alış hem satış varsa önce eski paylar satılmış sayılır. Elde hiçbir şey yokken iki taraf
    da sabit kalır.
    Fiyat geçmişi bedelsizlere göre düzeltilmiş gelir; bu yüzden işlemdeki adet ve fiyat da sonraki bedelsizlere göre
    düzeltilir. Doğru hesaplanamayan varlık tahmin edilmez, nedeniyle birlikte "excluded" listesine yazılır.
    """
    groups: dict[Key, list[dict[str, Any]]] = {}
    for t in ordered(trades):
        groups.setdefault(key_of(t), []).append(t)
    excluded, used = [], {}
    for k, ts in groups.items():
        def skip(why: str, k: Key = k) -> None:
            excluded.append({"symbol": k[1], "kind": k[0], "reason": why})

        if any(not t.get("date") for t in ts):
            skip("alış tarihi bilinmiyor")
            continue
        px = {d: v for d, v in (prices.get(k) or {}).items() if v and v > 0}
        days = sorted(px)
        if len(days) < 2 or _price_at(days, px, ts[0]["date"]) is None:
            skip("fiyat geçmişi ilk işlem tarihine kadar gitmiyor")
            continue
        if days[0] > ts[0]["date"] and (date.fromisoformat(days[0]) - date.fromisoformat(ts[0]["date"])).days > MAX_GAP:
            skip("fiyat geçmişi ilk işlem tarihine kadar gitmiyor")
            continue
        factors, later, adjusted, bad = bonus_factors(ts), 1.0, [], None
        for t in reversed(ts):
            if t["type"] == "bedelsiz":
                later *= factors[t["id"]]  # bu tarihten önceki işlemlere uygulanır; kendisi adedi değiştirmez
                continue
            qty, price = t["qty"] * later, t["price"] / later
            market = _price_at(days, px, t["date"])
            if market and abs(price / market - 1) > PRICE_LIMIT:
                bad = t
            adjusted.append({**t, "qty": qty, "price": price})
        if bad:
            skip(f"{tr_date(bad['date'])} işlemindeki fiyat o günkü piyasa fiyatından çok farklı (yanlış fiyat ya da eksik bedelsiz kaydı olabilir)")
            continue
        used[k] = (adjusted[::-1], days, px)

    empty = {"days": [], "portfolio": [], "xu100": [], "excluded": excluded, "start": None, "invested": 0.0,
             "returned": 0.0, "value": 0.0, "gain": 0.0}
    if not used:
        return empty
    start = min(ts[0]["date"] for ts, _, _ in used.values())
    trade_days = {t["date"] for ts, _, _ in used.values() for t in ts}
    days = sorted({d for _, ds, _ in used.values() for d in ds if start <= d <= today} | {d for d in trade_days if d <= today})
    if not days:
        return empty
    by_day: dict[str, list[tuple[Key, dict[str, Any]]]] = {}
    for k, (ts, _, _) in used.items():
        for t in ts:
            by_day.setdefault(t["date"], []).append((k, t))

    bench_days = sorted(d for d, v in bench.items() if v)
    has_bench = bool(bench_days) and _price_at(bench_days, bench, start) is not None
    qty: dict[Key, float] = {k: 0.0 for k in used}
    prev_value, idx, bidx, prev_bench = 0.0, 1.0, 1.0, None
    invested = returned = value = 0.0
    out_p, out_b = [], []
    for d in days:
        money_in = out_old = out_new = 0.0
        old = dict(qty)  # önceki günden gelen ve henüz satılmamış paylar
        for k, t in by_day.get(d, []):
            fee = float(t.get("fee") or 0)
            if t["type"] == "sat":
                from_old = min(max(old[k], 0.0), t["qty"])
                cash = t["qty"] * t["price"] - fee
                out_old += cash * from_old / t["qty"]
                out_new += cash * (1 - from_old / t["qty"])
                old[k] -= from_old
                qty[k] -= t["qty"]
            else:
                qty[k] += t["qty"]
                money_in += t["qty"] * t["price"] + fee
        value = kept = 0.0
        for k, (_, ds, px) in used.items():
            price = (_price_at(ds, px, d) or 0.0) if max(qty[k], old[k]) > EPS else 0.0
            value += max(qty[k], 0.0) * price
            kept += max(old[k], 0.0) * price
        if prev_value > EPS:
            idx *= (kept + out_old) / prev_value
        if money_in > EPS:
            idx *= (value + out_new) / (kept + money_in)
        b = _price_at(bench_days, bench, d) if has_bench else None
        if b and prev_bench and prev_value > EPS:  # yalnızca önceki günden elde pozisyon varken işler
            bidx *= b / prev_bench
        prev_bench = b or prev_bench
        prev_value = value
        invested += money_in
        returned += out_old + out_new
        out_p.append((idx - 1) * 100)
        out_b.append((bidx - 1) * 100 if has_bench else None)
    return {"days": days, "portfolio": out_p, "xu100": out_b, "excluded": excluded, "start": start,
            "invested": invested, "returned": returned, "value": value, "gain": value + returned - invested}
