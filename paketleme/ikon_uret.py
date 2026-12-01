"""Uygulama simgesini (logodaki banknot yeşili kare + üç mum, ortadaki şerit mavisi) PNG, ICO ve ICNS olarak üretir.
Kullanım: python paketleme/ikon_uret.py   (Pillow gerekir)"""
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent
S = 1024


def logo(size: int, pad: float) -> Image.Image:
    """Logodaki 24x24 SVG'nin aynısı; pad: kenar boşluğu oranı (macOS simgeleri boşluklu çizilir)."""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    off = size * pad
    k = (size - 2 * off) / 24
    P = lambda v: off + v * k  # noqa: E731
    d.rounded_rectangle([P(0), P(0), P(24), P(24)], radius=6 * k, fill="#7FB38A")
    colors = ("#0C1F12", "#124A73", "#0C1F12")  # mumlar
    for dark, (x, y1, y2) in zip(colors, ((7, 5.5, 18.5), (12, 4, 15.5), (17, 8, 19))):
        w = 1.5 * k
        d.rounded_rectangle([P(x) - w / 2, P(y1), P(x) + w / 2, P(y2)], radius=w / 2, fill=dark)
    for dark, (x, y, w, h) in zip(colors, ((5.25, 8.5, 3.5, 6.5), (10.25, 6, 3.5, 6), (15.25, 10.5, 3.5, 5.5))):
        d.rounded_rectangle([P(x), P(y), P(x + w), P(y + h)], radius=0.75 * k, fill=dark)
    return img


png = logo(S, 0.09)
png.save(OUT / "ikon.png")
logo(256, 0.02).save(OUT / "ikon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
if sys.platform == "darwin":
    iconset = OUT / "ikon.iconset"
    iconset.mkdir(exist_ok=True)
    for n in (16, 32, 128, 256, 512):
        png.resize((n, n), Image.LANCZOS).save(iconset / f"icon_{n}x{n}.png")
        png.resize((n * 2, n * 2), Image.LANCZOS).save(iconset / f"icon_{n}x{n}@2x.png")
    subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(OUT / "ikon.icns")], check=True)
    for f in iconset.iterdir():
        f.unlink()
    iconset.rmdir()
print("Simgeler:", ", ".join(p.name for p in sorted(OUT.glob("ikon.*"))))
