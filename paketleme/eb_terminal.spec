# PyInstaller tarifi: EB Terminal masaüstü uygulaması
#   macOS  : dist/EB Terminal.app
#   Windows: dist/EB Terminal.exe (tek dosya)
# Kullanım (proje klasöründen): pyinstaller --noconfirm paketleme/eb_terminal.spec
import os
import sys

from PyInstaller.utils.hooks import collect_all, collect_submodules, copy_metadata

ROOT = os.path.abspath(os.path.join(SPECPATH, ".."))
sys.path.insert(0, ROOT)
sys.path.insert(0, SPECPATH)
from lisanslar import build_text  # noqa: E402
from paths import APP_NAME, APP_VERSION  # noqa: E402

datas = [(os.path.join(ROOT, "static"), "static"), (os.path.join(ROOT, "LICENSE"), ".")]
binaries, hidden = [], []
# Veri dosyaları, ikili kütüphaneler ve dinamik içe aktarmalar (borsapy sağlayıcıları, curl_cffi, sertifikalar)
for pkg in ("borsapy", "yfinance", "curl_cffi", "certifi", "tzdata"):
    d, b, h = collect_all(pkg)
    datas += d
    binaries += b
    hidden += h
hidden += collect_submodules("uvicorn") + collect_submodules("anthropic") + collect_submodules("openai")
# keyring, parola kasası eklentisini paket bilgisinden bulur; bilgi de pakete girmeli
hidden += collect_submodules("keyring.backends")
datas += copy_metadata("keyring")

# PyMuPDF AGPL ya da ticari lisanslıdır, MIT lisanslı bu uygulamayla dağıtılmaz. borsapy onu yalnızca KAP'taki fon
# varlık PDF'leri için ister; uygulama bu özelliği kullanmaz. onnxruntime yalnızca PyMuPDF için gelir (paketi büyütür).
NOT_BUNDLED = ("pymupdf", "pymupdf4llm", "pymupdf_layout", "fitz", "mupdf", "onnxruntime")


def is_excluded(name):
    """Modül, dosya ya da klasör adının herhangi bir parçası paketlenmemesi gerekenlerden mi?"""
    parts = name.replace("\\", "/").replace(".", "/").lower().split("/")
    return any(p in NOT_BUNDLED or "mupdf" in p for p in parts)


hidden = [h for h in hidden if not is_excluded(h)]

os.makedirs(workpath, exist_ok=True)
licenses = os.path.join(workpath, "LISANSLAR.txt")
with open(licenses, "w", encoding="utf-8") as f:
    f.write(build_text(NOT_BUNDLED))
datas.append((licenses, "."))

a = Analysis(
    [os.path.join(ROOT, "app.py")],
    pathex=[ROOT],
    datas=datas,
    binaries=binaries,
    hiddenimports=hidden,
    excludes=["tkinter", "matplotlib", "IPython", "pytest", "notebook", "PyInstaller", *NOT_BUNDLED],
    noarchive=False,
)
leaked = sorted({item[0] for toc in (a.pure, a.binaries, a.datas) for item in toc if is_excluded(item[0])})
if leaked:
    raise SystemExit(f"Derleme durduruldu: dağıtılmaması gereken paket bulundu: {leaked[:10]}")
required = {"anthropic", "openai", "keyring", "httpx", "webview"}
if sys.platform == "darwin":
    required |= {"bildirim", "UserNotifications"}
missing = required - {item[0] for item in a.pure}
if missing:
    raise SystemExit(f"Derleme durduruldu: gerekli paket eksik: {sorted(missing)}")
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
        bundle_identifier="com.ebterminal.app",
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
