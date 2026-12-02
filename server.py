"""EB Terminal - kişisel, gecikmeli veriyle çalışan Borsa İstanbul paneli.

Çalıştırma:
  python server.py   -> tarayıcıda http://127.0.0.1:8765
  python app.py      -> masaüstü uygulaması penceresinde
Veri kaynakları için core.py dosyasının başındaki listeye bakın.
"""

import core  # noqa: F401  (sertifika ayarı her şeyden önce yapılsın)
import copy
import hashlib
import json
import numbers
import os
import platform
import re
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path
from typing import Annotated, Any, Callable, Literal

import borsapy as bp
import pandas as pd
from fastapi import Body, FastAPI, HTTPException, Query
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, PlainTextResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, SecretStr, ValidationError, model_validator

from core import (
    NoData, trim_period, tv_call,
    ASSET_BY_KEY, ASSETS, INDEX_NAMES, PERIOD_INTERVAL, cached, clear_cache, company_map, company_name,
    companies_list, errors, fx_history, fx_quote, index_members, index_quote, inflation_latest,
    note_error, num, ohlc, policy_history, policy_rate, pool, price_df, safe, series, stock_quote,
    traded_symbols, ts_str, tv_lacks, bulk_quotes, yahoo_bulk_history, yahoo_quote,
)

import ai_saglayici
import logolar
import islemler
import mali
import semboller
import temettu
import yapay_zeka
from paths import APP_VERSION, BUNDLE_DIR, DATA_DIR, STATIC_DIR, UPDATE_REPO

STATE_FILE = DATA_DIR / "veriler.json"
ALERT_FILE = DATA_DIR / "alarmlar.json"
DEFAULT_PORT = 8765
DEFAULT_STATE = {
    "watchlist": ["THYAO", "ASELS", "GARAN", "BIMAS", "EREGL", "TUPRS"],
    "watchlists": {},
    "active_watchlist": "Ana Liste",
    "home_panels": [{"kind": "index", "symbol": "XU100", "period": "3mo"}, {"kind": "fx", "symbol": "USD", "period": "1y"}],
    "portfolio": [],
    "drawings": {},
    "notes": {},
}

from contextlib import asynccontextmanager


@asynccontextmanager
async def lifespan(_app):
    threading.Thread(target=alert_loop, daemon=True, name="alarm").start()
    threading.Thread(target=kap_loop, daemon=True, name="kap").start()
    yield


class SameOriginMiddleware:
    """Veri değiştiren istekleri yalnızca uygulamanın kendi sayfasından kabul eder. Yoksa tarayıcıda açık başka bir
    site 127.0.0.1'e istek gönderip veriyi değiştirebilir ya da kullanıcının API anahtarıyla AI yorumu başlatabilir."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope["method"] not in ("GET", "HEAD", "OPTIONS"):
            headers = dict(scope["headers"])
            origin = headers.get(b"origin")
            if origin is not None and urllib.parse.urlparse(origin.decode("latin-1")).netloc != headers.get(b"host", b"").decode("latin-1"):
                return await JSONResponse({"detail": "Bu isteğe izin verilmiyor"}, 403)(scope, receive, send)
        await self.app(scope, receive, send)


app = FastAPI(title="EB Terminal", lifespan=lifespan)
notice_accepted = threading.Event()  # uygulama her açıldığında yeniden onay istenir (diske yazılmaz)
NOTICE_OPEN = {"/api/ping", "/api/notice", "/api/notice/accept"}


class NoticeMiddleware:
    """Açılış bildirimi onaylanmadan hiçbir veri verilmez; kilit yalnızca ekranda değil sunucudadır."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and not notice_accepted.is_set():
            path = scope["path"]
            if path in ("/docs", "/redoc", "/openapi.json") or (path.startswith("/api/") and path not in NOTICE_OPEN):
                return await JSONResponse({"detail": "Önce açılış bildirimini onayla"}, 428)(scope, receive, send)
        await self.app(scope, receive, send)


app.add_middleware(NoticeMiddleware)
app.add_middleware(SameOriginMiddleware)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver"])


@app.exception_handler(RequestValidationError)
async def validation_error(_request, exc: RequestValidationError):
    """Hata yanıtında yalnızca sorunlu alan yazar; girilen değer (ör. API anahtarı) geri gönderilmez."""
    return JSONResponse({"detail": [{"loc": list(e["loc"]), "type": e["type"]} for e in exc.errors()]}, 422)


def records(df: Any, limit: int | None = None) -> list[dict[str, Any]]:
    """DataFrame -> JSON'a uygun satırlar (NaN -> None, tarih -> metin)."""
    if df is None or getattr(df, "empty", True):
        return []
    df = df.head(limit) if limit else df
    out = []
    flat = df if isinstance(df.index, pd.RangeIndex) else df.reset_index()
    for _, row in flat.iterrows():
        rec = {}
        for k, v in row.items():
            try:
                missing = v is None or bool(pd.isna(v))
            except (TypeError, ValueError):
                missing = False
            if missing:
                rec[str(k)] = None
            elif isinstance(v, bool):
                rec[str(k)] = v
            elif isinstance(v, numbers.Number):
                rec[str(k)] = num(v)
            elif hasattr(v, "isoformat"):
                rec[str(k)] = ts_str(v)
            else:
                rec[str(k)] = str(v)
        out.append(rec)
    return out


def write_json(path: Path, data: Any) -> None:
    """Önce geçici dosyaya yazar, sonra yerine koyar: yazma sırasında kapanırsa dosya bozulmaz."""
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def tr_num(v: Any) -> float | None:
    """'1.234,56' veya 1234.56 -> 1234.56"""
    if isinstance(v, str):
        s = v.strip().replace("%", "")
        if "," in s:
            s = s.replace(".", "").replace(",", ".")
        return num(s)
    return num(v)


# ==========================================================================
# Genel bakış, fiyatlar, arama
# ==========================================================================
@app.get("/api/overview")
def overview():
    jobs = {
        "XU100": pool.submit(index_quote, "XU100"),
        "XU030": pool.submit(index_quote, "XU030"),
        "USD": pool.submit(fx_quote, "USD"),
        "EUR": pool.submit(fx_quote, "EUR"),
        "ALTIN": pool.submit(fx_quote, "gram-altin"),
        "BRENT": pool.submit(fx_quote, "BRENT"),
        "policy": pool.submit(policy_rate),
        "inflation": pool.submit(inflation_latest),
    }
    res = {k: f.result() for k, f in jobs.items()}
    inf = res["inflation"] or {}
    return {
        "indices": [res["XU100"], res["XU030"]],
        "fx": [res["USD"], res["EUR"], res["ALTIN"], res["BRENT"]],
        "policy_rate": res["policy"],
        "inflation": {
            "yearly": num(inf.get("yearly_inflation")),
            "monthly": num(inf.get("monthly_inflation")),
            "period": _ym(inf.get("year_month")) if inf.get("year_month") else str(inf.get("date") or "")[:7],
        } if inf else None,
        "updated": time.strftime("%H:%M:%S"),
    }


@app.get("/api/quotes")
def quotes(symbols: str = Query("")):
    syms = [s.strip().upper() for s in symbols.split(",") if s.strip()][:60]
    return list(pool.map(stock_quote, syms))


@app.get("/api/search")
def search(q: str = ""):
    q = q.strip().upper()
    if not q:
        return []
    comps = [c for c in safe(companies_list, []) or [] if not tv_lacks(c["ticker"])]  # işlem görmeyenleri önerme
    starts = [c for c in comps if c["ticker"].startswith(q)]
    inside = [c for c in comps if c not in starts and (q in c["ticker"] or q in c["name"].upper())]
    return (starts + inside)[:12]


@app.get("/api/symbols/check")
def check_symbols(symbols: str = Query(""), kind: Literal["auto", "stock", "index", "fund", "fx"] = "auto"):
    """Eklemeden önce sembol kontrolü: ok / missing / unknown. auto: bilinen endeks kodları endeks, diğerleri hisse sayılır."""
    syms = list(dict.fromkeys(s.strip() if kind == "fx" else s.strip().upper() for s in symbols.split(",") if s.strip()))
    if len(syms) > 300:
        raise HTTPException(400, "Bir seferde en fazla 300 sembol kontrol edilebilir")

    def one(s: str) -> dict[str, str]:
        k = kind if kind != "auto" else "index" if s in INDEX_NAMES else "stock"
        status = semboller.check(s, k, fund_info)
        return {"symbol": s, "kind": k, "status": status,
                "message": "" if status == "ok" else semboller.problem(s, k, status)}

    return list(pool.map(one, syms))


@app.get("/api/names")
def names(symbols: str = Query("")):
    """Birden çok sembolün şirket adı tek istekte: {sembol: ad}"""
    m = safe(company_map, {}) or {}
    if not m:  # liste alınamadıysa boş ad döndürme; tarayıcı boş adı kalıcı olarak saklardı
        raise HTTPException(503, "Şirket listesi alınamadı")
    return {s: m.get(s, "") for s in (x.strip().upper() for x in symbols.split(",")) if s}


def _ver(v: str) -> tuple[int, ...]:
    return tuple(int(x) for x in re.findall(r"\d+", v or "")[:3]) or (0,)


@app.get("/api/update")
def update_check():
    """GitHub'daki son sürümü bu sürümle karşılaştırır (6 saatte bir sorulur)."""
    out: dict[str, Any] = {"current": APP_VERSION, "available": False}
    if not UPDATE_REPO:
        return out

    def load():
        req = urllib.request.Request(f"https://api.github.com/repos/{UPDATE_REPO}/releases/latest",
                                     headers={"Accept": "application/vnd.github+json", "User-Agent": "eb-terminal"})
        with urllib.request.urlopen(req, timeout=8) as r:
            d = json.load(r)
        return {"latest": str(d.get("tag_name", "")).lstrip("vV"), "page": d.get("html_url"),
                "notes": (d.get("body") or "").strip()[:800],
                "assets": {a["name"]: a["browser_download_url"] for a in d.get("assets", [])}}

    try:
        info = cached("update", 6 * 3600, load)
    except Exception as e:  # internet yoksa ya da henüz sürüm yoksa sessizce geç
        note_error("Güncelleme kontrolü", e)
        return out
    # Bu bilgisayara uygun dosya: Mac için zip, Windows için exe; yoksa sürüm sayfası
    want = ".exe" if platform.system() == "Windows" else "mac.zip"
    url = next((u for n, u in info["assets"].items() if n.lower().endswith(want)), None) or info["page"]
    return {**out, "available": _ver(info["latest"]) > _ver(APP_VERSION), "latest": info["latest"],
            "url": url, "page": info["page"], "notes": info["notes"]}


@app.get("/api/panel-options")
def panel_options():
    """Ana ekran panellerinde seçilebilen endeksler ve kur/emtialar."""
    first = ["XU100", "XU030", "XU050", "XBANK", "XUSIN", "XUTEK"]
    idx = [s for s in first if s in INDEX_NAMES] + sorted((s for s in INDEX_NAMES if s not in first), key=lambda s: INDEX_NAMES[s])
    return {"index": [{"symbol": s, "name": INDEX_NAMES[s]} for s in idx],
            "fx": [{"symbol": a[0], "name": a[1]} for a in ASSETS]}


