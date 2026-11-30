# PyInstaller tarifi: BIST Terminal masaüstü uygulaması
#   macOS  : dist/BIST Terminal.app
#   Windows: dist/BIST Terminal.exe (tek dosya)
# Kullanım (proje klasöründen): pyinstaller --noconfirm paketleme/bist_terminal.spec
import os
import sys

from PyInstaller.utils.hooks import collect_all, collect_submodules, copy_metadata

ROOT = os.path.abspath(os.path.join(SPECPATH, ".."))
sys.path.insert(0, ROOT)
from paths import APP_NAME, APP_VERSION  # noqa: E402

datas = [(os.path.join(ROOT, "static"), "static")]
binaries, hidden = [], []
# Veri dosyaları, ikili kütüphaneler ve dinamik içe aktarmalar (borsapy sağlayıcıları, curl_cffi, sertifikalar)
for pkg in ("borsapy", "yfinance", "curl_cffi", "certifi", "tzdata"):
    d, b, h = collect_all(pkg)
    datas += d
    binaries += b
    hidden += h
hidden += collect_submodules("uvicorn") + collect_submodules("anthropic")
# keyring, parola kasası eklentisini paket bilgisinden bulur; bilgi de pakete girmeli
hidden += collect_submodules("keyring.backends")
datas += copy_metadata("keyring")

a = Analysis(
    [os.path.join(ROOT, "app.py")],
    pathex=[ROOT],
    datas=datas,
    binaries=binaries,
    hiddenimports=hidden,
    excludes=["tkinter", "matplotlib", "IPython", "pytest", "notebook", "PyInstaller"],
    noarchive=False,
)
pyz = PYZ(a.pure)

if sys.platform == "darwin":
    icon = os.path.join(SPECPATH, "ikon.icns")
    exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name=APP_NAME, console=False,
              icon=icon, upx=False, argv_emulation=False)
    coll = COLLECT(exe, a.binaries, a.datas, name=APP_NAME, upx=False)
    app = BUNDLE(
        coll,
        name=f"{APP_NAME}.app",
        icon=icon,
        bundle_identifier="com.bistterminal.app",
        version=APP_VERSION,
        info_plist={
            "CFBundleDisplayName": APP_NAME,
            "CFBundleShortVersionString": APP_VERSION,
            "NSHighResolutionCapable": True,
            "LSMinimumSystemVersion": "11.0",
            "NSAppTransportSecurity": {"NSAllowsLocalNetworking": True},
            "LSApplicationCategoryType": "public.app-category.finance",
        },
    )
else:
    exe = EXE(pyz, a.scripts, a.binaries, a.datas, [], name=APP_NAME, console=False,
              icon=os.path.join(SPECPATH, "ikon.ico"), upx=False)
