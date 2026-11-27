"""BIST Terminal veri katmanı: önbellek, kaynak zinciri ve ortak veri çekiciler.

Kaynak önceliği (her biri çalışmazsa sıradaki denenir):
  Fiyat / grafik : TradingView (borsapy) -> Yahoo Finance        (~15 dk gecikmeli)
  Endeks üyeleri : Borsa İstanbul resmi CSV dosyası
  Bildirimler    : KAP (resmi)
  Faiz/enflasyon : TCMB (resmi)
  Fonlar         : TEFAS (resmi, Takasbank)
  Mali tablolar, oranlar, temettü, tarama, VİOP : İş Yatırım
  Kur / altın    : canlidoviz / doviz.com -> Yahoo Finance
"""

import os

# Mac'te python.org Python'u sistem sertifikalarını görmez (CERTIFICATE_VERIFY_FAILED).
# Tüm bağlantıların certifi sertifika paketini kullanmasını sağlıyoruz.
try:
    import certifi

    os.environ.setdefault("SSL_CERT_FILE", certifi.where())
    os.environ.setdefault("WEBSOCKET_CLIENT_CA_BUNDLE", certifi.where())
    os.environ.setdefault("REQUESTS_CA_BUNDLE", certifi.where())
except Exception:  # pragma: no cover
    pass

import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable

import borsapy as bp
import pandas as pd

try:  # yedek kaynak: Yahoo Finance (gecikmeli)
    import yfinance as yf
except Exception:  # pragma: no cover
    yf = None

pool = ThreadPoolExecutor(max_workers=8)

# --------------------------------------------------------------------------
# Hata kaydı (tanı sayfası için)
# --------------------------------------------------------------------------
errors: dict[str, str] = {}


def note_error(source: str, e: Exception) -> None:
    msg = f"{type(e).__name__}: {str(e)[:200]}"
    if errors.get(source) != msg:
        print(f"[uyari] {source} -> {msg}", flush=True)
    errors[source] = msg


# --------------------------------------------------------------------------
# Önbellek
# --------------------------------------------------------------------------
_cache: dict[str, tuple[float, Any]] = {}
_cache_lock = threading.Lock()


def cached(key: str, ttl: float, fn: Callable[[], Any]) -> Any:
    now = time.time()
    with _cache_lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < ttl:
            return hit[1]
    value = fn()
    with _cache_lock:
        _cache[key] = (now, value)
    return value


def clear_cache() -> None:
    with _cache_lock:
        _cache.clear()


def num(v: Any) -> float | None:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) or math.isinf(f) else f


def safe(fn: Callable[[], Any], default: Any = None) -> Any:
    try:
        return fn()
    except Exception:
        return default


def ts_str(idx: Any) -> str:
    return idx.isoformat() if hasattr(idx, "isoformat") else str(idx)


def series(df: Any, col: str = "Close") -> list[dict[str, Any]]:
    """pandas DataFrame -> [{t, v}] (grafik için)."""
    if df is None or getattr(df, "empty", True) or col not in df.columns:
        return []
    out = []
    for idx, val in df[col].items():
        v = num(val)
        if v is not None:
            out.append({"t": ts_str(idx), "v": v})
    return out


def ohlc(df: Any, intraday: bool) -> list[dict[str, Any]]:
    """pandas DataFrame -> mum grafik verisi. Gün içi saatler İstanbul saatine göre gösterilir."""
    if df is None or getattr(df, "empty", True) or "Close" not in df.columns:
        return []
    out = []
    has = {c: c in df.columns for c in ("Open", "High", "Low", "Volume")}
    for idx, row in df.iterrows():
        c = num(row["Close"])
        if c is None:
            continue
        o = num(row["Open"]) if has["Open"] else None
        h = num(row["High"]) if has["High"] else None
        lo = num(row["Low"]) if has["Low"] else None
        o = o if o is not None else c
        h = h if h is not None else max(o, c)
        lo = lo if lo is not None else min(o, c)
        ts = pd.Timestamp(idx)
        if intraday:
            if ts.tzinfo is not None:
                ts = ts.tz_convert("Europe/Istanbul").tz_localize(None)
            t: Any = int(ts.timestamp())  # yerel saat, grafikte UTC gibi gösterilir
        else:
            t = ts.strftime("%Y-%m-%d")
        out.append({"time": t, "open": o, "high": h, "low": lo, "close": c,
                    "volume": num(row["Volume"]) if has["Volume"] else None})
    dedup = {r["time"]: r for r in out}
    return [dedup[k] for k in sorted(dedup)]


