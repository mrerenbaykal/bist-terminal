"""EB Terminal masaüstü uygulaması.

Sunucuyu arka planda başlatır ve arayüzü tarayıcı yerine kendi penceresinde açar
(macOS'ta WebKit, Windows'ta Edge WebView2). Pencere kapanınca uygulama da kapanır.

Geliştirirken:  python app.py
Paketlemek için: BENIOKU.txt > "UYGULAMA OLARAK PAKETLEMEK"
"""

import json
import os
import sys
import threading
import time
import urllib.request
from pathlib import Path

import paths

# Paketlenmiş (pencereli) uygulamada konsol yoktur: çıktılar günlük dosyasına yazılır
if paths.FROZEN or sys.stdout is None:
    _log = open(paths.DATA_DIR / "gunluk.txt", "a", encoding="utf-8", buffering=1)
    sys.stdout = sys.stderr = _log
    print(f"\n--- {time.strftime('%Y-%m-%d %H:%M:%S')} açılış ---", flush=True)

import uvicorn  # noqa: E402
import webview  # noqa: E402

import server  # noqa: E402

# Tarayıcı sürümü 8765'i kullanır; uygulama ayrı bir port kullanır ki ikisi aynı anda açılabilsin.
# Port sabit kalmalı: pencerenin ayarları (tema, grafik tercihleri) bu adrese bağlı saklanır.
# EB_APP_PORT yalnızca testler içindir: açık olan gerçek uygulamaya bağlanmadan denemeyi sağlar.
APP_PORT = int(os.environ.get("EB_APP_PORT") or 18765)
PORT_FILE = paths.DATA_DIR / "sunucu.port"


def running_instance(port: int) -> bool:
    """Bu portta zaten açık bir EB Terminal var mı?"""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/ping", timeout=1) as r:
            return b"eb-terminal" in r.read()
    except Exception:
        return False


class Api:
    """Arayüzün (JavaScript) çağırabildiği masaüstü işlevleri: window.pywebview.api.*"""

    def __init__(self) -> None:
        self.window = None

    def quit(self) -> None:
        """Açılış bildirimi kabul edilmezse uygulamayı kapatır."""
        self.window.destroy()

    def save_file(self, name: str, content: str):
        res = self.window.create_file_dialog(webview.FileDialog.SAVE, save_filename=name,
                                             file_types=("CSV dosyası (*.csv)", "Tüm dosyalar (*.*)"))
        if not res:
            return False
        path = Path(res if isinstance(res, str) else res[0])
        path.write_text(content, encoding="utf-8")
        return str(path)


def start_server() -> tuple[str, uvicorn.Server | None]:
    candidates = [APP_PORT]
    try:
        saved = int(PORT_FILE.read_text(encoding="utf-8").strip())
        if saved not in candidates:
            candidates.append(saved)
    except Exception:
        pass
    for p in candidates:
        if running_instance(p):  # ikinci kez açıldıysa aynı sunucuya yeni pencere
            return f"http://127.0.0.1:{p}", None
    port = server.pick_port(APP_PORT)
    srv = uvicorn.Server(uvicorn.Config(server.app, host="127.0.0.1", port=port, log_level="warning", log_config=None))
    threading.Thread(target=srv.run, daemon=True, name="sunucu").start()
    deadline = time.time() + 30
    while not srv.started:
        if time.time() > deadline:
            raise RuntimeError("Sunucu 30 saniyede başlamadı")
        time.sleep(0.05)
    try:
        PORT_FILE.write_text(str(port), encoding="utf-8")
    except Exception:
        pass
    return f"http://127.0.0.1:{port}", srv


def setup_notifications(window) -> None:
    """Mac bildirimlerini EB Terminal adına gönderir; hata olursa uygulama bildirimsiz açılır."""
    try:
        import bildirim

        def on_click(page: str) -> None:
            window.restore()
            window.show()
            if page:
                # Açılış uyarısı ekrandaysa adres saklanır, sayfa onaydan sonra açılır
                window.run_js(f"location.hash = {json.dumps(page)}")

        def ask() -> None:
            server.notice_accepted.wait()
            bildirim.ask_permission()

        bildirim.setup(on_click)
        server.native_notify = bildirim.send
        threading.Thread(target=ask, daemon=True, name="bildirim-izni").start()
    except Exception as e:
        server.note_error("Mac bildirimleri", e)
        server.native_notify = lambda *_: None  # osascript'e dönülmez: tıklayınca Betik Düzenleyici'yi açar


def main() -> None:
    url, srv = start_server()
    api = Api()
    api.window = webview.create_window(
        "EB Terminal", url, js_api=api,
        width=1440, height=900, min_size=(1024, 680),
        background_color="#0D1214", text_select=True, zoomable=True,
    )
    if paths.FROZEN and sys.platform == "darwin":
        setup_notifications(api.window)
    webview.settings["ALLOW_DOWNLOADS"] = True
    webview.settings["OPEN_EXTERNAL_LINKS_IN_BROWSER"] = True  # KAP bağlantıları tarayıcıda açılır
    webview.start(private_mode=False, storage_path=str(paths.DATA_DIR / "pencere"))
    if srv:
        srv.should_exit = True
        PORT_FILE.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
