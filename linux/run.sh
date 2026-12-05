#!/usr/bin/env bash
# run.sh — start SchemX from source (no build):  ./run.sh [file.schemx ...] [options]
# Relative paths are taken from the current directory. Installs the npm dependencies (and
# downloads Electron) on first use.
set -euo pipefail
HERE=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd -P)
[ -x "$HOME/eda/tools/node/bin/node" ] && export PATH="$HOME/eda/tools/node/bin:$PATH"
if [ ! -x "$HERE/node_modules/electron/dist/electron" ]; then
    (cd "$HERE" && npm install --no-fund --no-audit > /dev/null && node node_modules/electron/install.js)
fi
# chrome-sandbox in node_modules is not setuid root, so run without the Chromium sandbox (local pages only).
# The app folder is passed explicitly so the current directory (and relative file names) stay as given.
exec "$HERE/node_modules/electron/dist/electron" "$HERE" --no-sandbox "$@"