# --------------------------------------------------------------------------
# TradingView devre kesici: art arda 3 hata -> 10 dk boyunca deneme
# --------------------------------------------------------------------------
_tv = {"fails": 0, "until": 0.0}


def tv_available() -> bool:
    return time.time() >= _tv["until"]


def tv_ok() -> None:
    _tv["fails"] = 0


_tv_lock = threading.Lock()


def tv_fail(source: str, e: Exception) -> None:
    note_error(source, e)
    with _tv_lock:
        _tv["fails"] += 1
        if _tv["fails"] >= 3 and tv_available():
            _tv["until"] = time.time() + 600
            _tv["fails"] = 0
            print("[bilgi] TradingView 10 dakika devre dışı, Yahoo kullanılıyor", flush=True)


# --------------------------------------------------------------------------
# Fiyatlar
# --------------------------------------------------------------------------
def yahoo_quote(yahoo_symbol: str) -> dict[str, Any]:
    if yf is None:
        raise RuntimeError("yfinance kurulu değil")
    fi = yf.Ticker(yahoo_symbol).fast_info
    last = num(fi["last_price"])
    prev = num(safe(lambda: fi["previous_close"]))
    if last is None:
        raise RuntimeError(f"{yahoo_symbol} için fiyat yok")
    change = last - prev if prev else None
    return {
        "last": last,
        "change": change,
        "pct": (change / prev * 100) if change is not None and prev else None,
        "high": num(safe(lambda: fi["day_high"])),
        "low": num(safe(lambda: fi["day_low"])),
        "volume": num(safe(lambda: fi["last_volume"])),
    }


def stock_quote(symbol: str) -> dict[str, Any]:
    def load():
        if tv_available():
            try:
                info = bp.Ticker(symbol).info
                q = {
                    "last": num(info["last"]),
                    "change": num(safe(lambda: info["change"])),
                    "pct": num(safe(lambda: info["change_percent"])),
                    "high": num(safe(lambda: info["high"])),
                    "low": num(safe(lambda: info["low"])),
                    "volume": num(safe(lambda: info["volume"])),
                }
                if q["last"] is None:
                    raise RuntimeError("boş fiyat")
                tv_ok()
                return {"symbol": symbol, **q}
            except Exception as e:
                tv_fail("TradingView fiyat", e)
        return {"symbol": symbol, **yahoo_quote(f"{symbol}.IS")}

    try:
        return cached(f"q:{symbol}", 60, load)
    except Exception as e:
        note_error("Yahoo fiyat", e)
        return {"symbol": symbol, "error": str(e)[:120]}


INDEX_NAMES = dict(getattr(__import__("borsapy.index", fromlist=["INDICES"]), "INDICES", {}))
INDEX_NAMES.update({"XU100": "BIST 100", "XU030": "BIST 30"})


def index_quote(symbol: str) -> dict[str, Any]:
    name = INDEX_NAMES.get(symbol, symbol)

    def load():
        if tv_available():
            try:
                info = bp.Index(symbol).info
                last = num(info.get("last"))
                if last is None:
                    raise RuntimeError("boş endeks değeri")
                tv_ok()
                return {"symbol": symbol, "name": name, "last": last,
                        "pct": num(info.get("change_percent")), "change": num(info.get("change"))}
            except Exception as e:
                tv_fail("TradingView endeks", e)
        q = yahoo_quote(f"{symbol}.IS")
        return {"symbol": symbol, "name": name, "last": q["last"], "pct": q["pct"], "change": q["change"]}

    try:
        return cached(f"i:{symbol}", 60, load)
    except Exception as e:
        note_error("Yahoo endeks", e)
        return {"symbol": symbol, "name": name, "error": str(e)[:120]}


