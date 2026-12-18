#!/usr/bin/env bash
# Launches Agent Calendar from the project venv and opens it in the browser.
# macOS: double-click in Finder, run ./start.command, or use the Desktop shortcut. Linux: ./start.sh. Ctrl+C stops it.
set -euo pipefail
cd "$(dirname "$0")"

if [ -f .env ]; then
  # Read PORT from .env when it isn't already set in the environment
  ENV_PORT="$(sed -n 's/^[[:space:]]*PORT[[:space:]]*=[[:space:]]*["'\'']*\([0-9]*\).*/\1/p' .env | tail -1)"
fi
PORT="${PORT:-${ENV_PORT:-5174}}"
URL="http://127.0.0.1:${PORT}"

open_url() {
  if command -v open >/dev/null 2>&1 && [ "$(uname)" = Darwin ]; then open "$1"
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$1" >/dev/null 2>&1 || true
  else echo "Open $1 in your browser"; fi
}

if [ ! -x .venv/bin/node ] || [ ! -d node_modules ]; then
  echo "First run — running setup…"
  ./setup.sh
fi
# shellcheck disable=SC1091
source .venv/bin/activate

if curl -fs "${URL}/api/executors" >/dev/null 2>&1; then
  echo "Agent Calendar already running at ${URL}"
  open_url "$URL"
  exit 0
fi

# Rebuild the UI only when sources changed since the last build
if [ ! -f dist/index.html ] || [ -n "$(find web vite.config.js -newer dist/index.html -type f 2>/dev/null | head -1)" ]; then
  echo "▶ Building UI…"
  npm run build --silent
fi

( for _ in $(seq 1 40); do
    curl -fs "${URL}/api/executors" >/dev/null 2>&1 && { open_url "$URL"; exit 0; }
    sleep 0.25
  done ) &

echo "▶ Starting Agent Calendar at ${URL} (Ctrl+C to stop)"
NODE_ENV=production PORT="$PORT" exec node server/index.js
