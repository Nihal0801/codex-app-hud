#!/bin/bash
# Relaunch the ChatGPT app (bundle id com.openai.codex) with a CDP debug port
# so injector/inject.mjs can drive its Electron renderer.
# Port 9223 on purpose: 9222 is commonly taken by Chrome.
set -euo pipefail

PORT="${1:-9223}"
APP="/Applications/ChatGPT.app"
APP_PATTERN='^/Applications/ChatGPT\.app/Contents/MacOS/ChatGPT([[:space:]]+-|[[:space:]]*$)'

if [[ ! "$PORT" =~ ^[1-9][0-9]{0,4}$ ]] || (( PORT > 65535 )); then
  echo "error: invalid HUD port" >&2
  exit 1
fi

if [ ! -d "$APP" ]; then
  echo "error: $APP not found" >&2
  exit 1
fi

if /usr/bin/pgrep -f "$APP_PATTERN" >/dev/null 2>&1; then
  if /usr/bin/pgrep -f "^/Applications/ChatGPT\.app/Contents/MacOS/ChatGPT .*--remote-debugging-port=$PORT([[:space:]]|$)" >/dev/null 2>&1; then
    echo "ChatGPT already has the HUD launch flag"
    exit 0
  fi
  if /usr/sbin/lsof -nP -a -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "warning: HUD port already occupied; leaving ChatGPT running" >&2
    exit 1
  fi
  echo "quitting ChatGPT app…"
  /usr/bin/osascript -e 'with timeout of 8 seconds' -e 'quit app id "com.openai.codex"' -e 'end timeout' 2>/dev/null || true
  for _ in $(seq 1 10); do
    /usr/bin/pgrep -f "$APP_PATTERN" >/dev/null 2>&1 || break
    sleep 0.5
  done
  # A singleton relaunch will hand the debug flag to a surviving instance, so
  # make sure every process is really gone before we launch.
  if /usr/bin/pgrep -f "$APP_PATTERN" >/dev/null 2>&1; then
    echo "warning: ChatGPT did not quit cleanly; leaving it running" >&2
    exit 1
  fi
fi

if /usr/sbin/lsof -nP -a -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "warning: HUD port already occupied; leaving it alone" >&2
  exit 1
fi
echo "launching with --remote-debugging-port=$PORT"
/usr/bin/open -a "$APP" --args --remote-debugging-address=127.0.0.1 --remote-debugging-port="$PORT"

for _ in $(seq 1 20); do
  if /usr/bin/curl -fsS -m 1 --noproxy '*' "http://127.0.0.1:$PORT/json/list" >/dev/null 2>&1; then
    echo "CDP is up on 127.0.0.1:$PORT"
    exit 0
  fi
  sleep 0.5
done
echo "warning: CDP port $PORT did not open — the app may strip the flag" >&2
exit 1
