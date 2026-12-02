"""Uygulamayla gelen kütüphanelerin lisans metinlerini tek dosyada toplar (eb_terminal.spec derlerken çağırır).

Metinler derlemede gerçekten kurulu olan sürümlerden alınır; bu yüzden elle güncellemek gerekmez.
"""

import importlib.metadata as metadata
import re
import sys
import sysconfig
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LICENSE_FILE = re.compile(r"(licen[cs]e|copying|notice|authors)", re.I)
# Yalnızca derlerken kullanılan araçlar. PyInstaller listede kalır: açılış programı (bootloader) pakete girer.
BUILD_ONLY = {"pip", "pyinstaller-hooks-contrib", "altgraph", "macholib", "pefile"}
LINE = "=" * 78


def _name(dist) -> str:
    return re.sub(r"[-_.]+", "-", dist.metadata["Name"] or "").lower()


def _python_license() -> str:
    for p in (Path(sysconfig.get_path("stdlib")) / "LICENSE.txt", Path(sys.base_prefix) / "LICENSE.txt",
              Path(sys.base_prefix) / "LICENSE"):
        if p.is_file():
            return p.read_text("utf-8", "replace")
    raise SystemExit("Derleme durduruldu: Python lisans metni bulunamadı")


def _texts(dist) -> list[str]:
    out = []
    for f in dist.files or []:
        if ".dist-info" not in str(f) or not LICENSE_FILE.search(f.name) or f.suffix.lower() in (".py", ".pyc"):
            continue
        path = Path(dist.locate_file(f))
        if path.is_file():
            out.append(f"--- {f.name} ---\n{path.read_text('utf-8', 'replace').strip()}")
    return out


def build_text(excluded: tuple[str, ...] = ()) -> str:
    """excluded: pakete alınmayan kütüphaneler (modül adlarıyla)."""
    skip = BUILD_ONLY | {re.sub(r"[-_.]+", "-", x).lower() for x in excluded}
    parts = [
        "EB TERMİNAL: ÜÇÜNCÜ TARAF LİSANSLARI\n\nUygulamayla gelen kütüphaneler ve lisansları aşağıdadır. "
        "EB Terminal'in kendi kodu MIT lisanslıdır.\nMPL 2.0 ve LGPL gibi lisanslı kütüphanelerin kaynak kodu, "
        "yanlarında yazan adreslerden ve https://pypi.org adresinden alınabilir.",
        f"{LINE}\nPython {sys.version.split()[0]}\n{LINE}\n{_python_license().strip()}",
        f"{LINE}\nTradingView Lightweight Charts (https://www.tradingview.com)\n{LINE}\n"
        + (ROOT / "static" / "lwc-LICENSE.txt").read_text("utf-8").strip(),
        *(f"{LINE}\nYazı tipi: {name} (static/fonts)\n{LINE}\n" + (ROOT / "static" / "fonts" / f"{file}-OFL.txt").read_text("utf-8").strip()
          for name, file in (("Cinzel", "cinzel"), ("JetBrains Mono", "jetbrains-mono"))),
    ]
    dists = {_name(d): d for d in metadata.distributions() if d.metadata["Name"]}
    for name in sorted(dists):
        if name in skip or "mupdf" in name:
            continue
        d, md = dists[name], dists[name].metadata
        lic = md.get("License-Expression") or (md.get("License") or "").strip().split("\n")[0] or ", ".join(
            c.split("::")[-1].strip() for c in md.get_all("Classifier") or [] if c.startswith("License"))
        urls = [md.get("Home-page") or ""] + [u.split(",", 1)[-1].strip() for u in md.get_all("Project-URL") or []]
        url = next((u for u in urls if u.startswith("http")), f"https://pypi.org/project/{name}/")
        texts = _texts(d) or ["Bu paket ayrı bir lisans dosyası içermiyor; lisansı yukarıda, kaynağı verilen adrestedir."]
        parts.append(f"{LINE}\n{md['Name']} {d.version} | {lic or 'lisans bilgisi aşağıda'}\n{url}\n{LINE}\n" + "\n\n".join(texts))
    return "\n\n".join(parts) + "\n"


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    print(build_text())
