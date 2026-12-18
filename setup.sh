#!/usr/bin/env bash
# One-time setup: Python venv + Node.js (via nodeenv) inside it + npm deps + production build.
set -euo pipefail
cd "$(dirname "$0")"

NODE_VERSION="${NODE_VERSION:-lts}"   # app needs Node >= 22

if [ ! -x .venv/bin/python ]; then
  echo "▶ Creating .venv"
  python3 -m venv .venv
fi
.venv/bin/pip install -q --upgrade pip
.venv/bin/pip install -q -r requirements.txt

if [ ! -x .venv/bin/node ]; then
  echo "▶ Installing Node.js ($NODE_VERSION) into .venv"
  .venv/bin/nodeenv -p --node="$NODE_VERSION" --prebuilt
fi

# shellcheck disable=SC1091
source .venv/bin/activate
echo "▶ Node $(node -v), npm $(npm -v)"
npm install --no-fund --no-audit
npm run build
chmod +x start.command start.sh
# Repo hooks: block committing .env / data/ / skills/local/ and run gitleaks when available
[ -d .git ] && git config core.hooksPath .githooks || true
echo "✅ Setup complete. Launch with ./start.command (macOS, or double-click it in Finder) or ./start.sh (Linux)."
