#!/bin/bash
# macOS uygulamasını derler.
# Çıktılar: dist/EB Terminal.app  ve paylaşmak için  dist/EB-Terminal-mac.zip
set -e
cd "$(dirname "$0")/.."
PROJE="$PWD"
PY="$PROJE/.venv/bin/python"
[ -x "$PY" ] || python3 -m venv .venv
"$PY" -m pip install -q -r requirements-app.txt
"$PY" paketleme/ikon_uret.py

# Masaüstü/Belgeler iCloud ile eşitleniyorsa dosyalara eklenen öznitelikler imzalamayı bozar.
# Bu yüzden derleme iCloud dışındaki geçici bir klasörde yapılır, sonuç dist/ klasörüne kopyalanır.
IS="${TMPDIR:-/tmp}/eb-terminal-derleme"
rm -rf "$IS"
"$PY" -m PyInstaller --noconfirm --log-level ERROR --distpath "$IS/dist" --workpath "$IS/build" paketleme/eb_terminal.spec
APP="$IS/dist/EB Terminal.app"
xattr -cr "$APP"
if [ -n "$APPLE_SIGN_ID" ]; then
  # Apple Developer ID ile imza + noter onayı (IMZALAMA.md). Arkadaşlarında uyarısız açılır.
  #   APPLE_SIGN_ID       : "Developer ID Application: Ad Soyad (TAKIMID)"
  #   APPLE_NOTARY_PROFILE: xcrun notarytool store-credentials ile kaydedilen profil adı
  find "$APP/Contents" -type f \( -name "*.so" -o -name "*.dylib" -o -perm -u+x \) -print0 |
    xargs -0 codesign --force --timestamp --options runtime --entitlements paketleme/entitlements.plist --sign "$APPLE_SIGN_ID" 2>/dev/null || true
  codesign --force --timestamp --options runtime --entitlements paketleme/entitlements.plist --sign "$APPLE_SIGN_ID" "$APP"
  codesign --verify --deep --strict "$APP"
  if [ -n "$APPLE_NOTARY_PROFILE" ]; then
    ditto -c -k --norsrc --keepParent "$APP" "$IS/noter.zip"
    xcrun notarytool submit "$IS/noter.zip" --keychain-profile "$APPLE_NOTARY_PROFILE" --wait
    xcrun stapler staple "$APP"
  fi
else
  codesign --force --deep --sign - "$APP"        # geçici (ad-hoc) imza: Apple Silicon'da açılabilmesi için gerekli
  codesign --verify --deep --strict "$APP"
fi

mkdir -p dist
rm -rf "dist/EB Terminal.app" "dist/EB Terminal" dist/EB-Terminal-mac.zip
ditto -c -k --norsrc --keepParent "$APP" dist/EB-Terminal-mac.zip
ditto --norsrc "$APP" "dist/EB Terminal.app"
rm -rf "$IS"
echo "Hazır: dist/EB Terminal.app  ve  dist/EB-Terminal-mac.zip ($(du -h dist/EB-Terminal-mac.zip | cut -f1))"
