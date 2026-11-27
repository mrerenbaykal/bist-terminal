#!/bin/bash
# macOS uygulamasını derler.
# Çıktılar: dist/BIST Terminal.app  ve paylaşmak için  dist/BIST-Terminal-mac.zip
set -e
cd "$(dirname "$0")/.."
PROJE="$PWD"
PY="$PROJE/.venv/bin/python"
[ -x "$PY" ] || python3 -m venv .venv
"$PY" -m pip install -q -r requirements-app.txt
"$PY" paketleme/ikon_uret.py

# Masaüstü/Belgeler iCloud ile eşitleniyorsa dosyalara eklenen öznitelikler imzalamayı bozar.
# Bu yüzden derleme iCloud dışındaki geçici bir klasörde yapılır, sonuç dist/ klasörüne kopyalanır.
IS="${TMPDIR:-/tmp}/bist-terminal-derleme"
rm -rf "$IS"
"$PY" -m PyInstaller --noconfirm --log-level ERROR --distpath "$IS/dist" --workpath "$IS/build" paketleme/bist_terminal.spec
APP="$IS/dist/BIST Terminal.app"
xattr -cr "$APP"
codesign --force --deep --sign - "$APP"          # geçici (ad-hoc) imza: Apple Silicon'da açılabilmesi için gerekli
codesign --verify --deep --strict "$APP"

mkdir -p dist
rm -rf "dist/BIST Terminal.app" "dist/BIST Terminal" dist/BIST-Terminal-mac.zip
ditto -c -k --norsrc --keepParent "$APP" dist/BIST-Terminal-mac.zip
ditto --norsrc "$APP" "dist/BIST Terminal.app"
rm -rf "$IS"
echo "Hazır: dist/BIST Terminal.app  ve  dist/BIST-Terminal-mac.zip ($(du -h dist/BIST-Terminal-mac.zip | cut -f1))"