def _yahoo_frame(df: Any, ticker: str) -> Any:
    """yf.download çıktısından tek bir hissenin tablosunu ayıklar (çok/tek seviyeli sütunlar)."""
    if df is None or df.empty:
        return None
    if isinstance(df.columns, pd.MultiIndex):
        lv0 = df.columns.get_level_values(0)
        lv1 = df.columns.get_level_values(1)
        if ticker in lv0:
            return df[ticker]
        if ticker in lv1:
            return df.xs(ticker, axis=1, level=1)
        return None
    return df


def yahoo_bulk_history(symbols: list[str], period: str, interval: str = "1d") -> dict[str, Any]:
    """Birden çok BIST hissesinin geçmişini tek seferde Yahoo'dan çeker. {sembol: DataFrame}"""
    if yf is None or not symbols:
        return {}
    tickers = [f"{s}.IS" for s in symbols]
    df = yf.download(tickers, period=period, interval=interval, group_by="ticker",
                     auto_adjust=False, progress=False, threads=True)
    out = {}
    for s, t in zip(symbols, tickers):
        sub = _yahoo_frame(df, t)
        if sub is not None and "Close" in sub.columns:
            sub = sub.dropna(subset=["Close"])
            if len(sub):
                out[s] = sub
    return out


def bulk_quotes(symbols: list[str]) -> dict[str, dict[str, Any]]:
    """Çok sayıda hissenin son fiyatı ve günlük değişimi (ısı haritası, tarama için)."""
    symbols = sorted(set(symbols))

    def load():
        res: dict[str, dict[str, Any]] = {}
        try:
            frames = yahoo_bulk_history(symbols, "5d", "1d")
            for s, f in frames.items():
                closes = f["Close"].tolist()
                last = num(closes[-1])
                prev = num(closes[-2]) if len(closes) >= 2 else None
                vol = num(f["Volume"].iloc[-1]) if "Volume" in f.columns else None
                res[s] = {"last": last, "pct": (last / prev - 1) * 100 if last and prev else None,
                          "change": last - prev if last and prev else None, "volume": vol}
        except Exception as e:
            note_error("Yahoo toplu fiyat", e)
        missing = [s for s in symbols if s not in res]
        if missing and len(missing) <= 15:  # birkaç eksik varsa tek tek tamamla
            for q in pool.map(stock_quote, missing):
                if not q.get("error"):
                    res[q["symbol"]] = q
        return res

    return cached("bulk:" + ",".join(symbols), 150, load)


# --------------------------------------------------------------------------
# Geçmiş fiyat
# --------------------------------------------------------------------------
PERIOD_INTERVAL = {"1d": "5m", "5d": "30m", "1mo": "1d", "3mo": "1d", "6mo": "1d", "1y": "1d", "2y": "1d", "5y": "1wk"}


def price_df(kind: str, symbol: str, period: str, interval: str):
    """Hisse/endeks geçmişi: önce TradingView, olmazsa Yahoo."""
    sym = symbol.upper()
    if tv_available():
        try:
            df = (bp.Ticker(sym) if kind == "stock" else bp.Index(sym)).history(period=period, interval=interval)
            if df is not None and len(df) >= 2:
                tv_ok()
                return df
            raise RuntimeError("boş geçmiş")
        except Exception as e:
            tv_fail("TradingView geçmiş", e)
    if yf is None:
        return None
    try:
        return yf.Ticker(f"{sym}.IS").history(period=period, interval=interval)
    except Exception as e:
        note_error("Yahoo geçmiş", e)
        return None


# --------------------------------------------------------------------------
# Kur ve emtia: (anahtar, ad, birim, borsapy varlığı, Yahoo sembolü)
# --------------------------------------------------------------------------
ASSETS = [
    ("USD", "USD/TRY", "₺", "USD", "USDTRY=X"),
    ("EUR", "EUR/TRY", "₺", "EUR", "EURTRY=X"),
    ("GBP", "GBP/TRY", "₺", "GBP", "GBPTRY=X"),
    ("gram-altin", "Gram Altın", "₺", "gram-altin", None),
    ("ceyrek-altin", "Çeyrek Altın", "₺", "ceyrek-altin", None),
    ("ons-altin", "Ons Altın", "$", None, "GC=F"),
    ("gram-gumus", "Gram Gümüş", "₺", "gram-gumus", None),
    ("BRENT", "Brent Petrol", "$", "BRENT", "BZ=F"),
    ("WTI", "WTI Petrol", "$", "WTI", "CL=F"),
]
ASSET_BY_KEY = {a[0]: a for a in ASSETS}


