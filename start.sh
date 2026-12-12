#!/usr/bin/env bash
# Quick Cut: starts the Python backend, the website and the public Cloudflare link in 1 go.
#
#   ./start.sh        production mode (npm run build + start): faster and steadier, use this for the demo
#   ./start.sh dev    dev mode (npm run dev): reloads when you change code
#
# Press Ctrl+C once to stop everything. Logs are in .logs/ if something won't start.
# Put this file in the project root (neo_2026/), next to main.py, then run: chmod +x start.sh

set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WEB="$ROOT/web"
LOGS="$ROOT/.logs"
MODE="${1:-prod}"
BACKEND_PORT=8000
WEB_PORT=3000
mkdir -p "$LOGS"

stop_all() {
  trap - EXIT INT TERM
  echo
  echo "Stopping backend, website and tunnel..."
  kill 0 2>/dev/null   # everything this script started is in its process group
}
trap stop_all EXIT INT TERM

fail() { echo "ERROR: $1"; exit 1; }

# ---------- checks ----------
command -v node >/dev/null        || fail "Node isn't installed. Run: sudo apt install nodejs npm"
command -v cloudflared >/dev/null || fail "cloudflared isn't installed (see the install steps in the plan)."
[ -x "$ROOT/.venv/bin/uvicorn" ]  || fail "No Python venv with uvicorn. Run: cd $ROOT && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt"
[ -f "$WEB/.env.local" ] || [ -f "$WEB/.env" ] || echo "WARNING: web/.env.local is missing, so the AI features won't have their API keys."
for f in logo.png favicon.ico apple-touch-icon.png icon-192.png icon-512.png; do
  [ -f "$WEB/public/$f" ] || echo "WARNING: web/public/$f is missing."
done
for port in $BACKEND_PORT $WEB_PORT; do
  if ss -ltn 2>/dev/null | grep -q ":$port "; then
    fail "Port $port is already in use. Close the old terminal that's running it (or run: fuser -k $port/tcp)."
  fi
done

wait_for() {  # url, name, seconds
  for _ in $(seq 1 "$3"); do
    curl -fs -o /dev/null "$1" && { echo "  $2 is up"; return 0; }
    sleep 1
  done
  fail "$2 didn't start within $3 s. Check $LOGS/"
}

# ---------- 1. backend ----------
echo "Starting the Python backend on port $BACKEND_PORT..."
( cd "$ROOT" && exec .venv/bin/uvicorn main:app --port "$BACKEND_PORT" ) >"$LOGS/backend.log" 2>&1 &
wait_for "http://localhost:$BACKEND_PORT/docs" "Backend" 60

# ---------- 2. website ----------
cd "$WEB" || fail "No web/ folder next to this script."
# The browser calls the backend at /py/... on port 3000, and Next.js forwards that to port 8000
# (rewrite in web/next.config.ts). The phone can't reach port 8000 through the tunnel.
# Set here so it wins over the .env files; NEXT_PUBLIC_ values are baked in at build time.
export NEXT_PUBLIC_API_URL=/py
export BACKEND_URL="http://localhost:$BACKEND_PORT"
if [ ! -d node_modules ]; then
  echo "Installing website packages (first run only)..."
  npm install >"$LOGS/npm-install.log" 2>&1 || fail "npm install failed. See $LOGS/npm-install.log"
fi
if [ "$MODE" = "dev" ]; then
  echo "Starting the website in dev mode on port $WEB_PORT..."
  npm run dev -- -p "$WEB_PORT" >"$LOGS/web.log" 2>&1 &
else
  echo "Building the website (about a minute)..."
  npm run build >"$LOGS/build.log" 2>&1 || fail "Build failed. See $LOGS/build.log"
  echo "Starting the website on port $WEB_PORT..."
  npm run start -- -p "$WEB_PORT" >"$LOGS/web.log" 2>&1 &
fi
wait_for "http://localhost:$WEB_PORT" "Website" 120

# ---------- 3. public link ----------
URL=""
for attempt in 1 2 3; do
  echo "Opening the public link (try $attempt)..."
  : >"$LOGS/tunnel.log"
  cloudflared tunnel --url "http://localhost:$WEB_PORT" >"$LOGS/tunnel.log" 2>&1 &
  TUNNEL_PID=$!
  for _ in $(seq 1 40); do
    URL=$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOGS/tunnel.log" | head -n1)
    [ -n "$URL" ] && break
    kill -0 "$TUNNEL_PID" 2>/dev/null || break   # cloudflared quit (usually the 429 rate limit)
    sleep 1
  done
  [ -n "$URL" ] && break
  kill "$TUNNEL_PID" 2>/dev/null
  echo "  Cloudflare refused the link (probably rate limited). Waiting 20 s..."
  sleep 20
done

echo
echo "=========================================================="
echo "  Quick Cut is running"
echo "  On this laptop:  http://localhost:$WEB_PORT"
if [ -n "$URL" ]; then
  echo "  On the phone:    $URL"
  echo "$URL" >"$ROOT/.tunnel-url"
  echo "  (saved to .tunnel-url; if it changed, update capacitor.config.json and rebuild in Xcode)"
else
  echo "  No public link: Cloudflare kept refusing. The laptop still works."
  echo "  Try again in a few minutes, or switch to your phone hotspot."
fi
echo "  Logs: $LOGS/"
echo "  Press Ctrl+C to stop everything."
echo "=========================================================="

wait