@app.get("/api/panel/{kind}/{symbol}")
def panel_quote(kind: str, symbol: str):
    """Ana ekran panelinin başlığı: ad, son değer, değişim."""
    out: dict[str, Any] = {"kind": kind, "symbol": symbol, "unit": ""}
    if kind == "index" and symbol in INDEX_NAMES:
        q = index_quote(symbol)
        return {**out, "name": INDEX_NAMES[symbol], "last": q.get("last"), "change": q.get("change"), "pct": q.get("pct")}
    if kind == "fx" and symbol in ASSET_BY_KEY:
        q = fx_quote(symbol)
        return {**out, "name": q["name"], "unit": q["unit"], "last": q.get("last"), "change": None, "pct": q.get("pct")}
    if kind == "stock":
        name = company_name(symbol)
        q = stock_quote(symbol)
        if name or q.get("last") is not None:
            return {**out, "name": name or symbol, "unit": "₺", "last": q.get("last"), "change": q.get("change"), "pct": q.get("pct")}
    if kind == "fund" and re.fullmatch(r"[A-Z0-9]{2,6}", symbol):
        try:
            i = fund_info(symbol)
        except Exception as e:
            note_error("TEFAS fon bilgisi", e)
            raise HTTPException(404, f"{symbol} fonu bulunamadı ya da TEFAS'a ulaşılamadı")
        return {**out, "name": i.get("name") or symbol, "unit": "₺", "last": num(i.get("price")), "change": None, "pct": num(i.get("daily_return"))}
    raise HTTPException(404, f"{symbol} bulunamadı")


@app.get("/api/logo/{symbol}")
def logo(symbol: str):
    # SVG dış kaynaktan gelir: doğrudan açılsa bile betik çalıştıramasın, başka dosya yükleyemesin
    safe_headers = {"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox", "X-Content-Type-Options": "nosniff"}
    try:
        svg = logolar.logo_svg(symbol.upper())
    except Exception as e:
        note_error("Şirket logosu", e)
        return Response(status_code=503, headers={"Cache-Control": "no-store"})
    if svg is None:
        return Response(status_code=404, headers={"Cache-Control": "max-age=86400"})
    return Response(svg, media_type="image/svg+xml", headers={**safe_headers, "Cache-Control": "max-age=604800"})


# ==========================================================================
# Yapay zekâ ile hisse yorumu (ayrıntı: yapay_zeka.py)
# ==========================================================================
AiProvider = Literal["claude", "openai", "gemini", "ollama"]
AiKeyProvider = Literal["claude", "openai", "gemini"]  # Ollama yereldir, anahtar istemez


class AiKey(BaseModel):
    provider: AiKeyProvider = "claude"
    key: SecretStr = Field(min_length=20, max_length=400)  # SecretStr: hata mesajında ve günlükte görünmez


class AiRequest(BaseModel):
    symbol: str = Field(pattern=r"^[A-Z0-9]{2,10}$")
    question: str = Field(default="", max_length=500)
    provider: AiProvider = "claude"
    model: str = Field(default=ai_saglayici.CLAUDE_MODELS[0][0], pattern=r"^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,150}$")


@app.get("/api/ai/status")
def ai_status():
    rows = yapay_zeka.providers()
    return {"configured": rows[0]["configured"], "providers": rows}


@app.get("/api/ai/models")
def ai_models(provider: AiProvider):
    key = yapay_zeka.get_key(provider)
    if ai_saglayici.PROVIDERS[provider]["needs_key"] and not key:
        raise HTTPException(400, "Önce API anahtarını ekle")
    try:
        return {"models": ai_saglayici.list_models(provider, key)}
    except Exception as e:
        note_error("AI model listesi", RuntimeError(type(e).__name__))
        raise HTTPException(502, ai_saglayici.explain_error(e, provider))


@app.post("/api/ai/key")
def ai_save_key(body: AiKey):
    key = body.key.get_secret_value().strip()
    if not key.isascii() or not key.isprintable() or " " in key:  # yapıştırırken karışan karakterler
        raise HTTPException(400, "API anahtarı geçersiz karakter içeriyor")
    try:
        ai_saglayici.check_key(body.provider, key)
    except Exception as e:
        note_error("AI anahtar doğrulama", RuntimeError(type(e).__name__))
        raise HTTPException(400, ai_saglayici.explain_error(e, body.provider))
    try:
        yapay_zeka.save_key(key, body.provider)
    except yapay_zeka.KeyStoreError as e:
        raise HTTPException(500, str(e))
    return {"ok": True}


@app.delete("/api/ai/key")
def ai_delete_key(provider: AiKeyProvider = "claude"):
    try:
        yapay_zeka.delete_key(provider)
    except yapay_zeka.KeyStoreError as e:
        raise HTTPException(500, str(e))
    return {"configured": bool(yapay_zeka.get_key(provider))}


@app.post("/api/ai/analyze")
def ai_analyze(req: AiRequest):
    key = yapay_zeka.get_key(req.provider)
    if ai_saglayici.PROVIDERS[req.provider]["needs_key"] and not key:
        raise HTTPException(400, "Önce API anahtarını ekle")

    async def lines():
        async for event in yapay_zeka.analyze(req.symbol, req.question.strip(), key or "", sys.modules[__name__],
                                              req.provider, req.model):
            yield json.dumps(event, ensure_ascii=False) + "\n"

    return StreamingResponse(lines(), media_type="application/x-ndjson", headers={"Cache-Control": "no-store"})


@app.get("/api/lisanslar", response_class=PlainTextResponse)
def licenses():
    """Uygulamanın ve pakete giren kütüphanelerin lisansları (LISANSLAR.txt derlerken oluşur)."""
    own = (BUNDLE_DIR / "LICENSE").read_text("utf-8")
    third = BUNDLE_DIR / "LISANSLAR.txt"
    return own + "\n\n" + (third.read_text("utf-8") if third.exists() else
                           "Kütüphane ve yazı tipi lisansları indirilen uygulamada yer alır. Kaynak koddan çalışırken: "
                           "python paketleme/lisanslar.py\n")


@app.get("/api/notice")
def notice_status():
    return {"accepted": notice_accepted.is_set()}


@app.post("/api/notice/accept")
def notice_accept():
    notice_accepted.set()
    return {"accepted": True}


@app.get("/api/ping")
def ping():
    return {"app": "eb-terminal"}


# ==========================================================================
# Hisse sayfası
# ==========================================================================
@app.get("/api/stock/{symbol}")
def stock(symbol: str):
    symbol = symbol.upper().replace(".IS", "")

    def load():
        t = bp.Ticker(symbol)

        def get_fi():
            # borsapy'nin fast_info'su fiyatı ve 1 yıllık geçmişi de sırayla yeniden çekiyor (~10 sn).
            # Onları zaten ayrıca çektiğimiz için yalnızca İş Yatırım şirket kartı oranlarını alıyoruz (~1 sn).
            try:
                m = t._get_isyatirim().get_company_metrics(symbol) or {}
                return {k: m.get(k) for k in ("market_cap", "pe_ratio", "pb_ratio", "free_float", "foreign_ratio")}
            except AttributeError:  # kütüphane iç yapısı değişirse eski yola dön
                return safe(lambda: t.fast_info.todict(), {}) or {}
            except Exception as e:
                note_error("İş Yatırım oranlar", e)
                return {}

        def get_kap():
            kap = []
            try:
                news = t.news
                if news is not None and not news.empty:
                    for _, row in news.head(15).iterrows():
                        kap.append({"date": str(row.get("Date", "")), "title": str(row.get("Title", "")), "url": str(row.get("URL", ""))})
            except Exception as e:
                note_error("KAP bildirimler", e)
            return kap

        def get_expected():
            expected = []
            try:
                for r in records(t.calendar, 8):
                    expected.append({"start": r.get("StartDate"), "end": r.get("EndDate"), "subject": r.get("Subject"),
                                     "period": r.get("Period"), "year": r.get("Year")})
            except Exception as e:
                note_error("KAP beklenen bildirimler", e)
            return expected

        def get_close():
            df = safe(lambda: price_df("stock", symbol, "1y", "1d"))
            return df.dropna(subset=["Close"]) if df is not None and "Close" in df.columns else None

        # Kaynaklar birbirinden bağımsız: sırayla değil aynı anda çekilir (~11 sn -> ~3 sn)
        jobs = {"quote": pool.submit(stock_quote, symbol), "fi": pool.submit(get_fi), "kap": pool.submit(get_kap),
                "expected": pool.submit(get_expected), "name": pool.submit(company_name, symbol),
                "snap": pool.submit(lambda: safe(isy_snapshot, {}) or {}), "close": pool.submit(get_close)}
        quote, fi, kap, expected, name = (jobs[k].result() for k in ("quote", "fi", "kap", "expected", "name"))
        if quote.get("error") and not kap and not fi and not name:
            raise HTTPException(404, f"{symbol} bulunamadı")
        metrics = {
            "market_cap": num(fi.get("market_cap")),
            "pe": num(fi.get("pe_ratio")),
            "pb": num(fi.get("pb_ratio")),
            "year_high": num(fi.get("year_high")),
            "year_low": num(fi.get("year_low")),
            "free_float": num(fi.get("free_float")),
            "foreign_ratio": num(fi.get("foreign_ratio")),
            "ma50": num(fi.get("fifty_day_average")),
            "ma200": num(fi.get("two_hundred_day_average")),
        }
        if any(metrics[k] is None for k in ("market_cap", "pe", "pb", "free_float", "foreign_ratio")):
            sn = jobs["snap"].result().get(symbol) or {}  # yedek: İş Yatırım tarama verisi
            metrics["market_cap"] = metrics["market_cap"] or (sn.get("mcap") * 1e6 if sn.get("mcap") else None)
            metrics["pe"] = metrics["pe"] if metrics["pe"] is not None else sn.get("pe")
            metrics["pb"] = metrics["pb"] if metrics["pb"] is not None else sn.get("pb")
            metrics["free_float"] = metrics["free_float"] if metrics["free_float"] is not None else sn.get("float")
            metrics["foreign_ratio"] = metrics["foreign_ratio"] if metrics["foreign_ratio"] is not None else sn.get("foreign")
            name = name or sn.get("name")
        if metrics["year_high"] is None or metrics["ma200"] is None:  # 52 hafta ve ortalamaları fiyat geçmişinden hesapla
            try:
                df = jobs["close"].result()
                c = df["Close"] if df is not None else None
                if c is not None and len(c) > 20:
                    hi = df["High"] if "High" in df.columns else c
                    lo = df["Low"] if "Low" in df.columns else c
                    metrics["year_high"] = metrics["year_high"] or num(hi.max())
                    metrics["year_low"] = metrics["year_low"] or num(lo.min())
                    metrics["ma50"] = metrics["ma50"] or (num(c.tail(50).mean()) if len(c) >= 50 else None)
                    metrics["ma200"] = metrics["ma200"] or (num(c.tail(200).mean()) if len(c) >= 200 else None)
            except Exception as e:
                note_error("52 hafta hesaplama", e)
        return {
            "quote": quote,
            "name": name,
            "metrics": metrics,
            "kap": kap,
            "expected": expected,
        }

    return cached(f"s:{symbol}", 300, load)


@app.get("/api/financials/{symbol}")
def financials(symbol: str, stmt: str = "income", quarterly: bool = False):
    """Mali tablolar (İş Yatırım, KAP finansal raporlarından). Bankalar UFRS formatındadır."""
    if stmt not in mali.STMT_PREFIX:
        raise HTTPException(400, "Geçersiz tablo")
    try:  # hata önbelleğe yazılmaz, sonraki istekte yeniden denenir
        return mali.statement(mali.raw_statements(symbol.upper(), quarterly), stmt, quarterly)
    except Exception as e:
        note_error("İş Yatırım mali tablo", e.__cause__ or e)
        return {"periods": [], "rows": [], "error": "Mali tablo alınamadı"}


