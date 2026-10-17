#!/usr/bin/env sh
# macOS/Linux: ./start.sh (real mode) or ./start.sh demo
cd "$(dirname "$0")"
if [ ! -d backend/node_modules ] || [ ! -d frontend/node_modules ] || [ ! -d ai-service/.venv ]; then
  npm run setup || exit 1
  echo "Add your keys to .env, then run ./start.sh again (or ./start.sh demo)."; exit 0
fi
if [ "$1" = "demo" ]; then npm run demo; else npm run dev; fi
