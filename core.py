"""EB Terminal veri katmanı: önbellek, kaynak zinciri ve ortak veri çekiciler.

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

import hashlib
import json
import math
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable

import borsapy as bp
import pandas as pd

from paths import CACHE_DIR

try:  # yedek kaynak: Yahoo Finance (gecikmeli)
    import yfinance as yf
except Exception:  # pragma: no cover
    yf = None

# Ağ istekleri için ortak iş havuzu. Sayfalar aynı anda 10-20 kaynağa gittiği için 8 işçi darboğaz oluyordu.
pool = ThreadPoolExecutor(max_workers=16, thread_name_prefix="veri")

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
#   - Aynı anahtar için aynı anda gelen istekler kaynağa tek bir çağrı yapar (yığılma olmaz).
#   - Kaynak hata verirse süresi geçmiş ama elde olan veri gösterilir (STALE_MAX süresince).
#   - persist=True olan yavaş değişen veriler diske de yazılır; uygulama yeniden açıldığında
#     ilk ekran beklemeden dolar.
# --------------------------------------------------------------------------
_cache: dict[str, tuple[float, Any]] = {}
_cache_lock = threading.Lock()
_inflight: dict[str, list[Any]] = {}  # anahtar -> [Lock, aktif istek sayısı]
STALE_MAX = 24 * 3600  # hata durumunda bellekteki eski veri en fazla bu kadar eski olabilir
DISK_STALE_MAX = 7 * 24 * 3600  # diskteki eski veri için sınır
MAX_ENTRIES = 3000


def _disk_path(key: str):
    return CACHE_DIR / (hashlib.sha1(key.encode("utf-8")).hexdigest() + ".json")


def _disk_get(key: str) -> tuple[float, Any] | None:
    try:
        d = json.loads(_disk_path(key).read_text(encoding="utf-8"))
        return (float(d["t"]), d["v"]) if d.get("k") == key else None
    except Exception:
        return None


def _disk_put(key: str, ts: float, value: Any) -> None:
    try:
        path = _disk_path(key)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps({"k": key, "t": ts, "v": value}, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)
    except Exception as e:  # önbellek yazılamazsa uygulama yine çalışır
        note_error("Disk önbelleği", e)


def _prune() -> None:
    """Bellekteki önbellek büyüdüğünde en eski yarısını atar (çağıran _cache_lock'u tutar)."""
    if len(_cache) <= MAX_ENTRIES:
        return
    for k, _ in sorted(_cache.items(), key=lambda kv: kv[1][0])[: len(_cache) // 2]:
        _cache.pop(k, None)


def cached(key: str, ttl: float, fn: Callable[[], Any], persist: bool = False) -> Any:
    with _cache_lock:
        hit = _cache.get(key)
        if hit and time.time() - hit[0] < ttl:
            return hit[1]
        entry = _inflight.get(key)
        if entry is None:
            entry = [threading.Lock(), 0]
            _inflight[key] = entry
        entry[1] += 1
    try:
        with entry[0]:
            with _cache_lock:  # beklerken başka bir istek doldurmuş olabilir
                hit = _cache.get(key)
            if hit and time.time() - hit[0] < ttl:
                return hit[1]
            stale_limit = STALE_MAX
            if hit is None and persist:
                hit = _disk_get(key)
                stale_limit = DISK_STALE_MAX
                if hit and time.time() - hit[0] < ttl:
                    with _cache_lock:
                        _cache[key] = hit
                    return hit[1]
            try:
                value = fn()
            except Exception:
                if hit and time.time() - hit[0] < stale_limit:
                    return hit[1]
                raise
            now = time.time()
            with _cache_lock:
                _cache[key] = (now, value)
                _prune()
            if persist:
                _disk_put(key, now, value)
            return value
    finally:
        with _cache_lock:
            entry[1] -= 1
            if entry[1] == 0:
                _inflight.pop(key, None)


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
    """Başarılı istek: hata sayacı sıfırlanır; TradingView geçici olarak kapatıldıysa hemen yeniden açılır."""
    with _tv_lock:
        if not tv_available():
            print("[bilgi] TradingView yeniden çalışıyor", flush=True)
        _tv.update(fails=0, until=0.0)


# Her istek ayrı bağlantı açar; açılışta hepsi birden gidince TradingView "çok fazla istek" (429) diyor
_tv_gate = threading.BoundedSemaphore(6)


def tv_call(fn: Callable[[], Any]) -> Any:
    with _tv_gate:
        return fn()


class NoData(RuntimeError):
    """Kaynak çalışıyor ama bu sembol/dönem için yeterli veri yok."""


_tv_lock = threading.Lock()


def tv_fail(source: str, e: Exception) -> None:
    note_error(source, e)
    if isinstance(e, NoData) or type(e).__name__ in ("TickerNotFoundError", "DataNotAvailableError"):
        return  # verisi olmayan tek bir sembol, TradingView'i bütün uygulama için kapatmasın
    with _tv_lock:
        _tv["fails"] += 1
        if _tv["fails"] >= 3 and tv_available():
            _tv["until"] = time.time() + 600
            _tv["fails"] = 0
            print("[bilgi] TradingView 10 dakika devre dışı, Yahoo kullanılıyor", flush=True)


# --------------------------------------------------------------------------
# İşlem gören BIST kodları (hisseler ve borsa fonları), TradingView'den tek istekte
# --------------------------------------------------------------------------
_codes: dict[str, Any] = {"t": 0.0, "set": frozenset(), "retry": 0.0}


def traded_symbols(max_age: float = 6 * 3600) -> tuple[frozenset[str], float]:
    """(kodlar, listenin yaşı - saniye). Kaynağa ulaşılamazsa eldeki eski liste döner; yaşına bakılmalıdır."""
    def load() -> dict[str, Any]:
        if time.time() < _codes["retry"]:
            raise RuntimeError("BIST sembol listesi az önce alınamadı")
        try:
            body = json.dumps({"columns": ["name"], "range": [0, 5000]}).encode()
            req = urllib.request.Request("https://scanner.tradingview.com/turkey/scan", data=body,
                                         headers={"User-Agent": "Mozilla/5.0", "Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=8) as r:
                data = json.load(r)
            codes = sorted({x["d"][0] for x in data["data"] if x["s"].startswith("BIST:")})
            if len(codes) < 300 or len(data["data"]) < data["totalCount"]:
                raise RuntimeError(f"BIST sembol listesi eksik geldi ({len(codes)})")
        except Exception:
            _codes["retry"] = time.time() + 30  # kaynak kapalıyken her kontrol yeniden beklemesin
            raise
        return {"t": time.time(), "codes": codes}

    got = cached("bist_kodlari", max_age, load, persist=True)
    if got["t"] != _codes["t"]:
        _codes.update(t=got["t"], set=frozenset(got["codes"]))
    return _codes["set"], time.time() - got["t"]


def tv_lacks(symbol: str) -> bool:
    """Güncel TradingView listesinde olmadığı kesin mi? İstek atmaz; liste henüz yüklenmediyse False.
    Olmayan kod TradingView'de ~10 sn bekletir ve hata sayılıp fiyat kaynağını herkes için kapatabilir."""
    return (time.time() - _codes["t"] < 24 * 3600 and symbol not in _codes["set"]
            and symbol not in INDEX_NAMES and not (len(symbol) == 5 and symbol[0] == "X"))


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
        if tv_available() and not tv_lacks(symbol):
            try:
                info = tv_call(lambda: bp.Ticker(symbol).info)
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
                info = tv_call(lambda: bp.Index(symbol).info)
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

    return cached("bulk:" + ",".join(symbols), 55, load)  # Piyasa ekranı dakikada bir yenilenir


# --------------------------------------------------------------------------
# Geçmiş fiyat
# --------------------------------------------------------------------------
PERIOD_INTERVAL = {"1d": "5m", "5d": "30m", "1mo": "1d", "3mo": "1d", "6mo": "1d", "1y": "1d", "2y": "1d", "5y": "1wk"}


TV_PROBE_EVERY = 15  # saniye
_tv_probe_lock = threading.Lock()
_tv_probe = {"last": 0.0}


PERIOD_MONTHS = {"1mo": 1, "3mo": 3, "6mo": 6, "1y": 12, "2y": 24, "5y": 60}


def trim_period(df: Any, period: str, today: Any = None) -> Any:
    """TradingView geçmişini gerçek takvim dönemine kırpar.

    borsapy dönemi gün sayısı kadar ÇUBUK olarak ister: "1y" için 365 işlem günü (~17 ay), "3mo" için ~4 ay gelir.
    Kırpılmazsa getiriler ve 52 hafta değerleri yanlış döneme ait olur, Yahoo'ya geçildiğinde sonuç değişir.
    """
    if df is None or not len(df):
        return df
    days = df.index.tz_localize(None).normalize() if df.index.tz is not None else df.index.normalize()
    if period in ("1d", "5d"):  # son 1 ya da 5 işlem günü
        keep = sorted(set(days))[-int(period[0]):]
        return df[days.isin(keep)]
    if period not in PERIOD_MONTHS:
        return df
    end = pd.Timestamp(today) if today is not None else pd.Timestamp.now(tz="Europe/Istanbul").tz_localize(None)
    return df[days >= end.normalize() - pd.DateOffset(months=PERIOD_MONTHS[period])]


def _tv_history(kind: str, sym: str, period: str, interval: str):
    df = tv_call(lambda: (bp.Ticker(sym) if kind == "stock" else bp.Index(sym)).history(period=period, interval=interval))
    df = trim_period(df, period)
    if df is None or len(df) < 2:
        raise NoData(f"{sym} için TradingView geçmişi boş")
    tv_ok()
    return df


def price_df(kind: str, symbol: str, period: str, interval: str):
    """Hisse/endeks geçmişi: önce TradingView, olmazsa Yahoo. Grafik çizmeye yetecek veri (en az 2 nokta) yoksa
    NoData verir; eksik sonuç önbelleğe girmez, varsa eldeki son veri gösterilir."""
    sym = symbol.upper()
    lacks = kind == "stock" and tv_lacks(sym)  # olmayan kod TradingView'e sorulmaz (hata sayılıp kaynağı kapatırdı)
    tried = tv_available() and not lacks
    if tried:
        try:
            return _tv_history(kind, sym, period, interval)
        except Exception as e:
            tv_fail("TradingView geçmiş", e)
    if yf is not None:
        try:
            # auto_adjust kapalı: açıkken eski fiyatlar temettü kadar düşük gelir ve TradingView ile tutmaz
            df = yf.Ticker(f"{sym}.IS").history(period=period, interval=interval, auto_adjust=False)
            if df is not None and "Close" in df.columns and df["Close"].count() >= 2:
                return df
        except Exception as e:
            note_error("Yahoo geçmiş", e)
    # Alt endekslerin çoğu Yahoo'da yok. TradingView geçici olarak kapatılmışsa süre dolmadan da arada bir denenir;
    # düzelmişse tv_ok() hepsi için yeniden açar. Kilit: bekleyen diğer grafikler bu denemenin sonucunu kullanır.
    if not tried and not lacks:
        with _tv_probe_lock:
            if tv_available() or time.time() - _tv_probe["last"] >= TV_PROBE_EVERY:
                _tv_probe["last"] = time.time()
                try:
                    return _tv_history(kind, sym, period, interval)
                except Exception as e:
                    note_error("TradingView geçmiş", e)
    raise NoData(f"{sym} için fiyat geçmişi alınamadı")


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

    return cached("companies", 24 * 3600, load, persist=True)


def company_map() -> dict[str, str]:
    return cached("companies_map", 24 * 3600, lambda: {c["ticker"]: c["name"] for c in companies_list()})


def company_name(symbol: str) -> str | None:
    return (safe(company_map, {}) or {}).get(symbol)


def index_members(index: str) -> list[dict[str, str]]:
    """Borsa İstanbul'un resmi endeks bileşenleri dosyasından."""
    def load():
        return [{"symbol": c["symbol"], "name": c.get("name", "")} for c in bp.Index(index).components]

    return cached(f"members:{index}", 12 * 3600, load, persist=True)