@app.get("/api/analyst/{symbol}")
def analyst(symbol: str):
    symbol = symbol.upper()

    def load():
        t = bp.Ticker(symbol)
        out: dict[str, Any] = {"source_targets": "hedeffiyat.com.tr", "source_rec": "İş Yatırım"}
        try:
            out["targets"] = {k: num(v) for k, v in (t.analyst_price_targets or {}).items()}
            if not out["targets"].get("current"):
                out["targets"]["current"] = stock_quote(symbol).get("last")
        except Exception as e:
            note_error("Analist hedef (hedeffiyat)", e)
        try:
            out["summary"] = {k: int(v or 0) for k, v in (t.recommendations_summary or {}).items()}
        except Exception as e:
            note_error("Analist dağılım (hedeffiyat)", e)
        try:
            r = t.recommendations or {}
            out["isy"] = {"recommendation": r.get("recommendation"), "target_price": num(r.get("target_price")),
                          "upside": num(r.get("upside_potential"))}
        except Exception as e:
            note_error("Analist tavsiye (İş Yatırım)", e)
        return out

    return cached(f"an:{symbol}", 6 * 3600, load)


@app.get("/api/dividends/{symbol}")
def dividends(symbol: str):
    try:
        return temettu.fetch_corporate(symbol.upper())
    except Exception as e:
        note_error("İş Yatırım temettü", e.__cause__ or e)
        return {"dividends": [], "splits": [], "error": "Temettü verisi alınamadı"}


@app.get("/api/holders/{symbol}")
def holders(symbol: str):
    symbol = symbol.upper()

    def load():
        df = bp.Ticker(symbol).major_holders
        out = []
        for r in records(df):
            name = r.get("Holder") or r.get("index") or next((v for k, v in r.items() if k != "Percentage"), "")
            out.append({"holder": str(name), "pct": num(r.get("Percentage"))})
        return out

    try:
        return cached(f"hold:{symbol}", 24 * 3600, load)
    except Exception as e:
        note_error("İş Yatırım ortaklık yapısı", e)
        return []


# ==========================================================================
# Grafik verisi
# ==========================================================================
OHLC_FETCH = {"1d": ("1d", "5m"), "5d": ("5d", "30m"), "1mo": ("2y", "1d"), "3mo": ("2y", "1d"),
              "6mo": ("2y", "1d"), "1y": ("2y", "1d"), "5y": ("5y", "1wk")}


@app.get("/api/ohlc/{kind}/{symbol}")
def ohlc_endpoint(kind: str, symbol: str, period: str = "3mo"):
    if kind not in ("stock", "index") or period not in OHLC_FETCH:
        raise HTTPException(400, "Geçersiz istek")
    fetch_period, interval = OHLC_FETCH[period]
    intraday = interval.endswith("m")
    ttl = 120 if intraday else 900
    bars = safe(lambda: cached(f"o:{kind}:{symbol}:{fetch_period}:{interval}", ttl,
                               lambda: ohlc(price_df(kind, symbol, fetch_period, interval), intraday)), [])
    return {"intraday": intraday, "bars": bars}


def fund_history(code: str, period: str) -> list[dict[str, Any]]:
    p = {"1d": "5d", "5d": "5d", "2y": "3y"}.get(period, period)
    return series(bp.Fund(code.upper()).history(period=p), "Price")


@app.get("/api/history/{kind}/{symbol}")
def history(kind: str, symbol: str, period: str = "3mo"):
    if period not in PERIOD_INTERVAL:
        raise HTTPException(400, "Geçersiz dönem")
    interval = PERIOD_INTERVAL[period]

    def fetch():
        if kind in ("stock", "index"):
            return series(price_df(kind, symbol, period, interval))
        if kind == "fx":
            return fx_history(symbol, period) if symbol in ASSET_BY_KEY else []
        if kind == "fund":
            return fund_history(symbol, period)
        if kind == "bond":
            if symbol not in [b[0] for b in BOND_TV]:
                return []
            return series(trim_period(tv_call(lambda: _tv().get_history(symbol, period=period, interval="1d" if interval.endswith("m") else interval, exchange="TVC")), period))
        raise HTTPException(400, "Geçersiz tür")

    def load():
        pts = fetch()
        if len(pts) < 2:  # boş ya da tek noktalı sonuç saklanmaz; sonraki istekte yeniden denenir
            raise NoData(f"{symbol} geçmişi boş")
        return pts

    intraday = period in ("1d", "5d")
    # Endeks geçmişinin çoğu yalnızca TradingView'de var: son iyi hâli diskte de dursun, kesintide grafik boş kalmasın
    keep = kind == "index" and symbol in INDEX_NAMES and not intraday
    try:
        return cached(f"h:{kind}:{symbol}:{period}", 120 if intraday else 900, load, persist=keep)
    except HTTPException:
        raise
    except Exception as e:
        note_error(f"Geçmiş {kind}", e)
        return []


# ==========================================================================
# Piyasa geneli: ısı haritası, yükselen/düşenler, sektörler
# ==========================================================================
def isy_snapshot() -> dict[str, dict[str, Any]]:
    """İş Yatırım tarama servisinden tüm hisselerin fiyat, piyasa değeri ve günlük getirisi."""
    def load():
        res = screener_raw([("7", "0", "1000000", "False"), ("8", "0", "100000000", "False"), ("16", "-100", "1000", "False"),
                            ("28", "-100000", "100000", "False"), ("30", "-10000", "10000", "False"),
                            ("40", "0", "100", "False"), ("11", "0", "100", "False")])
        out = {}
        for r in res:
            v = r["vals"]
            out[r["symbol"]] = {"name": r.get("name"), "last": v.get("7"), "mcap": v.get("8"), "pct": v.get("16"),
                                "pe": v.get("28"), "pb": v.get("30"), "foreign": v.get("40"), "float": v.get("11")}
        return out

    return cached("isy_snapshot", 6 * 3600, load, persist=True)


def members_or_fallback(index: str) -> tuple[list[dict[str, str]], bool]:
    """Endeks üyeleri (Borsa İstanbul). Dosyaya ulaşılamazsa piyasa değerine göre en büyük N hisse (yaklaşık)."""
    try:
        m = index_members(index)
        if m:
            return m, False
    except Exception as e:
        note_error("Borsa İstanbul endeks üyeleri", e)
    n = {"XU030": 30, "XU050": 50, "XU100": 100}.get(index, 100)
    snap = safe(isy_snapshot, {}) or {}
    top = sorted(((s, v) for s, v in snap.items() if v.get("mcap")), key=lambda x: -x[1]["mcap"])[:n]
    return [{"symbol": s, "name": v.get("name") or s} for s, v in top], True


@app.get("/api/market/heatmap")
def heatmap(index: str = "XU100"):
    index = index.upper()
    if index not in ("XU030", "XU050", "XU100"):
        raise HTTPException(400, "Geçersiz endeks")
    members, approx = members_or_fallback(index)
    if not members:
        return {"rows": [], "error": "Endeks üyeleri alınamadı (Borsa İstanbul ve İş Yatırım)"}
    syms = [m["symbol"] for m in members]
    names = {m["symbol"]: m["name"] for m in members}
    quotes_ = bulk_quotes(syms)
    snap = safe(isy_snapshot, {}) or {}
    rows = []
    for s in syms:
        q = quotes_.get(s) or {}
        sn = snap.get(s) or {}
        last, pct = q.get("last"), q.get("pct")
        src = "yahoo"
        if last is None and sn.get("last") is not None:  # Yahoo yoksa İş Yatırım (gün sonu)
            last, pct, src = sn.get("last"), sn.get("pct"), "isy"
        rows.append({"symbol": s, "name": sn.get("name") or names.get(s) or s, "last": last, "pct": pct,
                     "volume": q.get("volume"), "mcap": sn.get("mcap"), "src": src})
    return {"rows": rows, "updated": time.strftime("%H:%M:%S"), "approx": approx}


SECTOR_INDICES = ["XBANK", "XUSIN", "XUMAL", "XHOLD", "XUTEK", "XGIDA", "XTRZM", "XULAS", "XSGRT",
                  "XMANA", "XKMYA", "XMADN", "XELKT", "XTEKS", "XILTM", "XGMYO", "XSPOR"]


@app.get("/api/market/sectors")
def sectors():
    def load():
        res = list(pool.map(index_quote, SECTOR_INDICES))
        failed = [r for r in res if r.get("error") or r.get("last") is None]
        if failed:
            # Endeks değeri gelmezse sektörün değişimini üye hisselerden hesapla (piyasa değeri ağırlıklı)
            snap = safe(isy_snapshot, {}) or {}
            member_map = {r["symbol"]: [m["symbol"] for m in safe(lambda: index_members(r["symbol"]), []) or []] for r in failed}
            allsyms = sorted({s for v in member_map.values() for s in v})
            qs = bulk_quotes(allsyms) if allsyms else {}
            for r in failed:
                tot = w = 0.0
                for s in member_map[r["symbol"]]:
                    p = (qs.get(s) or {}).get("pct")
                    cap = (snap.get(s) or {}).get("mcap") or 1.0
                    if p is not None:
                        tot += p * cap
                        w += cap
                if w:
                    r.update({"pct": tot / w, "computed": True, "error": None})
        return res

    return cached("sectors", 55, load)  # Piyasa ekranı dakikada bir yenilenir


# ==========================================================================
# Hisse tarama (İş Yatırım) ve teknik tarama
# ==========================================================================
SCREEN_FIELDS = [  # (anahtar, İş Yatırım kriter no, etiket, birim)
    ("price", "7", "Fiyat", "₺"),
    ("market_cap", "8", "Piyasa değeri", "mn ₺"),
    ("pe", "28", "F/K", ""),
    ("pb", "30", "PD/DD", ""),
    ("ev_ebitda", "29", "FD/FAVÖK", ""),
    ("dividend_yield", "33", "Temettü verimi", "%"),
    ("roe", "422", "Özsermaye kârlılığı (ROE)", "%"),
    ("upside", "61", "Hedef fiyata potansiyel", "%"),
    ("foreign", "40", "Yabancı oranı", "%"),
    ("float", "11", "Halka açıklık", "%"),
    ("ret_1m", "18", "1 ay getiri", "%"),
    ("ret_1y", "19", "1 yıl getiri", "%"),
    ("ret_ytd", "20", "Yılbaşından beri", "%"),
    ("vol_3m", "26", "3 ay ort. hacim", "mn $"),
]
FIELD_BY_KEY = {f[0]: f for f in SCREEN_FIELDS}
WIDE = {"7": (0, 1000000), "8": (0, 100000000), "28": (-100000, 100000), "30": (-10000, 10000), "29": (-10000, 10000),
        "33": (0, 1000), "422": (-10000, 10000), "61": (-1000, 10000), "40": (0, 100), "11": (0, 100),
        "18": (-100, 10000), "19": (-100, 100000), "20": (-100, 100000), "26": (0, 1000000), "16": (-100, 1000)}


