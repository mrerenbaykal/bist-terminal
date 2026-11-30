"""Dosya yolları: uygulama dosyaları (salt okunur) ve kullanıcı verileri (yazılabilir).

- Kaynak koddan çalışırken (python server.py) veriler eskisi gibi proje klasöründe durur.
- Paketlenmiş uygulamada (PyInstaller) uygulama klasörü salt okunur olabilir; veriler
  kullanıcının uygulama verisi klasörüne yazılır:
    macOS   : ~/Library/Application Support/EB Terminal
    Windows : %APPDATA%\\EB Terminal
    Linux   : ~/.local/share/EB Terminal
- EB_DATA_DIR ortam değişkeni verilirse o klasör kullanılır.
"""

import os
import shutil
import sys
from pathlib import Path

APP_NAME = "EB Terminal"
OLD_APP_NAME = "BIST Terminal"  # 1.0.0'daki ad; yalnızca eski verileri bulmak için
APP_VERSION = "1.0.0"
# Yeni sürümlerin yayınlandığı GitHub deposu ("kullanici/depo"). Boşsa güncelleme kontrolü yapılmaz.
UPDATE_REPO = os.environ.get("EB_UPDATE_REPO", "mrerenbaykal/bist-terminal")
FROZEN = bool(getattr(sys, "frozen", False))

# Uygulama dosyaları (static/ vb.): PyInstaller bunları sys._MEIPASS altına açar
BUNDLE_DIR = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
STATIC_DIR = BUNDLE_DIR / "static"


def _user_data_dir(name: str = APP_NAME) -> Path:
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / name
    if os.name == "nt":
        return Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming") / name
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / name


def migrate_data(new: Path, old: Path) -> Path:
    """Uygulamanın eski adındaki veri klasörünü ilk açılışta yenisine kopyalar ve kullanılacak klasörü döndürür.

    Eski klasör silinmez. Önce geçici klasöre kopyalanıp sonra adı değiştirilir: kopyalama yarıda kalırsa eksik
    veriyle açılmaz, o açılışta eski klasör kullanılır ve sonraki açılışta yeniden denenir.
    """
    if new.exists() or not old.is_dir():
        return new
    tmp = new.with_name(f"{new.name}.tasima-{os.getpid()}")
    try:
        # Günlük, port ve önbellek yeniden oluşur. "pencere" Windows'ta açık uygulamada kilitli olabilir.
        shutil.copytree(old, tmp, ignore=shutil.ignore_patterns("gunluk.txt", "sunucu.port", "onbellek", "pencere", "*.tmp"))
        tmp.rename(new)
        return new
    except OSError:
        shutil.rmtree(tmp, ignore_errors=True)
        return new if new.exists() else old  # aynı anda açılan ikinci kopya taşımayı bitirmiş olabilir


if os.environ.get("EB_DATA_DIR"):
    DATA_DIR = Path(os.environ["EB_DATA_DIR"]).expanduser()
elif FROZEN:
    DATA_DIR = migrate_data(_user_data_dir(), _user_data_dir(OLD_APP_NAME))
else:
    DATA_DIR = Path(__file__).resolve().parent

CACHE_DIR = DATA_DIR / "onbellek"
DATA_DIR.mkdir(parents=True, exist_ok=True)
CACHE_DIR.mkdir(parents=True, exist_ok=True)
