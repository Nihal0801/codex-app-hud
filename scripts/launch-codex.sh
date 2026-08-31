#!/bin/bash
# Relaunch the ChatGPT app (bundle id com.openai.codex) with a CDP debug port
# so injector/inject.mjs can drive its Electron renderer.
# Port 9223 on purpose: 9222 is commonly taken by Chrome.
set -euo pipefail

PORT="${1:-9223}"
APP="/Applications/ChatGPT.app"

if [ ! -d "$APP" ]; then
  echo "error: $APP not found" >&2
  exit 1
fi

if pgrep -f "ChatGPT" >/dev/null 2>&1; then
  echo "quitting ChatGPT app…"
  osascript -e 'quit app id "com.openai.codex"' 2>/dev/null || true
  for _ in $(seq 1 10); do
    pgrep -f "ChatGPT.app" >/dev/null 2>&1 || break
    sleep 0.5
  done
  # A singleton relaunch will hand the debug flag to a surviving instance, so
  # make sure every process is really gone before we launch.
  if pgrep -f "ChatGPT.app" >/dev/null 2>&1; then
    echo "force-killing remaining processes…"
    pkill -9 -f "ChatGPT" 2>/dev/null || true
    sleep 2
  fi
fi

echo "launching with --remote-debugging-port=$PORT"
open -a "$APP" --args --remote-debugging-port="$PORT"

for _ in $(seq 1 20); do
  if curl -s -m 1 "http://127.0.0.1:$PORT/json/list" >/dev/null 2>&1; then
    echo "CDP is up on 127.0.0.1:$PORT"
    exit 0
  fi
  sleep 0.5
done
echo "warning: CDP port $PORT did not open — the app may strip the flag" >&2
exit 1
