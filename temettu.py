"""Temettü ve sermaye artırımı verisi, bedelsiz düzeltmesi ve 12 aylık net temettü tahmini."""

from __future__ import annotations

import json
from datetime import date, timedelta
from typing import Any

import borsapy as bp

from core import cached

DEFAULT_NET = 0.85  # net oran kaynakta yoksa: %15 stopaj
MATCH_DAYS = 60  # ilan edilen ödeme, geçen yılın bu kadar yakın tarihli ödemesinin yerine geçer


def fetch_corporate(symbol: str) -> dict[str, list[dict[str, Any]]]:
    """Temettüler ve sermaye artırımları tek istekte, yeniden eskiye. Hata olursa exception verir
    (boş sonuç "temettü yok" sanılıp önbelleğe girmesin).

    borsapy'nin dividends/splits özellikleri her hisse için şirket sayfasını da açtığından ve aynı yanıtı
    iki kez indirdiğinden ~8 sn sürüyordu; doğrudan istek ~0,3 sn.
    """
    def load():
        prov = bp.Ticker(symbol)._get_isyatirim()
        payload = {"hisseKodu": symbol, "hisseTanimKodu": "", "yil": 0, "zaman": "HEPSI", "endeksKodu": "09", "sektorKodu": ""}
        headers = {"Content-Type": "application/json; charset=UTF-8", "Accept": "application/json, text/javascript, */*; q=0.01",
                   "X-Requested-With": "XMLHttpRequest", "Referer": "https://www.isyatirim.com.tr/",
                   "Origin": "https://www.isyatirim.com.tr", "User-Agent": "Mozilla/5.0"}
        last: Exception | None = None
        for _ in range(2):
            try:
                r = prov._client.post(f"{prov.STOCK_INFO_URL}/GetSermayeArttirimlari", content=json.dumps(payload),
                                      headers=headers, timeout=12)
                r.raise_for_status()
                data = r.json()
                if not isinstance(data, dict) or "d" not in data:
                    raise RuntimeError("beklenmeyen yanıt")
                break
            except Exception as e:
                last = e
        else:
            raise RuntimeError(f"{symbol} temettü verisi alınamadı") from last
        divs = [{"date": d.strftime("%Y-%m-%d"), "amount": float(r["Amount"]), "gross": float(r["GrossRate"]),
                 "net": float(r["NetRate"]), "total": float(r["TotalDividend"])}
                for d, r in prov._parse_dividends(data).iterrows()]
        splits = [{"date": d.strftime("%Y-%m-%d"), "capital": float(r["Capital"]), "rights": float(r["RightsIssue"]),
                   "bonus_cap": float(r["BonusFromCapital"]), "bonus_div": float(r["BonusFromDividend"])}
                  for d, r in prov._parse_capital_increases(data).iterrows()]
        return {"dividends": adjust_for_bonus(divs, splits), "splits": splits}

    return cached(f"kurumsal:{symbol}", 12 * 3600, load, persist=True)


def adjust_for_bonus(divs: list[dict[str, Any]], splits: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Her temettüye bugünkü hisse başına karşılığını ekler (amount_adj brüt, net_adj net).
    Temettüden sonra (ya da aynı gün) yapılan bedelsizler hisse sayısını artırdığı için tutar bölünür."""
    out = []
    for r in divs:
        factor = 1.0
        for s in splits:
            if s["date"] >= r["date"]:
                factor *= 1 + ((s.get("bonus_cap") or 0) + (s.get("bonus_div") or 0)) / 100
        ratio = r["net"] / r["gross"] if r.get("gross") and r.get("net") else DEFAULT_NET
        adj = (r.get("amount") or 0) / factor
        out.append({**r, "amount_adj": round(adj, 6), "net_adj": round(adj * ratio, 6)})
    return out


def trailing_gross(divs: list[dict[str, Any]], today: date) -> float:
    """Son 12 ayda ödenen brüt temettü, bugünkü hisse başına."""
    lo, hi = (today - timedelta(days=365)).isoformat(), today.isoformat()
    return sum(r["amount_adj"] for r in divs if lo < r["date"] <= hi)


def project_next_year(divs: list[dict[str, Any]], today: date) -> list[dict[str, Any]]:
    """Önümüzdeki 12 ayın hisse başı ödemeleri.

    - İlan edilmiş (tarihi gelecekte olan) ödemeler olduğu gibi alınır.
    - Son 12 ayda yapılan ödemelerin bir yıl sonra aynen tekrarlanacağı varsayılır. İlan edilmiş bir ödeme,
      tarihi yakın olan tekrarın yerine geçer; aynı temettü iki kez sayılmaz.
    """
    horizon = today + timedelta(days=365)
    parsed = [(date.fromisoformat(r["date"]), r) for r in divs if r.get("amount_adj")]
    announced = [(d, r) for d, r in parsed if today < d <= horizon]
    repeats = [(d + timedelta(days=365), r) for d, r in parsed if today - timedelta(days=365) < d <= today]
    for d, _ in sorted(announced, key=lambda x: x[0]):
        near = [x for x in repeats if abs((x[0] - d).days) <= MATCH_DAYS]
        if near:
            repeats.remove(min(near, key=lambda x: abs((x[0] - d).days)))
    rows = [(d, r, "ilan") for d, r in announced] + [(d, r, "tahmin") for d, r in repeats]
    return [{"date": d.isoformat(), "gross": r["amount_adj"], "net": r["net_adj"], "status": st}
            for d, r, st in sorted(rows, key=lambda x: x[0])]
