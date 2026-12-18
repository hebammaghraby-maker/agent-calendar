#!/usr/bin/env bash
# macOS: creates "Agent Calendar.app" (default: ~/Desktop) that opens start.command in Terminal.
# Linux: creates an app-menu entry (~/.local/share/applications/agent-calendar.desktop).
# Drag the app into the Dock or /Applications for one-click launching.
set -euo pipefail
cd "$(dirname "$0")"

if [ "$(uname)" != Darwin ]; then
  # Linux: add an app-menu entry that runs start.sh in a terminal
  DESKTOP_DIR="${1:-$HOME/.local/share/applications}"
  mkdir -p "$DESKTOP_DIR"
  cat > "$DESKTOP_DIR/agent-calendar.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Agent Calendar
Comment=Skill orchestration calendar
Exec="$(pwd)/start.sh"
Terminal=true
Categories=Development;
EOF
  echo "✅ Created $DESKTOP_DIR/agent-calendar.desktop"
  exit 0
fi

DEST="${1:-$HOME/Desktop}"
APP="$DEST/Agent Calendar.app"
LAUNCHER="$(pwd)/start.command"

rm -rf "$APP"
osacompile -o "$APP" -e "do shell script \"open -a Terminal \" & quoted form of \"$LAUNCHER\""

# Calendar emoji icon (best effort; app works without it)
if command -v sips >/dev/null && command -v iconutil >/dev/null; then
  TMP="$(mktemp -d)"
  cat > "$TMP/icon.swift" <<'SWIFT'
import AppKit
let size = NSSize(width: 1024, height: 1024)
let img = NSImage(size: size)
img.lockFocus()
NSColor(calibratedRed: 0.12, green: 0.11, blue: 0.29, alpha: 1).setFill()
NSBezierPath(roundedRect: NSRect(origin: .zero, size: size), xRadius: 220, yRadius: 220).fill()
let s = NSAttributedString(string: "🗓️", attributes: [.font: NSFont.systemFont(ofSize: 700)])
let b = s.size()
s.draw(at: NSPoint(x: (size.width - b.width) / 2, y: (size.height - b.height) / 2))
img.unlockFocus()
let rep = NSBitmapImageRep(data: img.tiffRepresentation!)!
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
SWIFT
  if swift "$TMP/icon.swift" "$TMP/icon.png" 2>/dev/null; then
    mkdir -p "$TMP/icon.iconset"
    for sz in 16 32 128 256 512; do
      sips -z $sz $sz "$TMP/icon.png" --out "$TMP/icon.iconset/icon_${sz}x${sz}.png" >/dev/null
      sips -z $((sz * 2)) $((sz * 2)) "$TMP/icon.png" --out "$TMP/icon.iconset/icon_${sz}x${sz}@2x.png" >/dev/null
    done
    iconutil -c icns "$TMP/icon.iconset" -o "$APP/Contents/Resources/applet.icns" && touch "$APP"
  fi
  rm -rf "$TMP"
fi
echo "✅ Created $APP"
