"""Derlenen uygulamayı gerçekten açıp temel kontrolleri yapar (GitHub derlemesinde çalışır).

  python paketleme/paket_testi.py "dist/EB Terminal.exe"
  python paketleme/paket_testi.py "dist/EB Terminal.app/Contents/MacOS/EB Terminal"

Geçici bir veri klasörü kullanır, gerçek verilere ve API anahtarlarına dokunmaz.
"""

import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.stdout.reconfigure(encoding="utf-8")


def main(exe: str) -> None:
    data = Path(tempfile.mkdtemp(prefix="eb-paket-"))
    with socket.socket() as s:  # açık olan gerçek uygulamaya bağlanmamak için boş bir port
        s.bind(("127.0.0.1", 0))
        test_port = s.getsockname()[1]
    env = {**os.environ, "EB_DATA_DIR": str(data), "EB_APP_PORT": str(test_port)}
    expected = (ROOT / "paths.py").read_text("utf-8").split('APP_VERSION = "')[1].split('"')[0]
    proc = subprocess.Popen([exe], env=env)
    port_file, log_file = data / "sunucu.port", data / "gunluk.txt"

    def call(path: str, method: str = "GET") -> tuple[int, str]:
        req = urllib.request.Request(f"http://127.0.0.1:{port_file.read_text().strip()}{path}", method=method)
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.status, r.read().decode("utf-8")
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode("utf-8", "replace")

    def check(name: str, ok: bool, detail: object = "") -> None:
        print(("TAMAM  " if ok else "HATA   ") + name, detail if not ok else "", flush=True)
        if not ok:
            raise AssertionError(name)

    try:
        deadline = time.time() + 120
        while not port_file.exists() and proc.poll() is None and time.time() < deadline:
            time.sleep(0.5)
        check("sunucu açıldı", port_file.exists(), f"çıkış kodu: {proc.poll()}")
        check("uygulama kendini tanıtıyor", "eb-terminal" in call("/api/ping")[1])
        status, page = call("/")
        check("ana sayfa geliyor", status == 200 and "EB Terminal" in page, status)
        check("grafik kütüphanesi pakette", call("/static/lwc.js")[0] == 200)
        check("bildirim onaylanmadan veri verilmiyor", call("/api/state")[0] == 428)
        check("bildirim onaylanıyor", call("/api/notice/accept", "POST")[0] == 200)
        check("onaydan sonra veri açılıyor", call("/api/state")[0] == 200)
        current = json.loads(call("/api/update")[1])["current"]
        check(f"sürüm {expected}", current == expected, current)
        status, text = call("/api/lisanslar")
        check("lisans metinleri pakette", status == 200 and "Lightweight Charts" in text and "\ncertifi " in text and "Yazı tipi: Cinzel" in text, status)
        time.sleep(15)  # pencere açılamazsa uygulama bu sürede kapanır
        check("pencere açık kalıyor", proc.poll() is None, f"çıkış kodu: {proc.poll()}")
        check("günlükte hata yok", "Traceback" not in log_file.read_text("utf-8", "replace"))
    finally:
        if log_file.exists():
            print("--- günlük ---\n" + log_file.read_text("utf-8", "replace")[-4000:], flush=True)
        if os.name == "nt":  # tek dosyalık exe iki süreçle çalışır
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], capture_output=True)
        else:
            proc.terminate()
        try:
            proc.wait(15)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    main(sys.argv[1])
