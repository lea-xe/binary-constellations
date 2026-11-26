#!/bin/bash
# Double-click to start Binary Constellations as a full-screen installation (macOS).
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  osascript -e 'display alert "Node.js is not installed" message "Install Node.js 22 or newer from nodejs.org, then double-click this file again."'
  exit 1
fi

if [ ! -f dist/index.html ]; then
  echo "Building…"
  [ -d node_modules ] || npm install
  npm run build || exit 1
fi

node scripts/kiosk.mjs "$@"
