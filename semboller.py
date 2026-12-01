"""Sembol gerçekten var mı? Yanlış yazılan kod listeye, portföye ya da alarma eklenmesin.

"missing" (yok) demek için iki kaynağın da açıkça "yok" demesi gerekir:
  1. TradingView'in güncel BIST listesi (hisseler, borsa fonları)
  2. Yahoo Finance (TradingView'de olmayan gerçek kodlar için, ör. ISATR)
Kaynaklara ulaşılamazsa sonuç "unknown" olur; gerçek bir hisseye yanlışlıkla "yok" denmez.
KAP şirket listesi kullanılmaz: borsa fonları içinde yok, işlem görmeyen şirketler ise var.
"""

from __future__ import annotations

import json
import re
import urllib.error
import urllib.parse
import urllib.request

import core
from core import ASSET_BY_KEY, INDEX_NAMES, cached, note_error

FRESH = 10 * 60  # "yok" demeden önce liste en fazla bu kadar eski olabilir (yeni halka arzlar)


def is_index(symbol: str) -> bool:
    return symbol in INDEX_NAMES or re.fullmatch(r"X[A-Z0-9]{4}", symbol) is not None


def yahoo_has(symbol: str) -> bool:
    """Yahoo'nun açık yanıtı. "Not Found" dışındaki her hata exception olur: sembol yok sayılmaz."""
    def load() -> bool:
        req = urllib.request.Request(
            f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}.IS?range=5d&interval=1d",
            headers={"User-Agent": "Mozilla/5.0"})
        try:
            with urllib.request.urlopen(req, timeout=8) as r:
                meta = json.load(r)["chart"]["result"][0]["meta"]
        except urllib.error.HTTPError as e:
            if e.code == 404 and (json.loads(e.read())["chart"]["error"] or {}).get("code") == "Not Found":
                return False
            raise
        if meta.get("regularMarketPrice") is None:
            raise RuntimeError("Yahoo yanıtında fiyat yok")
        return True

    return cached(f"yahoo_var:{symbol}", FRESH, load)


def _listed(symbol: str) -> str:
    codes, age = None, 0.0
    try:
        codes, age = core.traded_symbols()
        if symbol not in codes and age > FRESH:
            codes, age = core.traded_symbols(FRESH)
    except Exception as e:
        note_error("BIST sembol listesi", e)
    if codes and symbol in codes:
        return "ok"
    try:
        if yahoo_has(symbol):
            return "ok"
    except Exception as e:
        note_error("Yahoo sembol kontrolü", e)
        return "unknown"
    return "missing" if codes and age <= FRESH else "unknown"


def check(symbol: str, kind: str, fund_info) -> str:
    """"ok", "missing" ya da "unknown". fund_info: TEFAS'tan fon bilgisi getiren işlev."""
    if kind == "fx":
        return "ok" if symbol in ASSET_BY_KEY else "missing"
    if kind == "fund":
        if not re.fullmatch(r"[A-Z0-9]{2,6}", symbol):
            return "missing"
        try:
            return "ok" if fund_info(symbol) else "unknown"
        except Exception as e:
            if type(e).__name__ == "DataNotAvailableError":  # TEFAS yanıt verdi: böyle bir fon yok
                return "missing"
            note_error("TEFAS fon kontrolü", e)
            return "unknown"
    if not re.fullmatch(r"[A-Z0-9]{2,10}", symbol):
        return "missing"
    if kind == "index":
        if symbol in INDEX_NAMES:
            return "ok"
        if not is_index(symbol):
            return "missing"
        try:  # TradingView listesinde endeks yok; yalnızca Yahoo'ya sorulur
            return "ok" if yahoo_has(symbol) else "missing"
        except Exception as e:
            note_error("Yahoo sembol kontrolü", e)
            return "unknown"
    return _listed(symbol)


NOUN = {"stock": "kağıt", "index": "endeks", "fund": "fon", "fx": "varlık"}


def problem(symbol: str, kind: str, status: str) -> str:
    if status == "missing":
        return f"{symbol}: böyle bir {NOUN[kind]} yok, eklenmedi"
    return f"{symbol} şu an kontrol edilemedi, eklenmedi. Birazdan tekrar dene."
