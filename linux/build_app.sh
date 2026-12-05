#!/usr/bin/env bash
# ------------------------------------------------------------------
# build_app.sh — build (and install) SchemX for Linux.
#
#   ./build_app.sh               # build into dist/linux-unpacked
#   ./build_app.sh --install     # build, then install for this user (no root):
#                                #   ~/.local/opt/schemx, ~/.local/bin/schemx, menu entry, icon,
#                                #   the .schemx file type and SchemX as its default application
#   ./build_app.sh --package     # also make .deb and .tar.gz packages in dist/
#   ./build_app.sh --uninstall   # remove what --install put in ~/.local
#
# Needs Node.js (npm): ~/eda/tools/node/bin when present, else PATH. Run from source: ./run.sh
# ------------------------------------------------------------------
set -euo pipefail
HERE=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd -P)
[ -x "$HOME/eda/tools/node/bin/node" ] && export PATH="$HOME/eda/tools/node/bin:$PATH"
EXE=schemx
NAME=SchemX
MIME=application/x-schemx
install=0 package=0 uninstall=0
for a in "$@"; do
    case "$a" in
        --install) install=1 ;;
        --package) package=1 ;;
        --uninstall) uninstall=1 ;;
        -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
        *) echo "unknown option $a" >&2; exit 2 ;;
    esac
done
say() { echo "==> $*"; }
apps="$HOME/.local/share/applications"
icons="$HOME/.local/share/icons/hicolor/512x512"
mime="$HOME/.local/share/mime"
refresh_desktop() {
    command -v update-mime-database > /dev/null && update-mime-database "$mime" || true
    command -v update-desktop-database > /dev/null && update-desktop-database -q "$apps" || true
    command -v gtk-update-icon-cache > /dev/null && gtk-update-icon-cache -q -t "$HOME/.local/share/icons/hicolor" 2> /dev/null || true
}
if [ $uninstall = 1 ]; then
    rm -rf "$HOME/.local/opt/$EXE" "$HOME/.local/bin/$EXE" "$apps/$EXE.desktop" "$icons/apps/$EXE.png" \
        "$icons/mimetypes/application-x-schemx.png" "$mime/packages/$EXE.xml"
    refresh_desktop
    say "removed $EXE"
    exit 0
fi
command -v npm > /dev/null || { echo "npm not found: install Node.js (sudo apt install nodejs npm, or unpack it into ~/eda/tools/node)" >&2; exit 1; }
cd "$HERE"
say "building $NAME"
npm install --no-fund --no-audit > /dev/null
node node_modules/electron/install.js
if [ ! -f build/icon.png ]; then
    # The icon is drawn by Chromium's canvas: headless under xvfb when there is no display.
    if [ -n "${DISPLAY:-}" ]; then run=(); else run=(env -u WAYLAND_DISPLAY xvfb-run -a); fi
    "${run[@]}" node_modules/electron/dist/electron build/make_icon.js build/icon.png 512 --no-sandbox --ozone-platform=x11
fi
npx electron-builder --linux dir --publish never
[ $package = 1 ] && npx electron-builder --linux deb tar.gz --publish never
if [ $install = 1 ]; then
    src="$HERE/dist/linux-unpacked" dest="$HOME/.local/opt/$EXE"
    [ -x "$src/$EXE" ] || { echo "$src/$EXE missing: the build failed?" >&2; exit 1; }
    say "installing into $dest"
    rm -rf "$dest"
    mkdir -p "$HOME/.local/opt" "$HOME/.local/bin" "$apps" "$icons/apps" "$icons/mimetypes" "$mime/packages"
    cp -a "$src" "$dest"
    cp build/icon.png "$icons/apps/$EXE.png"
    cp build/icon.png "$icons/mimetypes/application-x-schemx.png"
    # Chromium's sandbox needs chrome-sandbox owned by root with mode 4755 (Ubuntu 24.04+ also restricts the
    # user-namespace sandbox). Without that the app starts with --no-sandbox; it only loads its own pages.
    cat > "$HOME/.local/bin/$EXE" << EOF
#!/bin/sh
# $NAME launcher (written by build_app.sh)
app="$dest/$EXE"
sb="$dest/chrome-sandbox"
if [ "\$(stat -c %u:%a "\$sb" 2> /dev/null)" = "0:4755" ]; then exec "\$app" "\$@"; fi
exec "\$app" --no-sandbox "\$@"
EOF
    chmod +x "$HOME/.local/bin/$EXE"
    cat > "$mime/packages/$EXE.xml" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
  <mime-type type="$MIME">
    <comment>SchemX drawing</comment>
    <sub-class-of type="application/json"/>
    <icon name="application-x-schemx"/>
    <glob pattern="*.schemx"/>
  </mime-type>
</mime-info>
EOF
    cat > "$apps/$EXE.desktop" << EOF
[Desktop Entry]
Type=Application
Name=$NAME
Comment=Publication-quality circuit schematics, block diagrams and timing diagrams
Exec=$HOME/.local/bin/$EXE %F
Icon=$EXE
Terminal=false
Categories=Graphics;Education;Electronics;
MimeType=$MIME;
StartupWMClass=$NAME
EOF
    refresh_desktop
    command -v xdg-mime > /dev/null && xdg-mime default "$EXE.desktop" "$MIME" || true
    say "installed: start it from the app menu or run '$EXE [file.schemx]'"
    case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo "note: ~/.local/bin is not on PATH" ;; esac
fi
