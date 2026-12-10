#!/bin/bash
#
# Deploy pixoo64-streamer to a host that already has the repository checked out
# and the app registered in pm2.
#
# Usage:  DEPLOY_DIR=/path/to/pixoo64-streamer [DEPLOY_HOST=root@your-host] \
#           [DEPLOY_PORT=5000] bash scripts/deploy.sh
#
# Run it on the host itself (the default) or over ssh with DEPLOY_HOST set.
#
# Pulls the latest main and reinstalls dependencies only when package.json or
# package-lock.json changed. The modular version is the live service: the pm2
# process $APP is restarted and verified after every deploy (GET /, the /stream
# WebSocket handshake and the error log). .env (secrets) and db.json (runtime
# state) on the server are never touched.
set -euo pipefail

APP=pixoo64-streamer
DIR=${DEPLOY_DIR:-/root/pixoo64-streamer}
PORT=${DEPLOY_PORT:-5000}

if [ -n "${DEPLOY_HOST:-}" ]; then
  exec ssh "$DEPLOY_HOST" "DEPLOY_DIR='$DIR' DEPLOY_PORT='$PORT' bash -s" < "$0"
fi

cd "$DIR"

# pages/gifs/assets/backgrounds is where the app installs and removes
# backgrounds, so it is never clean while the panel is in use; *.bak-* files are
# leftovers of a dependency change. Neither is code, and neither can be lost by a
# pull, so they do not block a deploy.
DIRTY=$(git status --porcelain -- . ':!pages/gifs/assets/backgrounds' ':!*\.bak-*')
if [ -n "$DIRTY" ]; then
  echo "[deploy] WARNING: working directory is not clean:"
  echo "$DIRTY"
  echo "[deploy] Aborting - resolve this first, otherwise the state will be lost."
  exit 2
fi

BEFORE_HEAD=$(git rev-parse --short HEAD)
LOCK_BEFORE=$(sha256sum package-lock.json | cut -d' ' -f1)

echo "[deploy] HEAD before: $BEFORE_HEAD"
git pull --ff-only
AFTER_HEAD=$(git rev-parse --short HEAD)
echo "[deploy] HEAD after: $AFTER_HEAD"

LOCK_AFTER=$(sha256sum package-lock.json | cut -d' ' -f1)
if [ "$LOCK_BEFORE" != "$LOCK_AFTER" ]; then
  echo "[deploy] Dependencies changed -> npm ci --omit=dev"
  npm ci --omit=dev
else
  echo "[deploy] Dependencies unchanged - no npm install"
fi

# The modular version requires Node >= 22.9 (--env-file-if-exists, engines).
REQUIRED_MAJOR=22
REQUIRED_MINOR=9
NODE_V=$(node -v)
NODE_MAJOR=$(echo "$NODE_V" | sed -E 's/^v([0-9]+)\..*/\1/')
NODE_MINOR=$(echo "$NODE_V" | sed -E 's/^v[0-9]+\.([0-9]+)\..*/\1/')
if [ "$NODE_MAJOR" -lt "$REQUIRED_MAJOR" ] ||
   { [ "$NODE_MAJOR" -eq "$REQUIRED_MAJOR" ] && [ "$NODE_MINOR" -lt "$REQUIRED_MINOR" ]; }; then
  echo "[deploy] NOTE: Node $NODE_V is older than $REQUIRED_MAJOR.$REQUIRED_MINOR (engines)."
  echo "[deploy]       Code and dependencies are up to date, but the app cannot start here."
fi

if ! pm2 jlist | python3 -c "
import json,sys
sys.exit(0 if any(p['name'] == '$APP' for p in json.load(sys.stdin)) else 1)
"; then
  echo "[deploy] $APP is not registered in pm2 yet - only code/dependencies updated."
  echo "[deploy] done: $AFTER_HEAD."
  exit 0
fi

ERR_LOG=/root/.pm2/logs/${APP}-error.log
BEFORE_ERR=$(wc -l < "$ERR_LOG" 2>/dev/null || echo 0)

echo "[deploy] pm2 restart $APP"
pm2 restart "$APP" --update-env >/dev/null
sleep 6

STATUS=$(pm2 jlist | python3 -c "
import json,sys
for p in json.load(sys.stdin):
    if p['name'] == '$APP':
        print(p['pm2_env']['status'])
")
echo "[deploy] pm2 status: $STATUS"

NEW_ERR=$(tail -n +$((BEFORE_ERR + 1)) "$ERR_LOG" 2>/dev/null | head -10)
if [ -n "$NEW_ERR" ]; then
  echo "[deploy] ERROR in the error log after restart:"
  echo "$NEW_ERR"
  exit 3
fi

INDEX_CODE=$(curl -s -o /tmp/deploy-pixoo-index.html -w '%{http_code}' -m 10 "http://127.0.0.1:$PORT/" || echo 000)
echo "[deploy] GET / -> $INDEX_CODE"
if [ "$INDEX_CODE" != "200" ]; then
  echo "[deploy] ERROR: virtual display is not responding."
  exit 4
fi

WS_CODE=$(curl -s -o /dev/null -w '%{http_code}' -m 5 \
  -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
  "http://127.0.0.1:$PORT/stream" 2>/dev/null || true)
echo "[deploy] WS /stream -> ${WS_CODE:-no response}"
case "${WS_CODE:-}" in
  101*) ;;
  *)
    echo "[deploy] ERROR: WebSocket /stream is not responding (101 expected)."
    exit 5
    ;;
esac

echo "[deploy] done: $AFTER_HEAD is running, error log clean, display and stream respond."