def screener_raw(criterias: list[tuple[str, str, str, str]], sector: str | None = None) -> list[dict[str, Any]]:
    """İş Yatırım tarama çağrısı; sonuç sütunlarını kriter numarasıyla eşler."""
    from borsapy._providers.isyatirim_screener import get_screener_provider

    prov = get_screener_provider()
    sec_id = None
    if sector:
        for s in safe(prov.get_sectors, []) or []:
            if s.get("name", "").lower() == sector.lower():
                sec_id = s.get("id")
        if sec_id is None:  # filtresiz devam edilirse bütün piyasa o sektör sanılır
            raise RuntimeError(f"sektör bulunamadı: {sector}")
    raw = prov.screen(criterias=criterias, sector=sec_id)
    ids = [c[0] for c in criterias]
    out = []
    for r in raw:
        keys = [k for k in r if k.startswith("criteria_")]
        vals = {}
        for pos, cid in enumerate(ids):
            k = f"criteria_{cid}"
            if k in r:
                vals[cid] = tr_num(r[k])
            elif len(keys) == len(ids):  # sütun adları farklıysa sırayla eşle
                vals[cid] = tr_num(r[keys[pos]])
        out.append({"symbol": r.get("symbol"), "name": r.get("name"), "vals": vals})
    return out


def isy_column(cid: str) -> dict[str, dict[str, Any]]:
    """Tek ölçütün değeri, tüm hisseler: {sembol: {"name", "v"}}.

    İş Yatırım taraması yalnızca istenen ölçütlerin HEPSİ dolu olan şirketleri döndürür. Ölçütler tek istekte
    sorulursa FD/FAVÖK'ü olmayan bankalar ya da temettü vermeyen şirketler listeden düşer (617 -> 54).
    Bu yüzden her ölçüt ayrı sorulur, sonuçlar sembolle birleştirilir.
    """
    def load():
        lo, hi = WIDE[cid]
        crits = [("7", "0", "1000000", "False")] + ([] if cid == "7" else [(cid, str(lo), str(hi), "False")])
        rows = []
        for attempt in range(3):
            try:
                rows = screener_raw(crits)
                break
            except Exception:
                if attempt == 2:
                    raise
                time.sleep(1 + attempt)
        out = {r["symbol"]: {"name": r.get("name"), "v": r["vals"].get(cid)} for r in rows if r.get("symbol")}
        if not out:
            raise RuntimeError("tarama boş döndü")
        return out

    return cached(f"isycol:{cid}", 3 * 3600, load, persist=True)


_isy_pool = ThreadPoolExecutor(max_workers=3, thread_name_prefix="isy")  # kaynağı istek yağmuruna tutmamak için az işçi


def isy_table(cids: list[str]) -> tuple[dict[str, dict[str, Any]], list[str]]:
    """Ölçütleri sembolle birleştirir: ({sembol: {"name", "vals": {ölçüt: değer}}}, alınamayan ölçütler).
    Fiyat alınamazsa hata verir; diğer ölçütlerden biri alınamazsa o sütun boş kalır."""
    base = isy_column("7")
    out = {sym: {"name": r["name"], "vals": {"7": r["v"]}} for sym, r in base.items()}
    rest = [c for c in dict.fromkeys(cids) if c != "7"]
    jobs = [(c, _isy_pool.submit(isy_column, c)) for c in rest]
    failed = []
    for cid, job in jobs:
        try:
            for sym, r in job.result().items():
                if sym in out:
                    out[sym]["vals"][cid] = r["v"]
        except Exception as e:
            note_error("İş Yatırım tarama", e)
            failed.append(cid)
    return out, failed


def isy_sector_symbols(sector: str) -> set[str]:
    rows = cached(f"isysec:{sector}", 12 * 3600, lambda: screener_raw([("7", "0", "1000000", "False")], sector))
    return {r["symbol"] for r in rows}


class ScreenRequest(BaseModel):
    filters: list[dict[str, Any]] = []  # [{key, min, max}]
    sector: str | None = None
    index: str | None = None  # XU030 / XU050 / XU100


@app.get("/api/screener/meta")
def screener_meta():
    secs = safe(lambda: cached("isy_sectors", 24 * 3600, bp.sectors, persist=True), []) or []
    return {"fields": [{"key": k, "label": lab, "unit": u} for k, _, lab, u in SCREEN_FIELDS], "sectors": secs}


@app.post("/api/screener")
def screener(req: ScreenRequest):
    active = {}
    for f in req.filters:
        if f.get("key") in FIELD_BY_KEY and (f.get("min") not in (None, "") or f.get("max") not in (None, "")):
            active[f["key"]] = f
    display = ["price", "market_cap", "pe", "pb", "dividend_yield", "ret_1m", "ret_1y"]
    keys = list(dict.fromkeys(list(active) + display))
    try:
        table, failed = isy_table([FIELD_BY_KEY[k][1] for k in keys])
        if any(FIELD_BY_KEY[k][1] in failed for k in active):  # filtre ölçütü yoksa sonuç yanıltıcı olur
            raise RuntimeError("filtre ölçütü alınamadı")
        rows = [{"symbol": sym, **r} for sym, r in table.items()]
        if req.sector:
            in_sector = isy_sector_symbols(req.sector)
            rows = [r for r in rows if r["symbol"] in in_sector]
    except Exception as e:
        note_error("İş Yatırım tarama", e)
        raise HTTPException(502, "Tarama servisine ulaşılamadı (İş Yatırım)")
    if req.index:
        members = {m["symbol"] for m in members_or_fallback(req.index)[0]}
        if members:
            rows = [r for r in rows if r["symbol"] in members]
    def ok(r):
        for k, f in active.items():
            v = r["vals"].get(FIELD_BY_KEY[k][1])
            mn, mx = tr_num(f.get("min")), tr_num(f.get("max"))
            if v is None or (mn is not None and v < mn) or (mx is not None and v > mx):
                return False
        return True

    out = [{"symbol": r["symbol"], "name": r["name"], **{k: r["vals"].get(FIELD_BY_KEY[k][1]) for k in keys}}
           for r in rows if ok(r)]
    return {"columns": [{"key": k, "label": FIELD_BY_KEY[k][2], "unit": FIELD_BY_KEY[k][3]} for k in keys], "rows": out}


def _rsi(close: pd.Series, n: int = 14) -> pd.Series:
    d = close.diff()
    up = d.clip(lower=0).ewm(alpha=1 / n, adjust=False).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False).mean()
    rs = up / dn.replace(0, float("nan"))
    return 100 - 100 / (1 + rs)


def _crossed(a: pd.Series, b: pd.Series, days: int) -> int:
    """Son `days` günde a, b'yi yukarı kestiyse 1, aşağı kestiyse -1, yoksa 0."""
    diff = (a - b).dropna()
    if len(diff) < days + 1:
        return 0
    w = diff.iloc[-(days + 1):]
    if w.iloc[0] < 0 < w.iloc[-1]:
        return 1
    if w.iloc[0] > 0 > w.iloc[-1]:
        return -1
    return 0


def tech_row(sym: str, df: pd.DataFrame) -> dict[str, Any] | None:
    c = df["Close"].astype(float)
    if len(c) < 30:
        return None
    v = df["Volume"].astype(float) if "Volume" in df.columns else None
    sma20, sma50, sma200 = c.rolling(20).mean(), c.rolling(50).mean(), c.rolling(200).mean()
    rsi = _rsi(c)
    ema12, ema26 = c.ewm(span=12, adjust=False).mean(), c.ewm(span=26, adjust=False).mean()
    macd = ema12 - ema26
    sig = macd.ewm(span=9, adjust=False).mean()
    last = num(c.iloc[-1])
    hi52, lo52 = num(c.tail(252).max()), num(c.tail(252).min())
    vol_ratio = num(v.iloc[-1] / v.tail(21).iloc[:-1].mean()) if v is not None and len(v) > 21 and v.tail(21).iloc[:-1].mean() else None
    signals = []
    r = num(rsi.iloc[-1])
    if r is not None and r < 30:
        signals.append(("RSI aşırı satım", "up"))
    if r is not None and r > 70:
        signals.append(("RSI aşırı alım", "down"))
    if len(c) >= 200:
        x = _crossed(c, sma200, 3)
        if x == 1:
            signals.append(("SMA 200 yukarı kırılım", "up"))
        elif x == -1:
            signals.append(("SMA 200 aşağı kırılım", "down"))
        g = _crossed(sma50, sma200, 5)
        if g == 1:
            signals.append(("Altın kesişim (50/200)", "up"))
        elif g == -1:
            signals.append(("Ölüm kesişimi (50/200)", "down"))
    m = _crossed(macd, sig, 2)
    if m == 1:
        signals.append(("MACD yukarı kesişim", "up"))
    elif m == -1:
        signals.append(("MACD aşağı kesişim", "down"))
    if last and hi52 and last >= hi52 * 0.98:
        signals.append(("52 hafta zirvesine yakın", "up"))
    if last and lo52 and last <= lo52 * 1.02:
        signals.append(("52 hafta dibine yakın", "down"))
    if vol_ratio and vol_ratio >= 2:
        signals.append((f"Hacim {vol_ratio:.1f} kat", "neutral"))
    prev = num(c.iloc[-2])
    return {
        "symbol": sym, "last": last, "pct": (last / prev - 1) * 100 if last and prev else None,
        "rsi": r, "sma50": num(sma50.iloc[-1]), "sma200": num(sma200.iloc[-1]) if len(c) >= 200 else None,
        "above200": bool(last and len(c) >= 200 and num(sma200.iloc[-1]) and last > sma200.iloc[-1]),
        "hi52": hi52, "lo52": lo52, "vol_ratio": vol_ratio,
        "signals": [{"text": t, "dir": d} for t, d in signals],
    }


@app.get("/api/scan")
def scan(index: str = "XU100"):
    index = index.upper()
    if index not in ("XU030", "XU050", "XU100"):
        raise HTTPException(400, "Geçersiz endeks")

    def load():
        members, approx = members_or_fallback(index)
        syms = [m["symbol"] for m in members]
        frames = yahoo_bulk_history(syms, "2y", "1d")
        rows = []
        for s in syms:
            if s in frames:
                r = safe(lambda: tech_row(s, frames[s]))
                if r:
                    r["name"] = next((m["name"] for m in members if m["symbol"] == s), s)
                    rows.append(r)
        return {"rows": rows, "updated": time.strftime("%H:%M"), "missing": len(syms) - len(rows), "approx": approx}

    try:
        return cached(f"scan:{index}", 20 * 60, load)
    except Exception as e:
        note_error("Teknik tarama", e)
        return {"rows": [], "error": "Teknik tarama verisi alınamadı"}


# ==========================================================================
# Alarmlar (arka planda dakikada bir kontrol edilir)
# ==========================================================================
_alert_lock = threading.Lock()


def load_alerts() -> dict[str, Any]:
    if ALERT_FILE.exists():
        try:
            return json.loads(ALERT_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"alerts": [], "events": []}


def save_alerts(data: dict[str, Any]) -> None:
    write_json(ALERT_FILE, data)


def quote_for(kind: str, symbol: str) -> dict[str, Any]:
    if kind == "index":
        return index_quote(symbol)
    if kind == "fx":
        return fx_quote(symbol)
    return stock_quote(symbol)


# Windows bildirimi: PowerShell üzerinden. Metinler ortam değişkeniyle geçer (komut içine yazılmaz).
_WIN_TOAST = (
    "[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]>$null;"
    "$t=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02);"
    "$x=$t.GetElementsByTagName('text');$x.Item(0).AppendChild($t.CreateTextNode($env:BT_BASLIK))>$null;"
    "$x.Item(1).AppendChild($t.CreateTextNode($env:BT_METIN))>$null;"
    "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier("
    "'{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe')"
    ".Show([Windows.UI.Notifications.ToastNotification]::new($t))"
)


# Paketlenmiş Mac uygulamasında app.py bunu bildirim.send yapar (bkz. bildirim.py)
native_notify: Any = None


