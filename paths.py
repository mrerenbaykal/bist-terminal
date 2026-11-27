"""Dosya yolları: uygulama dosyaları (salt okunur) ve kullanıcı verileri (yazılabilir).

- Kaynak koddan çalışırken (python server.py) veriler eskisi gibi proje klasöründe durur.
- Paketlenmiş uygulamada (PyInstaller) uygulama klasörü salt okunur olabilir; veriler
  kullanıcının uygulama verisi klasörüne yazılır:
    macOS   : ~/Library/Application Support/BIST Terminal
    Windows : %APPDATA%\\BIST Terminal
    Linux   : ~/.local/share/BIST Terminal
- BIST_DATA_DIR ortam değişkeni verilirse o klasör kullanılır.
"""

import os
import sys
from pathlib import Path

APP_NAME = "BIST Terminal"
APP_VERSION = "1.0.0"
# Yeni sürümlerin yayınlandığı GitHub deposu ("kullanici/depo"). Boşsa güncelleme kontrolü yapılmaz.
UPDATE_REPO = os.environ.get("BIST_UPDATE_REPO", "mrerenbaykal/bist-terminal")
FROZEN = bool(getattr(sys, "frozen", False))

# Uygulama dosyaları (static/ vb.): PyInstaller bunları sys._MEIPASS altına açar
BUNDLE_DIR = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
STATIC_DIR = BUNDLE_DIR / "static"


def _user_data_dir() -> Path:
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / APP_NAME
    if os.name == "nt":
        return Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming") / APP_NAME
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / APP_NAME


if os.environ.get("BIST_DATA_DIR"):
    DATA_DIR = Path(os.environ["BIST_DATA_DIR"]).expanduser()
elif FROZEN:
    DATA_DIR = _user_data_dir()
else:
    DATA_DIR = Path(__file__).resolve().parent

CACHE_DIR = DATA_DIR / "onbellek"
DATA_DIR.mkdir(parents=True, exist_ok=True)
CACHE_DIR.mkdir(parents=True, exist_ok=True)
