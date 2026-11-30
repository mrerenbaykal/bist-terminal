"""Şirket logoları: TradingView'in BIST listesindeki logo kimlikleriyle SVG olarak alınır, diskte saklanır.

Logosu olmayan hisselerde None döner; arayüz baş harfleri gösterir.
"""

from __future__ import annotations

import json
import re
import threading
import time
import urllib.error
import urllib.request

from core import cached
from paths import CACHE_DIR

LOGO_DIR = CACHE_DIR / "logolar"
MAX_AGE = 30 * 24 * 3600  # logo dosyası bu kadar eskiyince yenilenir
MAX_BYTES = 200_000
_gate = threading.Semaphore(6)  # ısı haritası gibi ekranlar aynı anda onlarca logo isteyebilir


def _get(url: str, body: dict | None = None) -> bytes:
    req = urllib.request.Request(url, data=json.dumps(body).encode() if body else None,
                                 headers={"User-Agent": "Mozilla/5.0", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=12) as r:
        return r.read(MAX_BYTES * 10 if body else MAX_BYTES + 1)


def logo_ids() -> dict[str, str]:
    """{sembol: logo kimliği}, ör. THYAO -> turk-hava-yollari"""
    def load():
        rows = json.loads(_get("https://scanner.tradingview.com/turkey/scan",
                               {"columns": ["name", "logoid"], "range": [0, 2000]}))["data"]
        out = {r["d"][0]: r["d"][1] for r in rows if r["d"][1] and re.fullmatch(r"[a-z0-9-]{1,80}", r["d"][1])}
        if not out:
            raise RuntimeError("logo listesi boş döndü")
        return out

    return cached("logo_kimlikleri", 7 * 24 * 3600, load, persist=True)


def logo_svg(symbol: str) -> bytes | None:
    """Logonun SVG içeriği. Logo yoksa None; kaynağa ulaşılamazsa (ve eski kopya yoksa) exception."""
    if not re.fullmatch(r"[A-Z0-9]{2,10}", symbol):
        return None
    path = LOGO_DIR / f"{symbol}.svg"
    if path.exists() and time.time() - path.stat().st_mtime < MAX_AGE:
        return path.read_bytes()
    try:
        logo_id = logo_ids().get(symbol)
        if not logo_id:
            return None
        with _gate:
            data = _get(f"https://s3-symbol-logo.tradingview.com/{logo_id}.svg")
        if len(data) > MAX_BYTES or b"<svg" not in data[:1000]:
            raise RuntimeError("beklenmeyen logo dosyası")
    except urllib.error.HTTPError as e:
        if e.code in (403, 404):
            return None
        if path.exists():
            return path.read_bytes()
        raise
    except Exception:
        if path.exists():
            return path.read_bytes()
        raise
    LOGO_DIR.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f".{threading.get_ident()}.tmp")
    tmp.write_bytes(data)
    tmp.replace(path)
    return data
