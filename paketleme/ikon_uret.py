"""Uygulama simgelerini kaynak PNG'lerden üretir (koyu zemin, sarı EB, yükselen grafik çizgisi).
Kaynaklar:
  paketleme/ikon.png : 1024 px, macOS düzeninde kenar boşluklu ve gölgeli -> ikon.icns
  static/logo.png    : 512 px, boşluksuz -> ikon.ico (Windows), static/favicon.png ve uygulamadaki logo
Kullanım: python paketleme/ikon_uret.py   (Pillow gerekir; ICNS yalnızca macOS'ta üretilir)"""
import subprocess
import sys
from pathlib import Path

from PIL import Image

OUT = Path(__file__).resolve().parent
STATIC = OUT.parent / "static"

mac = Image.open(OUT / "ikon.png").convert("RGBA")
flat = Image.open(STATIC / "logo.png").convert("RGBA")
flat.save(OUT / "ikon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
flat.resize((64, 64), Image.LANCZOS).save(STATIC / "favicon.png")
if sys.platform == "darwin":
    iconset = OUT / "ikon.iconset"
    iconset.mkdir(exist_ok=True)
    for n in (16, 32, 128, 256, 512):
        mac.resize((n, n), Image.LANCZOS).save(iconset / f"icon_{n}x{n}.png")
        mac.resize((n * 2, n * 2), Image.LANCZOS).save(iconset / f"icon_{n}x{n}@2x.png")
    subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(OUT / "ikon.icns")], check=True)
    for f in iconset.iterdir():
        f.unlink()
    iconset.rmdir()
print("Simgeler:", ", ".join(p.name for p in sorted(OUT.glob("ikon.*"))), "+ static/favicon.png")
