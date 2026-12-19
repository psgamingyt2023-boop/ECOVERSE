#!/bin/sh
# Build the Windows app and wrap it in a real NSIS installer.
#
# No Wine and no Windows machine: electron-builder packages the app
# (--win dir), then NSIS's own Linux compiler makes the installer that installs
# it, creates the shortcuts, registers it in Settings > Apps and can upgrade an
# earlier copy in place.
set -e
cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./package.json').version")
NSIS=${NSIS:-$HOME/.cache/electron-builder/nsis/nsis-3.0.4.1}

echo "== packaging the app (v$VERSION) =="
rm -rf dist
npx electron-builder --win dir

echo "== trimming what the app never uses =="
# Electron ships a translation file for every language; this app is English
# only, and the other 50 add tens of megabytes to every download.
find dist/win-unpacked/locales -type f ! -name 'en-US.pak' -delete 2>/dev/null || true
du -sh dist/win-unpacked

echo "== building the installer =="
NSISDIR="$NSIS" "$NSIS/linux/makensis" -V2 \
  -DSOURCE="$(pwd)/dist/win-unpacked" \
  -DVERSION="$VERSION" -DVERSION4="$VERSION.0" \
  installer/installer.nsi

OUT="dist/BanasthaliLibraryRecords-Setup-$VERSION.exe"
ls -l "$OUT"
sha256sum "$OUT"
