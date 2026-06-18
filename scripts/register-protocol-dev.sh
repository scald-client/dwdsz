#!/usr/bin/env bash
# Registers cqr-launcher:// protocol handler pointing to the dev electron binary.

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ELECTRON_BIN="$(node -p "require('electron')")"
DESKTOP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
DESKTOP_FILE="$DESKTOP_DIR/cqr-launcher-dev.desktop"

mkdir -p "$DESKTOP_DIR"

cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Name=CQR Launcher (Dev)
Exec="$ELECTRON_BIN" "$REPO_DIR"
MimeType=x-scheme-handler/cqr-launcher;
Terminal=false
NoDisplay=true
EOF

update-desktop-database "$DESKTOP_DIR" 2>/dev/null || true
xdg-mime default cqr-launcher-dev.desktop x-scheme-handler/cqr-launcher

echo "Registered cqr-launcher:// → $ELECTRON_BIN $REPO_DIR"
echo "Test with: xdg-open cqr-launcher://launchprofile/test"