def fx_quote(key: str) -> dict[str, Any]:
    _, name, unit, bp_asset, ysym = ASSET_BY_KEY[key]
    base = {"symbol": key, "name": name, "unit": unit}

    def load():
        if bp_asset:
            try:
                fx = bp.FX(bp_asset)
                last = num(fx.current.get("last"))
                if last is None:
                    raise RuntimeError("boş fiyat")
                prev = None
                hist = safe(lambda: fx.history(period="5d"))
                if hist is not None and not hist.empty and "Close" in hist.columns:
                    closes = [num(c) for c in hist["Close"].tolist() if num(c) is not None]
                    if len(closes) >= 2:
                        prev = closes[-2]
                pct = (last / prev - 1) * 100 if last and prev else None
                return {**base, "last": last, "pct": pct}
            except Exception as e:
                note_error(f"Kur {name}", e)
                if not ysym:
                    raise
        q = yahoo_quote(ysym)
        return {**base, "last": q["last"], "pct": q["pct"]}

    try:
        return cached(f"fx:{key}", 120, load)
    except Exception as e:
        return {**base, "error": str(e)[:120]}


def fx_history(key: str, period: str) -> list[dict[str, Any]]:
    _, name, _, bp_asset, ysym = ASSET_BY_KEY[key]
    interval = PERIOD_INTERVAL[period]
    if bp_asset:
        try:
            pts = series(bp.FX(bp_asset).history(period=period, interval=interval if interval in ("1d", "1wk") else "1d"))
            if len(pts) >= 2:
                return pts
            raise RuntimeError("boş geçmiş")
        except Exception as e:
            note_error(f"Kur geçmiş {name}", e)
    if ysym and yf is not None:
        try:
            return series(yf.Ticker(ysym).history(period=period, interval=interval))
        except Exception as e:
            note_error(f"Yahoo kur geçmiş {name}", e)
    return []


# --------------------------------------------------------------------------
# Makro (TCMB)
# --------------------------------------------------------------------------
def policy_history():
    """TCMB 1 hafta repo geçmişi, tarihe göre sıralı (en yeni sonda)."""
    def load():
        df = bp.TCMB().history("policy")
        col = "lending" if "lending" in df.columns else df.columns[-1]
        return df.sort_index()[col].dropna()

    return cached("policy_hist", 3600, load)


def policy_rate() -> float | None:
    # Kütüphanenin "ilk satır en yeni" varsayımına güvenmiyoruz: en yeni tarihi alıyoruz
    try:
        s = policy_history()
        return num(s.iloc[-1]) if len(s) else None
    except Exception as e:
        note_error("TCMB faiz", e)
        return None


def inflation_latest() -> dict[str, Any] | None:
    return cached("inf", 3600, lambda: safe(lambda: bp.Inflation().latest("tufe")))


# --------------------------------------------------------------------------
# Şirket listesi ve endeks üyeleri
# --------------------------------------------------------------------------
def companies_list() -> list[dict[str, str]]:
    def load():
        df = bp.companies()
        return [{"ticker": str(r["ticker"]), "name": str(r["name"])} for _, r in df.iterrows()]

    return cached("companies", 24 * 3600, load)


def company_name(symbol: str) -> str | None:
    for c in safe(companies_list, []) or []:
        if c["ticker"] == symbol:
            return c["name"]
    return None


def index_members(index: str) -> list[dict[str, str]]:
    """Borsa İstanbul'un resmi endeks bileşenleri dosyasından."""
    def load():
        return [{"symbol": c["symbol"], "name": c.get("name", "")} for c in bp.Index(index).components]

    return cached(f"members:{index}", 12 * 3600, load)
