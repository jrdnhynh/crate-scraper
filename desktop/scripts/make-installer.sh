#!/bin/sh
# Builds the Windows installer on Linux or Mac without Wine:
# electron-builder makes the app folder, then NSIS packs it with build/installer.nsi.
set -e
cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./package.json').version")
npm run site
npx electron-builder --win dir
NSIS=$(ls -d "$HOME"/.cache/electron-builder/nsis-3*/nsis-3* 2>/dev/null | head -1)
if [ -z "$NSIS" ]; then
  npx electron-builder --win nsis >/dev/null 2>&1 || true
  NSIS=$(ls -d "$HOME"/.cache/electron-builder/nsis-3*/nsis-3* | head -1)
fi
OS=linux; [ "$(uname)" = Darwin ] && OS=mac
NSISDIR="$NSIS" "$NSIS/$OS/makensis" -V2 -DVERSION="$VERSION" build/installer.nsi
ls -la release/*.exe