def desktop_notify(title: str, text: str, page: str = "alarmlar") -> None:
    """Sistem bildirimi; page, tıklanınca açılacak sayfadır (yalnızca paketlenmiş Mac uygulamasında).
    Metin dış kaynaktan (KAP) gelebileceği için komuta gömülmez, argüman olarak verilir."""
    try:
        if native_notify:
            native_notify(title, text[:240], page)
            return
        system = platform.system()
        if system == "Darwin":
            script = 'on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv) sound name "Glass"\nend run'
            subprocess.Popen(["osascript", "-e", script, title, text[:240]],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        elif system == "Windows":
            env = {**os.environ, "BT_BASLIK": title, "BT_METIN": text[:240]}
            subprocess.Popen(["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", _WIN_TOAST], env=env,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except Exception:
        pass


COND_TEXT = {"above": "üstüne çıktı", "below": "altına indi", "move": "günlük hareket eşiğini aştı"}


def check_alerts() -> int:
    with _alert_lock:
        data = load_alerts()
        fired = 0
        for a in data["alerts"]:
            if not a.get("active"):
                continue
            q = quote_for(a.get("kind", "stock"), a["symbol"])
            last, pct = q.get("last"), q.get("pct")
            if last is None:
                continue
            hit = (a["cond"] == "above" and last >= a["value"]) or (a["cond"] == "below" and last <= a["value"]) or \
                  (a["cond"] == "move" and pct is not None and abs(pct) >= a["value"])
            if hit:
                a["active"] = False
                a["triggered_at"] = time.strftime("%Y-%m-%d %H:%M")
                a["triggered_price"] = last
                if a["cond"] == "move":
                    msg = f"{a['symbol']} bugün %{pct:+.2f} hareket etti (eşik %{a['value']:g})"
                else:
                    msg = f"{a['symbol']} {a['value']:g} seviyesinin {COND_TEXT[a['cond']]}: {last:,.2f}"
                ev = {"id": uuid.uuid4().hex[:8], "alert_id": a["id"], "time": time.time(), "text": msg}
                data["events"] = ([ev] + data.get("events", []))[:50]
                desktop_notify("EB Terminal alarmı", msg,
                               f"hisse/{a['symbol']}" if a.get("kind", "stock") == "stock" else "alarmlar")
                fired += 1
        if fired:
            save_alerts(data)
        return fired


def alert_loop():
    notice_accepted.wait()  # bildirim onaylanmadan arka planda da çalışmaz
    safe(traded_symbols)  # olmayan kodlar için TradingView'e boşuna gidilmesin (bkz. tv_lacks)
    while True:
        try:
            check_alerts()
        except Exception as e:
            note_error("Alarm kontrolü", e)
        time.sleep(60)


# ==========================================================================
# KAP bildirim alarmı: izleme listesi ve portföydeki hisselere yeni bildirim düşünce haber verir
# ==========================================================================
KAP_INTERVAL = 300  # saniye
KAP_MAX_SYMBOLS = 60


def kap_symbols() -> list[str]:
    st = get_state()
    syms = list(st.get("watchlist") or [])
    for wl in (st.get("watchlists") or {}).values():
        if isinstance(wl, list):
            syms += wl
    syms += [p["symbol"] for p in st.get("portfolio") or [] if (p.get("type") or "stock") == "stock" and p.get("symbol")]
    return list(dict.fromkeys(s.upper() for s in syms if s))[:KAP_MAX_SYMBOLS]


def kap_news(symbol: str) -> list[dict[str, str]]:
    news = bp.Ticker(symbol).news
    out = []
    if news is not None and not news.empty:
        for _, row in news.head(10).iterrows():
            url = str(row.get("URL", "") or "")
            title = str(row.get("Title", "") or "")
            if url or title:
                out.append({"date": str(row.get("Date", "")), "title": title, "url": url})
    return out


def check_kap() -> int:
    """Yeni KAP bildirimlerini bulur. Bir hisse ilk kez izlenirken eski bildirimler yeni sayılmaz."""
    with _alert_lock:
        cfg = load_alerts().get("kap") or {}
    if not cfg.get("enabled", True):
        return 0
    syms = kap_symbols()
    if not syms:
        return 0
    fetched: dict[str, list[dict[str, str]]] = {}

    def fetch(sym):
        try:
            fetched[sym] = kap_news(sym)
        except Exception as e:
            note_error("KAP bildirim alarmı", e)

    list(pool.map(fetch, syms))
    fired = 0
    with _alert_lock:  # ağdan dönünce dosyayı yeniden oku: arada başka bir değişiklik olmuş olabilir
        data = load_alerts()
        kap = data.setdefault("kap", {"enabled": True})
        seen: dict[str, list[str]] = kap.setdefault("seen", {})
        items: list[dict[str, Any]] = kap.setdefault("items", [])
        for sym, news in fetched.items():
            keys = [n["url"] or n["title"] for n in news]
            if sym not in seen:  # ilk kez: mevcutları yalnızca kaydet
                seen[sym] = keys[:50]
                continue
            old = set(seen[sym])
            for n in reversed(news):  # eskiden yeniye
                k = n["url"] or n["title"]
                if k in old:
                    continue
                item = {"id": uuid.uuid4().hex[:8], "symbol": sym, "title": n["title"], "url": n["url"],
                        "date": n["date"], "time": time.time()}
                items.insert(0, item)
                text = f"KAP · {sym}: {n['title']}"
                data["events"] = ([{"id": item["id"], "kind": "kap", "symbol": sym, "url": n["url"],
                                    "time": item["time"], "text": text}] + data.get("events", []))[:50]
                desktop_notify(f"KAP · {sym}", n["title"], f"hisse/{sym}")
                fired += 1
            seen[sym] = list(dict.fromkeys(keys + seen[sym]))[:50]
        kap["items"] = items[:100]
        kap["last_check"] = time.time()
        save_alerts(data)
    return fired


def kap_loop():
    notice_accepted.wait()
    time.sleep(20)  # açılışta ekranlar önce yüklensin
    while True:
        try:
            check_kap()
        except Exception as e:
            note_error("KAP bildirim alarmı", e)
        time.sleep(KAP_INTERVAL)


class KapSettings(BaseModel):
    enabled: bool


@app.get("/api/kap")
def get_kap():
    with _alert_lock:
        kap = load_alerts().get("kap") or {}
    return {"enabled": kap.get("enabled", True), "items": kap.get("items", [])[:50], "symbols": kap_symbols(),
            "last_check": kap.get("last_check"), "interval": KAP_INTERVAL}


@app.post("/api/kap")
def set_kap(cfg: KapSettings):
    with _alert_lock:
        data = load_alerts()
        data.setdefault("kap", {})["enabled"] = cfg.enabled
        save_alerts(data)
    if cfg.enabled:
        pool.submit(check_kap)
    return {"ok": True}


@app.post("/api/kap/check")
def kap_check_now():
    return {"new": check_kap()}


class AlertIn(BaseModel):
    symbol: str
    kind: str = "stock"  # stock / index / fx
    cond: str  # above / below / move
    value: float
    note: str = ""


@app.get("/api/alerts")
def get_alerts():
    return load_alerts()


@app.post("/api/alerts")
def add_alert(a: AlertIn):
    if a.cond not in COND_TEXT or a.kind not in ("stock", "index", "fx"):
        raise HTTPException(400, "Geçersiz alarm")
    sym = a.symbol.upper() if a.kind != "fx" else a.symbol
    status = semboller.check(sym, a.kind, fund_info)
    if status != "ok":
        raise HTTPException(404 if status == "missing" else 503, semboller.problem(sym, a.kind, status))
    with _alert_lock:
        data = load_alerts()
        item = {"id": uuid.uuid4().hex[:8], "symbol": sym, "kind": a.kind, "cond": a.cond, "value": a.value,
                "note": a.note, "created": time.strftime("%Y-%m-%d %H:%M"), "active": True}
        data["alerts"].insert(0, item)
        save_alerts(data)
    pool.submit(check_alerts)
    return item


@app.delete("/api/alerts/{alert_id}")
def delete_alert(alert_id: str):
    with _alert_lock:
        data = load_alerts()
        data["alerts"] = [a for a in data["alerts"] if a["id"] != alert_id]
        save_alerts(data)
    return {"ok": True}


@app.post("/api/alerts/{alert_id}/reactivate")
def reactivate_alert(alert_id: str):
    with _alert_lock:
        data = load_alerts()
        for a in data["alerts"]:
            if a["id"] == alert_id:
                a["active"] = True
                a.pop("triggered_at", None)
        save_alerts(data)
    return {"ok": True}


@app.post("/api/alerts/check")
def alerts_check_now():
    return {"fired": check_alerts()}


# ==========================================================================
# Ekonomik takvim (doviz.com)
# ==========================================================================
@app.get("/api/calendar")
def calendar(period: str = "1w", countries: str = "TR,US", importance: str = ""):
    if period not in ("1d", "1w", "2w", "1mo"):
        raise HTTPException(400, "Geçersiz dönem")
    clist = [c.strip().upper() for c in countries.split(",") if c.strip()]

    def load():
        df = bp.EconomicCalendar().events(period=period, country=clist or None, importance=importance or None)
        return records(df)

    try:
        return cached(f"cal:{period}:{countries}:{importance}", 1800, load)
    except Exception as e:
        note_error("Ekonomik takvim (doviz.com)", e)
        return []


# ==========================================================================
# Fonlar (TEFAS)
# ==========================================================================
@app.get("/api/funds/search")
def funds_search(q: str = ""):
    if len(q.strip()) < 2:
        return []
    try:
        return cached(f"fs:{q.lower()}", 3600, lambda: bp.search_funds(q.strip(), limit=20))
    except Exception as e:
        note_error("TEFAS arama", e)
        return []


@app.get("/api/funds/top")
def funds_top(fund_type: str = "YAT"):
    if fund_type not in ("YAT", "EMK"):
        raise HTTPException(400, "Geçersiz fon türü")
    try:
        return cached(f"ftop:{fund_type}", 6 * 3600, lambda: records(bp.screen_funds(fund_type=fund_type, limit=300)), persist=True)
    except Exception as e:
        note_error("TEFAS fon listesi", e)
        return []


def fund_info(code: str) -> dict[str, Any]:
    code = code.upper()

    def load():
        info = bp.Fund(code).info or {}
        return {k: (num(v) if isinstance(v, (int, float)) else v) for k, v in info.items()}

    return cached(f"fund:{code}", 3600, load)


@app.get("/api/fund/{code}")
def fund(code: str):
    try:
        info = fund_info(code)
    except Exception as e:
        note_error("TEFAS fon bilgisi", e)
        raise HTTPException(404, f"{code.upper()} fonu bulunamadı")
    alloc = []
    try:
        alloc = cached(f"falloc:{code.upper()}", 6 * 3600, lambda: records(bp.Fund(code.upper()).allocation))
    except Exception as e:
        note_error("TEFAS varlık dağılımı", e)
    return {"info": info, "allocation": alloc}


@app.get("/api/fundquotes")
def fund_quotes(codes: str = ""):
    out = []
    for c in [x.strip().upper() for x in codes.split(",") if x.strip()][:30]:
        try:
            i = fund_info(c)
            out.append({"symbol": c, "last": num(i.get("price")), "pct": num(i.get("daily_return")), "name": i.get("name")})
        except Exception as e:
            out.append({"symbol": c, "error": str(e)[:100]})
    return out


# ==========================================================================
# Tahvil (doviz.com) ve VİOP (İş Yatırım)
# ==========================================================================
BOND_TV = [("TR02Y", "2 Yıllık Tahvil", "2Y"), ("TR05Y", "5 Yıllık Tahvil", "5Y"), ("TR10Y", "10 Yıllık Tahvil", "10Y")]


def _tv():
    from borsapy._providers.tradingview import get_tradingview_provider
    return get_tradingview_provider()


def bonds_data() -> list[dict[str, Any]]:
    """Türkiye devlet tahvili getirileri: TradingView (TVC:TR02Y...), olmazsa doviz.com."""
    def load():
        try:
            tv = _tv()
            qs = list(pool.map(lambda b: tv_call(lambda: tv.get_quote(b[0], exchange="TVC")), BOND_TV))
            out = [{"symbol": sym, "name": name, "maturity": mat, "yield": num(q.get("last")), "change": num(q.get("change")),
                    "change_pct": num(q.get("change_percent")), "source": "TradingView"} for (sym, name, mat), q in zip(BOND_TV, qs)]
            if any(r["yield"] is not None for r in out):
                return out
            raise RuntimeError("boş tahvil verisi")
        except Exception as e:
            note_error("Tahvil (TradingView)", e)
        rows = records(bp.bonds())
        for r in rows:
            r["source"] = "doviz.com"
        return rows

    return cached("bonds", 900, load)


@app.get("/api/bonds")
def bonds():
    try:
        return bonds_data()
    except Exception as e:
        note_error("Tahvil getirileri (doviz.com)", e)
        return []


VIOP_CATS = {"index": "index_futures", "currency": "currency_futures", "stock": "stock_futures", "commodity": "commodity_futures"}


@app.get("/api/viop")
def viop(cat: str = "index"):
    if cat not in VIOP_CATS:
        raise HTTPException(400, "Geçersiz kategori")
    try:
        return cached(f"viop:{cat}", 300, lambda: records(getattr(bp.VIOP(), VIOP_CATS[cat])))
    except Exception as e:
        note_error("VİOP (İş Yatırım)", e)
        return []


# ==========================================================================
# Kur & emtia, makro
# ==========================================================================
@app.get("/api/fx")
def fx_all():
    return list(pool.map(fx_quote, [a[0] for a in ASSETS]))


def _ym(v: Any) -> str:
    """'10-2026' -> '2026-10'"""
    m = re.match(r"^(\d{1,2})-(\d{4})$", str(v or ""))
    return f"{m.group(2)}-{int(m.group(1)):02d}" if m else str(v)


@app.get("/api/macro")
def macro():
    def load():
        out: dict[str, Any] = {}
        inf = safe(lambda: bp.Inflation().tufe(limit=36))
        if inf is not None and not inf.empty:
            # YearMonth "10-2026" biçiminde gelir; metin olarak sıralamak ayları karıştırıyordu.
            # Tarih sırasına göre diz, arayüzün beklediği "2026-10" biçimine çevir.
            rows = inf.sort_index()
            out["inflation"] = [{"t": ts_str(i)[:7] if hasattr(i, "isoformat") else _ym(r.get("YearMonth")),
                                 "v": num(r.get("YearlyInflation")), "m": num(r.get("MonthlyInflation"))}
                                for i, r in rows.iterrows()]
        pr = safe(policy_history)
        if pr is not None and len(pr):
            pr = pr[pr.index >= pr.index.max() - pd.DateOffset(years=5)]
            out["policy"] = [{"t": ts_str(i), "v": num(v)} for i, v in pr.items() if num(v) is not None]
        out["usd"] = safe(lambda: fx_history("USD", "1y"), [])
        return out

    return cached("macro", 3600, load)


# ==========================================================================
# Kayıtlı veriler (veriler.json): izleme listesi, portföy, çizimler, notlar
# ==========================================================================
_state_lock = threading.Lock()


class HomePanel(BaseModel):
    kind: Literal["index", "fx", "fund", "stock"]
    symbol: str = Field(min_length=1, max_length=20)
    period: Literal["1mo", "3mo", "6mo", "1y"] = "3mo"


def default_panels() -> list[HomePanel]:
    return [HomePanel(**p) for p in DEFAULT_STATE["home_panels"]]


class DeskPanel(BaseModel):
    type: Literal["grafik", "izleme", "ozet", "mali", "kap", "portfoy", "alarm", "kur", "piyasa", "takvim"]
    linked: bool = True  # masanın seçili sembolünü izler; False ise kendi sembolünde kilitlidir
    symbol: str = Field("THYAO", min_length=1, max_length=20)
    period: Literal["1d", "5d", "1mo", "3mo", "6mo", "1y", "5y"] = "6mo"


class DeskLayout(BaseModel):
    name: str = Field(min_length=1, max_length=24)
    shape: Literal["klasik", "buyuk", "ikiuc", "sutun"] = "klasik"
    symbol: str = Field("THYAO", min_length=1, max_length=20)
    ratios: list[Annotated[float, Field(ge=0.1, le=0.9)]] = Field(min_length=4, max_length=4)
    panels: list[DeskPanel] = Field(min_length=5, max_length=5)


class Desk(BaseModel):
    """Çalışma Masası düzenleri. Alanlar static/masa.js içindeki normDesk ile aynı sınırları kullanmalı."""
    active: int = Field(0, ge=0, le=7)
    layouts: list[DeskLayout] = Field(min_length=1, max_length=8)


TradeType = Literal["acilis", "al", "sat", "bedelsiz"]


class TradeIn(BaseModel):
    """Kullanıcının girdiği işlem (bkz. islemler.py). Yalnızca başlangıç pozisyonunun tarihi boş olabilir."""
    type: TradeType
    kind: Literal["stock", "fund"] = "stock"
    symbol: str = Field(min_length=1, max_length=20)
    date: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    qty: float = Field(gt=0, le=1e15, allow_inf_nan=False)
    price: float = Field(0, ge=0, le=1e12, allow_inf_nan=False)
    fee: float = Field(0, ge=0, le=1e12, allow_inf_nan=False)

    @model_validator(mode="after")
    def check(self):
        if self.date is not None:
            date.fromisoformat(self.date)  # 2026-02-31 gibi olmayan tarihler
        elif self.type != "acilis":
            raise ValueError("tarih gerekli")
        if self.type in ("al", "sat") and self.price <= 0:
            raise ValueError("fiyat gerekli")
        if self.type == "bedelsiz" and (self.kind != "stock" or self.price or self.fee):
            raise ValueError("bedelsiz yalnızca hissede olur, fiyatı ve komisyonu yoktur")
        return self


class Trade(TradeIn):
    id: str = Field(min_length=1, max_length=80)


class State(BaseModel):
    """Ekranın kaydettiği durum. portfolio ve transactions burada yoktur: yalnızca işlem adresleriyle değişir,
    eski bilgiyle açık kalan bir pencere işlemlerin üzerine yazamaz."""
    desk: Desk | None = None  # None: masa henüz açılmadı, varsayılan düzenler kullanılır
    home_panels: list[HomePanel] = Field(default_factory=default_panels, max_length=6)
    watchlist: list[str]
    watchlists: dict[str, list[str]] = {}
    active_watchlist: str = "Ana Liste"
    drawings: dict[str, list[dict[str, Any]]] = {}
    notes: dict[str, str] = {}


def _read_state() -> dict[str, Any]:
    """_state_lock alınmışken çağrılır. Dosya var ama okunamıyorsa hata verir: boş durumla üzerine yazılmasın."""
    if not STATE_FILE.exists():
        return copy.deepcopy(DEFAULT_STATE)
    try:
        data = json.loads(STATE_FILE.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            raise ValueError("beklenmeyen biçim")
    except (OSError, ValueError) as e:
        note_error("Kayıt dosyası", e)
        raise HTTPException(500, "Kayıtlı veriler okunamadı. Dosyaya dokunulmadı, hiçbir şey değiştirilmedi.")
    return {**copy.deepcopy(DEFAULT_STATE), **data}


def _trades(state: dict[str, Any]) -> list[dict[str, Any]]:
    """Kayıtlı işlemler; işlem geçmişi henüz yoksa eldeki pozisyonlardan tarihsiz başlangıç pozisyonları."""
    saved = state.get("transactions")
    return saved if saved is not None else islemler.openings(state.get("portfolio") or [])


@app.get("/api/state")
def get_state():
    with _state_lock:
        state = _read_state()
    return {**state, "transactions": _trades(state)}


@app.put("/api/state")
def put_state(state: State):
    with _state_lock:
        old = _read_state()
        keep = {k: old[k] for k in ("portfolio", "transactions") if k in old}
        write_json(STATE_FILE, {**state.model_dump(), **keep})
    return {"ok": True}


# ==========================================================================
# Alım-satım geçmişi. Portföydeki adet ve maliyet her zaman işlemlerden hesaplanır (islemler.py).
# ==========================================================================
def _trade_view(state: dict[str, Any]) -> dict[str, Any]:
    trades = _trades(state)
    try:
        sales = islemler.compute(trades)["sales"]
    except islemler.TradeError as e:  # elle değiştirilmiş dosya: kayıtlar yine görünsün ve düzeltilebilsin
        note_error("İşlem geçmişi", e)
        return {"portfolio": state.get("portfolio") or [], "transactions": trades, "sales": [], "error": str(e)}
    return {"portfolio": state.get("portfolio") or [], "transactions": trades, "sales": sales}


def _change_trades(change: Callable[[list[dict[str, Any]]], list[dict[str, Any]]], backup: bool = False) -> dict[str, Any]:
    """İşlemleri değiştirir, portföyü yeniden hesaplar ve ikisini birlikte kaydeder. Geçersizse hiçbir şey yazılmaz."""
    with _state_lock:
        state = _read_state()
        first = state.get("transactions") is None and bool(state.get("portfolio"))
    if backup or first:  # ilk geçişten ve toplu değişiklikten önce otomatik kopya
        save_safety_copy()
    with _state_lock:
        state = _read_state()
        trades = change(copy.deepcopy(_trades(state)))
        if len(trades) > 20000:
            raise HTTPException(400, "En fazla 20.000 işlem kaydedilebilir")
        try:
            state["portfolio"] = islemler.compute(trades)["positions"]
        except islemler.TradeError as e:
            raise HTTPException(400, f"{e}. Hiçbir şey değiştirilmedi.")
        state["transactions"] = trades
        write_json(STATE_FILE, state)
        return _trade_view(state)


def _clean_trade(t: TradeIn) -> dict[str, Any]:
    if t.date and t.date > date.today().isoformat():
        raise HTTPException(400, "İşlem tarihi gelecekte olamaz")
    return {**t.model_dump(), "symbol": t.symbol.strip().upper()}


def _require_tradable(t: dict[str, Any], known: list[dict[str, Any]]) -> None:
    """Portföyde hiç olmamış sembol eklenmeden önce gerçekten var mı diye bakılır."""
    if any(islemler.key_of(x) == islemler.key_of(t) for x in known):
        return
    status = semboller.check(t["symbol"], t["kind"], fund_info)
    if status != "ok":
        raise HTTPException(404 if status == "missing" else 503, semboller.problem(t["symbol"], t["kind"], status))


@app.get("/api/trades")
def get_trades():
    with _state_lock:
        state = _read_state()
    return _trade_view(state)


@app.post("/api/trades")
def add_trade(body: TradeIn):
    t = {"id": uuid.uuid4().hex, **_clean_trade(body)}
    if t["type"] != "sat":
        _require_tradable(t, get_state()["transactions"])
    return _change_trades(lambda trades: [*trades, t])


@app.put("/api/trades/{trade_id}")
def edit_trade(trade_id: str, body: TradeIn):
    t = {"id": trade_id, **_clean_trade(body)}
    if t["type"] != "sat":
        _require_tradable(t, get_state()["transactions"])

    def change(trades):
        if not any(x["id"] == trade_id for x in trades):
            raise HTTPException(404, "İşlem bulunamadı; başka bir pencerede silinmiş olabilir")
        return [t if x["id"] == trade_id else x for x in trades]
    return _change_trades(change)


@app.delete("/api/trades/{trade_id}")
def delete_trade(trade_id: str):
    def change(trades):
        rest = [x for x in trades if x["id"] != trade_id]
        if len(rest) == len(trades):
            raise HTTPException(404, "İşlem bulunamadı; başka bir pencerede silinmiş olabilir")
        return rest
    return _change_trades(change)


@app.delete("/api/positions/{kind}/{symbol}")
def delete_position(kind: Literal["stock", "fund"], symbol: str):
    """Yanlış eklenen varlığı bütün işlemleriyle siler. Satış değildir, kazanç hesabına girmez."""
    def change(trades):
        rest = [x for x in trades if islemler.key_of(x) != (kind, symbol)]
        if len(rest) == len(trades):
            raise HTTPException(404, f"{symbol} portföyde yok")
        return rest
    return _change_trades(change, backup=True)


class ImportRow(BaseModel):
    symbol: str = Field(min_length=1, max_length=12)
    qty: float = Field(gt=0, allow_inf_nan=False)
    cost: float = Field(ge=0, allow_inf_nan=False)
    type: Literal["stock", "fund"] = "stock"


class PortfolioImport(BaseModel):
    mode: Literal["ekle", "degistir"]
    rows: list[ImportRow] = Field(min_length=1, max_length=2000)


@app.post("/api/portfolio/import")
def import_portfolio(body: PortfolioImport):
    """CSV'de tarih yoktur: satırlar tarihsiz başlangıç pozisyonu olur. degistir, işlem geçmişinin yerine geçer."""
    new = [{**t, "id": uuid.uuid4().hex} for t in islemler.openings(r.model_dump() for r in body.rows)]
    return _change_trades(lambda trades: [*trades, *new] if body.mode == "ekle" else new, backup=True)


def _daily_prices(kind: str, symbol: str, first: str) -> dict[str, float]:
    """İlk işlem tarihinden bugüne günlük fiyatlar."""
    age = (date.today() - date.fromisoformat(first)).days
    period = "1y" if age < 350 else "5y"

    def load():
        pts = fund_history(symbol, period) if kind == "fund" else series(price_df(kind, symbol, period, "1d"))
        if len(pts) < 2:
            raise NoData(f"{symbol} geçmişi boş")
        return pts

    return _daily(cached(f"gunluk:{kind}:{symbol}:{period}", 900, load))


@app.get("/api/portfolio/real")
def real_performance():
    """İşlem tarihlerine göre gerçek getiri (bkz. islemler.performance)."""
    trades = get_state()["transactions"]
    by_key: dict[Any, list[dict[str, Any]]] = {}
    for t in trades:
        by_key.setdefault(islemler.key_of(t), []).append(t)
    dated = {k: min(t["date"] for t in ts) for k, ts in by_key.items() if all(t.get("date") for t in ts)}

    def get(kind, symbol, first):
        try:
            return _daily_prices(kind, symbol, first)
        except Exception as e:
            note_error("Gerçek getiri fiyatları", e)
            return {}

    jobs = {k: pool.submit(get, k[0], k[1], first) for k, first in dated.items()}
    bench = pool.submit(get, "index", "XU100", min(dated.values())) if dated else None
    return islemler.performance(trades, {k: j.result() for k, j in jobs.items()}, bench.result() if bench else {},
                                date.today().isoformat())


# ==========================================================================
# Portföy performansı: bugünkü pozisyonlar dönem başından beri tutulsaydı
# (işlem tarihleri kaydedilmediği için geriye dönük hesap)
# ==========================================================================
PF_PERIODS = ("1mo", "3mo", "6mo", "1y")


def _daily(pts: list[dict[str, Any]]) -> dict[str, float]:
    """[{t, v}] -> {YYYY-MM-DD: değer} (gün başına son değer)"""
    out: dict[str, float] = {}
    for p in pts or []:
        v = num(p.get("v"))
        if v is not None:
            out[str(p.get("t"))[:10]] = v
    return out


def _ffill(series: dict[str, float], days: list[str]) -> list[float | None]:
    """Takvimdeki her gün için o güne kadarki son değer (fonlar ve tatiller için)."""
    keys, out, j, last = sorted(series), [], 0, None
    for d in days:
        while j < len(keys) and keys[j] <= d:
            last = series[keys[j]]
            j += 1
        out.append(last)
    return out


def common_start(holdings: list[dict[str, float]], bench: list[dict[str, float]]) -> str:
    """Bütün çizgilerin %0'dan başladığı ortak ilk gün.

    Pozisyonların hepsinin fiyatı olan ilk gündür (yeni halka arz dönemi kısaltır). Kıyas serisi tatil farkıyla
    en çok 10 gün geç başlıyorsa başlangıç ona kayar; daha geç başlayan seri dönemi kısaltmaz, gösterilmez.
    """
    start = max(min(h) for h in holdings)
    limit = (date.fromisoformat(start) + timedelta(days=10)).isoformat()
    return max([start, *(min(b) for b in bench if b and min(b) <= limit)])


def _inflation_index(days: list[str]) -> list[float] | None:
    """Dönem başından itibaren birikimli aylık TÜFE (%). Açıklanmamış aylar düz kalır."""
    monthly = {x["t"][:7]: x["m"] for x in (safe(macro, {}) or {}).get("inflation", []) if x.get("m") is not None}
    if not monthly or not days:
        return None
    start_m, out, f, done = days[0][:7], [], 1.0, set()
    for d in days:
        for m in sorted(k for k in monthly if start_m < k <= d[:7] and k not in done):
            f *= 1 + monthly[m] / 100
            done.add(m)
        out.append((f - 1) * 100)
    return out


@app.get("/api/portfolio/history")
def portfolio_history(period: str = "1y"):
    if period not in PF_PERIODS:
        raise HTTPException(400, "Geçersiz dönem")
    pf = [p for p in get_state().get("portfolio") or [] if p.get("symbol") and num(p.get("qty"))]
    if not pf:
        return {"days": [], "series": {}, "holdings": [], "dividends": None}

    def hist(p):
        sym, fund = p["symbol"].upper(), (p.get("type") or "stock") == "fund"
        try:
            if fund:
                return _daily(cached(f"h:fund:{sym}:{period}", 900, lambda: fund_history(sym, period)))
            return _daily(history("stock", sym, period))
        except Exception as e:
            note_error("Portföy geçmişi", e)
            return {}

    def divs(p):  # son 12 ayda hisse başı brüt temettü (bedelsize göre düzeltilmiş) x bugünkü adet
        if (p.get("type") or "stock") == "fund":
            return None
        rows = safe(lambda: temettu.fetch_corporate(p["symbol"].upper())["dividends"])
        return temettu.trailing_gross(rows, date.today()) * num(p["qty"]) if rows is not None else None

    h_jobs = [pool.submit(hist, p) for p in pf]
    d_jobs = [pool.submit(divs, p) for p in pf]
    xu_job = pool.submit(lambda: _daily(history("index", "XU100", period)))
    usd_job = pool.submit(lambda: _daily(history("fx", "USD", period)))
    hists = [j.result() for j in h_jobs]

    have = [(p, h) for p, h in zip(pf, hists) if len(h) >= 2]
    missing = [p["symbol"] for p, h in zip(pf, hists) if len(h) < 2]
    if not have:
        return {"days": [], "series": {}, "holdings": [], "missing": missing, "dividends": None}
    usd_daily = usd_job.result()
    bench = {"xu100": xu_job.result(), "usd": usd_daily, "gold": safe(lambda: ekler.gold_gram_daily(period, usd_daily), {}) or {}}
    start = common_start([h for _, h in have], list(bench.values()))
    days = sorted({d for _, h in have for d in h if d >= start})
    cols = [_ffill(h, days) for _, h in have]
    value = [sum(num(p["qty"]) * (c[i] or 0) for (p, _), c in zip(have, cols)) for i in range(len(days))]

    def norm(vals):
        base = vals[0] if vals else None  # ilk günde değeri olmayan seri başka bir günden başlatılıp kıyaslanmaz
        return [((v / base - 1) * 100) if v and base else None for v in vals]

    ff = {k: _ffill(v, days) for k, v in bench.items()}
    usd_ff, gold_ff = ff["usd"], ff["gold"]

    series = {
        "portfolio": norm(value),
        "xu100": norm(ff["xu100"]),
        "usd": norm(usd_ff),
        "gold": norm(gold_ff),
    }
    infl = _inflation_index(days)
    if infl:
        series["inflation"] = infl
    usd_values = [round(v / u, 2) if v and u else None for v, u in zip(value, usd_ff)]
    gold_values = [round(v / g, 3) if v and g else None for v, g in zip(value, gold_ff)]
    holdings = []
    for (p, _), c in zip(have, cols):
        q, s0, s1 = num(p["qty"]), c[0], c[-1]
        holdings.append({"symbol": p["symbol"], "type": p.get("type") or "stock", "start": s0, "end": s1,
                         "ret": (s1 / s0 - 1) * 100 if s0 and s1 else None,
                         "pl": q * (s1 - s0) if s0 is not None and s1 is not None else None,
                         "weight": q * s1 / value[-1] * 100 if s1 and value[-1] else None})
    div_vals = [j.result() for j in d_jobs]
    div_total = sum(v for v in div_vals if v)
    return {"days": days, "series": series, "value_start": value[0], "value_end": value[-1],
            "usd_values": usd_values, "gold_values": gold_values, "holdings": holdings,
            "missing": missing, "dividends": {"total": div_total, "yield": div_total / value[-1] * 100 if value[-1] else None,
                                              "by": {p["symbol"]: v for p, v in zip(pf, div_vals) if v}}}


@app.get("/api/portfolio/dividends")
def portfolio_dividends():
    """Önümüzdeki 12 ayın tahmini NET temettüsü: aylık nakit akışı, net verim ve maliyete göre verim (YoC)."""
    today = date.today()
    pf = [p for p in get_state().get("portfolio") or []
          if p.get("symbol") and num(p.get("qty")) and (p.get("type") or "stock") == "stock"]

    def one(p):
        sym = p["symbol"].upper()
        try:
            return p, temettu.project_next_year(temettu.fetch_corporate(sym)["dividends"], today), stock_quote(sym).get("last")
        except Exception as e:
            note_error("Portföy temettü", e)
            return p, None, None

    months = [f"{today.year + (today.month - 1 + i) // 12}-{(today.month - 1 + i) % 12 + 1:02d}" for i in range(13)]
    monthly = {m: 0.0 for m in months}
    rows, missing, cost_sum, value_sum = [], [], 0.0, 0.0
    for p, pays, last in pool.map(one, pf):
        if pays is None:
            missing.append(p["symbol"])
            continue
        qty, cost = num(p["qty"]), num(p.get("cost")) or 0.0
        items = [{"date": x["date"], "net": x["net"] * qty, "status": x["status"]} for x in pays]
        for x in items:
            if x["date"][:7] in monthly:
                monthly[x["date"][:7]] += x["net"]
        net = sum(x["net"] for x in items)
        cost_sum += cost
        value_sum += last * qty if last else 0.0
        rows.append({"symbol": p["symbol"], "qty": qty, "net_per_share": sum(x["net"] for x in pays), "net": net,
                     "yield": net / (last * qty) * 100 if last else None, "yoc": net / cost * 100 if cost > 0 else None,
                     "payments": items})
    total = sum(r["net"] for r in rows)
    priced = all(r["yield"] is not None for r in rows)
    return {"total": total, "yield": total / value_sum * 100 if value_sum and priced else None,
            "yoc": total / cost_sum * 100 if cost_sum > 0 else None,  # yalnızca hisselerin maliyeti (fonlar hariç)
            "monthly": [{"month": m, "net": v} for m, v in monthly.items()], "rows": rows, "missing": missing}


# ==========================================================================
# Yedek: izleme listeleri, portföy, çizimler, notlar VE alarmlar
# ==========================================================================
BACKUP_FORMAT = "eb-terminal-yedek"
BACKUP_FORMATS = (BACKUP_FORMAT, "bist-terminal-yedek")  # eski adla alınan yedekler de yüklenebilir
BACKUP_DIR = DATA_DIR / "yedekler"


class BackupPosition(BaseModel):
    symbol: str = Field(min_length=1, max_length=12)
    qty: float = Field(gt=0, allow_inf_nan=False)
    cost: float = Field(ge=0, allow_inf_nan=False)
    type: Literal["stock", "fund"] = "stock"


class BackupState(BaseModel):
    """Geri yüklenecek durum. watchlist ve portfolio zorunlu: eksik dosya mevcut veriyi silmesin."""
    desk: Desk | None = None
    home_panels: list[HomePanel] = Field(default_factory=default_panels, max_length=6)
    watchlist: list[str]
    watchlists: dict[str, list[str]] = {}
    active_watchlist: str = "Ana Liste"
    portfolio: list[BackupPosition]
    transactions: list[Trade] | None = None  # eski yedeklerde yok: pozisyonlar başlangıç pozisyonu olur
    drawings: dict[str, list[dict[str, Any]]] = {}
    notes: dict[str, str] = {}


class BackupAlert(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    symbol: str
    kind: Literal["stock", "index", "fx"] = "stock"
    cond: Literal["above", "below", "move"]
    value: float = Field(allow_inf_nan=False)
    active: bool = True


class BackupEvent(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    time: float
    text: str


class BackupKap(BaseModel):
    model_config = ConfigDict(extra="allow")
    enabled: bool = True
    seen: dict[str, list[str]] = {}
    items: list[dict[str, Any]] = []


class BackupAlerts(BaseModel):
    alerts: list[BackupAlert]
    events: list[BackupEvent] = []
    kap: BackupKap | None = None


def build_backup() -> dict[str, Any]:
    state = get_state()
    with _alert_lock:
        alerts = load_alerts()
    return {"format": BACKUP_FORMAT, "version": 2, "created": time.strftime("%Y-%m-%d %H:%M:%S"),
            "app": APP_VERSION, "state": state, "alerts": alerts}


def save_safety_copy() -> str:
    """Toplu değişiklikten önce mevcut verinin kopyası (veri klasörü/yedekler, son 20 kopya saklanır)."""
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    path = BACKUP_DIR / f"onceki-{time.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:4]}.json"
    try:
        write_json(path, build_backup())
    except HTTPException:  # kayıt dosyası bozuk: olduğu gibi saklanır, böylece yedek yüklenip kurtarılabilir
        path = path.with_name(path.name.replace("onceki-", "okunamayan-"))
        path.write_bytes(STATE_FILE.read_bytes())
    for old in sorted(BACKUP_DIR.glob("onceki-*.json"))[:-20]:
        old.unlink(missing_ok=True)
    return path.name


def parse_backup(data: Any) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """Yedeği baştan sona doğrular; hiçbir şey yazmaz. Eski biçimde (yalnızca durum) alarmlar None döner."""
    if not isinstance(data, dict):
        raise HTTPException(400, "Bu bir EB Terminal yedeği değil")
    wrapped = data.get("format") in BACKUP_FORMATS
    try:
        state = BackupState.model_validate(data.get("state") if wrapped else data)
        alerts = BackupAlerts.model_validate(data["alerts"]) if wrapped and data.get("alerts") is not None else None
    except ValidationError as e:
        where = ".".join(str(x) for x in e.errors()[0]["loc"]) or "dosya"
        raise HTTPException(400, f"Yedek dosyası eksik ya da bozuk ({where}). Hiçbir şey değiştirilmedi.")
    out = state.model_dump()
    if out["transactions"] is not None:
        if len({t["id"] for t in out["transactions"]}) != len(out["transactions"]):
            raise HTTPException(400, "Yedekteki işlem kayıtları bozuk (aynı kayıt birden çok kez var). Hiçbir şey değiştirilmedi.")
        try:
            out["portfolio"] = islemler.compute(out["transactions"])["positions"]
        except islemler.TradeError as e:
            raise HTTPException(400, f"Yedekteki işlem kayıtları tutarsız ({e}). Hiçbir şey değiştirilmedi.")
    return out, alerts.model_dump(exclude_none=True) if alerts else None


@app.get("/api/backup")
def get_backup():
    return build_backup()


@app.post("/api/backup/copy")
def backup_copy():
    return {"file": save_safety_copy()}


@app.post("/api/backup/check")
def check_backup(data: Any = Body(...)):
    """Yüklemeden önce yedeğin özeti (onay penceresi için)."""
    state, alerts = parse_backup(data)
    with _alert_lock:
        now_alerts = len(load_alerts()["alerts"])
    cur = get_state()
    count = lambda st: {"portfolio": len(st["portfolio"]), "notes": len(st.get("notes") or {}),  # noqa: E731
                        "watchlist": len({x for wl in [st["watchlist"], *(st.get("watchlists") or {}).values()] for x in wl})}
    return {"created": data.get("created"), "backup": {**count(state), "alerts": len(alerts["alerts"]) if alerts else None},
            "current": {**count(cur), "alerts": now_alerts}}


@app.post("/api/backup/restore")
def restore_backup(data: Any = Body(...)):
    state, alerts = parse_backup(data)
    copy = save_safety_copy()
    with _alert_lock, _state_lock:
        before = ALERT_FILE.read_bytes() if ALERT_FILE.exists() else None
        if alerts is not None:
            save_alerts(alerts)
        try:
            write_json(STATE_FILE, state)
        except Exception:  # ikisi birlikte değişsin: durum yazılamazsa alarmları da geri al
            if alerts is not None:
                ALERT_FILE.write_bytes(before) if before is not None else ALERT_FILE.unlink(missing_ok=True)
            raise
    return {"ok": True, "copy": copy}


@app.post("/api/refresh")
def refresh():
    clear_cache()
    return {"ok": True}


# ==========================================================================
# Tanı: hangi kaynak çalışıyor?
# ==========================================================================
@app.get("/api/tani")
def diagnose():
    """http://127.0.0.1:8765/api/tani"""
    def check(fn):
        try:
            return {"ok": True, "ornek": str(fn())[:160]}
        except Exception as e:
            return {"ok": False, "hata": f"{type(e).__name__}: {str(e)[:200]}"}

    def _scr_test():
        from borsapy._providers.isyatirim_screener import get_screener_provider
        return list(get_screener_provider().screen(criterias=[("7", "1", "50000", "False")])[0].keys())

    tests = {
        "TradingView fiyat": lambda: bp.Ticker("THYAO").info["last"],
        "Yahoo fiyat": lambda: yahoo_quote("THYAO.IS")["last"],
        "Yahoo toplu fiyat": lambda: len(yahoo_bulk_history(["THYAO", "GARAN", "ASELS"], "5d")),
        "Borsa İstanbul endeks üyeleri": lambda: len(bp.Index("XU030").components),
        "KAP bildirimler": lambda: len(bp.Ticker("THYAO").news),
        "KAP beklenen bildirimler": lambda: len(bp.Ticker("THYAO").calendar),
        "İş Yatırım oranlar": lambda: bp.Ticker("THYAO").fast_info.todict().get("pe_ratio"),
        "İş Yatırım mali tablo": lambda: bp.Ticker("THYAO").get_income_stmt().shape,
        "İş Yatırım temettü": lambda: len(bp.Ticker("THYAO").dividends),
        "İş Yatırım tarama (ham sütunlar)": _scr_test,
        "Analist hedef (hedeffiyat)": lambda: bp.Ticker("THYAO").analyst_price_targets,
        "TCMB faiz": lambda: num(policy_history().iloc[-1]),
        "TCMB enflasyon": lambda: inflation_latest(),
        "TEFAS": lambda: fund_info("AFA").get("price"),
        "Tahvil (TradingView TVC)": lambda: _tv().get_quote("TR10Y", exchange="TVC").get("last"),
        "Tahvil (doviz.com yedek)": lambda: len(bp.bonds()),
        "VİOP (İş Yatırım)": lambda: len(bp.VIOP().index_futures),
        "Ekonomik takvim (doviz.com)": lambda: len(bp.EconomicCalendar().events(period="1w")),
        "Kur (canlidoviz)": lambda: bp.FX("USD").current.get("last"),
    }
    futs = {k: pool.submit(check, fn) for k, fn in tests.items()}
    out = {k: f.result() for k, f in futs.items()}
    out["son hatalar"] = errors
    return out


import ekler  # noqa: E402

ekler.register(app, sys.modules[__name__])  # modül adı verilir: "python server.py" ile server ikinci kez yüklenmesin


@app.get("/")
def home():
    """Ana sayfa. Dosya adreslerine içerik değişince değişen bir sürüm eklenir (/static/x.js?v=...):
    uygulama güncellenince pencere, önbelleğindeki eski ekran kodunu çalıştırmasın."""
    h = hashlib.sha1()
    for f in sorted(STATIC_DIR.glob("*.*")):
        h.update(f"{f.name}:{f.stat().st_size}:{f.stat().st_mtime_ns}".encode())
    html = (STATIC_DIR / "index.html").read_text(encoding="utf-8")
    html = re.sub(r'((?:src|href)="/static/[^"?]+)"', rf'\1?v={h.hexdigest()[:10]}"', html)
    return HTMLResponse(html, headers={"Cache-Control": "no-cache"})


class FreshStaticFiles(StaticFiles):
    """Tarayıcı dosyayı saklasa da her açılışta değişip değişmediğini sorar (değişmediyse 304)."""

    def file_response(self, *args, **kwargs):
        resp = super().file_response(*args, **kwargs)
        resp.headers["Cache-Control"] = "no-cache"
        return resp


app.mount("/static", FreshStaticFiles(directory=STATIC_DIR), name="static")


def port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        if os.name != "nt":
            # Uygulama kapatılıp hemen açılınca port kısa süre TIME_WAIT'te kalır; bunu "dolu" sayma. Yoksa port
            # değişir ve porta bağlı saklanan tema/grafik ayarları kaybolmuş görünür. (Windows'ta bu ayar
            # dolu portu da boş gösterir, orada kullanılmaz.)
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def pick_port(preferred: int = DEFAULT_PORT) -> int:
    """Tercih edilen port doluysa yakındaki boş bir portu seçer."""
    for p in range(preferred, preferred + 20):
        if port_free(p):
            return p
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


if __name__ == "__main__":
    import webbrowser

    import uvicorn

    port = pick_port()
    url = f"http://127.0.0.1:{port}"
    print(f"EB Terminal: {url}", flush=True)
    threading.Timer(1.5, lambda: webbrowser.open(url)).start()
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
