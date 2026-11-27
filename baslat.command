#!/bin/bash
# BIST Terminal - macOS başlatıcı
cd "$(dirname "$0")"

PY=""
for c in python3.13 python3.12 python3.11 python3.10 python3; do
  if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' 2>/dev/null; then
    PY="$c"; break
  fi
done

if [ -z "$PY" ]; then
  echo "Python 3.10 veya üstü bulunamadı."
  echo "macOS ile gelen Python eski (3.9). https://www.python.org/downloads/macos/ adresinden"
  echo "güncel Python'u kurun, sonra bu dosyayı tekrar açın."
  read -n 1 -s -r -p "Kapatmak için bir tuşa basın..."
  exit 1
fi

if [ ! -x ".venv/bin/python" ]; then
  echo "İlk kurulum yapılıyor, bu bir kere olur ve 1-2 dakika sürebilir..."
  "$PY" -m venv .venv || { echo "Sanal ortam oluşturulamadı."; exit 1; }
  .venv/bin/python -m pip install --upgrade pip >/dev/null
fi
.venv/bin/python -m pip install -q -r requirements.txt || { echo "Paketler kurulamadı."; exit 1; }

echo "BIST Terminal açılıyor: http://127.0.0.1:8765"
echo "Kapatmak için bu pencerede Ctrl+C'ye basın veya pencereyi kapatın."
.venv/bin/python server.py
