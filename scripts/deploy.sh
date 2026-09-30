#!/bin/bash
#
# Deploy pixoo64-streamer on the deployment host (root@your-host).
#
# Usage:  bash scripts/deploy.sh
#
# Pulls the latest main and reinstalls dependencies only when package.json or
# package-lock.json changed. The modular version is not finished yet and is not
# registered in pm2, so this script only updates code and dependencies; as soon
# as a pm2 process named $APP exists it is restarted and verified as well.
# .env (secrets) and db.json (runtime state) on the server are never touched.
set -euo pipefail

APP=pixoo64-streamer
DIR=/root/pixoo64-streamer
PORT=5000

cd "$DIR"

if [ -n "$(git status --porcelain)" ]; then
  echo "[deploy] WARNUNG: Arbeitsverzeichnis nicht sauber:"
  git status --short
  echo "[deploy] Abbruch - erst klaeren, sonst geht der Stand verloren."
  exit 2
fi

BEFORE_HEAD=$(git rev-parse --short HEAD)
LOCK_BEFORE=$(sha256sum package-lock.json | cut -d' ' -f1)

echo "[deploy] HEAD vorher: $BEFORE_HEAD"
git pull --ff-only
AFTER_HEAD=$(git rev-parse --short HEAD)
echo "[deploy] HEAD nachher: $AFTER_HEAD"

LOCK_AFTER=$(sha256sum package-lock.json | cut -d' ' -f1)
if [ "$LOCK_BEFORE" != "$LOCK_AFTER" ]; then
  echo "[deploy] Dependencies geaendert -> npm ci --omit=dev"
  npm ci --omit=dev
else
  echo "[deploy] Dependencies unveraendert - kein npm install"
fi

# Die modulare Version verlangt Node >= 22.9 (--env-file-if-exists, engines).
REQUIRED_MAJOR=22
REQUIRED_MINOR=9
NODE_V=$(node -v)
NODE_MAJOR=$(echo "$NODE_V" | sed -E 's/^v([0-9]+)\..*/\1/')
NODE_MINOR=$(echo "$NODE_V" | sed -E 's/^v[0-9]+\.([0-9]+)\..*/\1/')
if [ "$NODE_MAJOR" -lt "$REQUIRED_MAJOR" ] ||
   { [ "$NODE_MAJOR" -eq "$REQUIRED_MAJOR" ] && [ "$NODE_MINOR" -lt "$REQUIRED_MINOR" ]; }; then
  echo "[deploy] HINWEIS: Node $NODE_V ist aelter als $REQUIRED_MAJOR.$REQUIRED_MINOR (engines)."
  echo "[deploy]          Code und Dependencies sind aktuell, starten laesst sich die App hier nicht."
fi

if ! pm2 jlist | python3 -c "
import json,sys
sys.exit(0 if any(p['name'] == '$APP' for p in json.load(sys.stdin)) else 1)
"; then
  echo "[deploy] $APP ist noch nicht in pm2 registriert - nur Code/Dependencies aktualisiert."
  echo "[deploy] fertig: $AFTER_HEAD."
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
  echo "[deploy] FEHLER im error-Log nach dem Neustart:"
  echo "$NEW_ERR"
  exit 3
fi

INDEX_CODE=$(curl -s -o /tmp/deploy-pixoo-index.html -w '%{http_code}' -m 10 "http://127.0.0.1:$PORT/" || echo 000)
echo "[deploy] GET / -> $INDEX_CODE"
if [ "$INDEX_CODE" != "200" ]; then
  echo "[deploy] FEHLER: Virtuelle Anzeige antwortet nicht."
  exit 4
fi

WS_CODE=$(curl -s -o /dev/null -w '%{http_code}' -m 5 \
  -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
  "http://127.0.0.1:$PORT/stream" 2>/dev/null || true)
echo "[deploy] WS /stream -> ${WS_CODE:-keine Antwort}"
case "${WS_CODE:-}" in
  101*) ;;
  *)
    echo "[deploy] FEHLER: WebSocket /stream antwortet nicht (101 erwartet)."
    exit 5
    ;;
esac

echo "[deploy] fertig: $AFTER_HEAD laeuft, error-Log sauber, Anzeige und Stream antworten."
