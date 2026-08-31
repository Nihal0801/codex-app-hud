#!/bin/bash
# One-time setup that removes the "must launch via script" habit entirely.
# After this, everything is automatic:
#
#   login            → ChatGPT starts WITH the CDP flag (LaunchAgent 1)
#   daemon           → injector runs persistently, restarts on crash (LaunchAgent 2)
#   flag ever lost   → the daemon's --auto-relaunch watchdog re-flags the app
#                      (e.g. after an app auto-update relaunches itself, or a
#                      manual flagless launch)
#
# Day-to-day the user just clicks the Dock icon like any app — clicking a
# RUNNING app only brings it to front, so the flag from login survives.
#
#   ./injector/install-autostart.sh [port]     # install (default 9223)
#   ./injector/install-autostart.sh --uninstall
#
# Nothing in /Applications is modified; this only writes two per-user
# LaunchAgents and can be fully removed with --uninstall.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"        # scripts/
ROOT="$(dirname "$DIR")"                     # repo root
AGENTS="$HOME/Library/LaunchAgents"
L1="$AGENTS/com.codex-app-hud.app-launch.plist"
L2="$AGENTS/com.codex-app-hud.injector.plist"
LOG="$HOME/.codex-app-hud/injector.log"

# agents from the project's former name — cleaned up on install AND uninstall
OLD1="$AGENTS/com.codex-better-tabs.app-launch.plist"
OLD2="$AGENTS/com.codex-better-tabs.injector.plist"
remove_legacy() {
  launchctl unload "$OLD1" 2>/dev/null || true
  launchctl unload "$OLD2" 2>/dev/null || true
  rm -f "$OLD1" "$OLD2"
}

if [ "${1:-}" = "--uninstall" ]; then
  remove_legacy
  launchctl unload "$L1" 2>/dev/null || true
  launchctl unload "$L2" 2>/dev/null || true
  rm -f "$L1" "$L2"
  pkill -f "inject.mjs --port" 2>/dev/null || true
  echo "removed both LaunchAgents and stopped the daemon (the app itself is untouched)"
  echo "note: a running ChatGPT instance keeps its debug port until you quit it"
  exit 0
fi

PORT="${1:-9223}"
NODE="$(command -v node)"
if [ -z "$NODE" ]; then
  echo "error: node not found in PATH (need Node >= 22)" >&2
  exit 1
fi

mkdir -p "$AGENTS" "$(dirname "$LOG")"

# LaunchAgent 1 — launch the app flagged at login. launch-codex.sh handles the
# quit-first dance, so this also self-heals a Login Items copy that starts the
# app flagless before us.
cat > "$L1" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.codex-app-hud.app-launch</string>
  <key>ProgramArguments</key><array>
    <string>/bin/bash</string>
    <string>$DIR/launch-codex.sh</string>
    <string>$PORT</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
PLIST

# LaunchAgent 2 — the injector daemon, kept alive, with the watchdog on.
cat > "$L2" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.codex-app-hud.injector</string>
  <key>ProgramArguments</key><array>
    <string>$NODE</string>
    <string>$ROOT/src/injector/inject.mjs</string>
    <string>--port</string>
    <string>$PORT</string>
    <string>--auto-relaunch</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
PLIST

remove_legacy # upgrading from the old project name must not leave two daemons

# Never run two daemons: duplicate CDP bindings would double-apply note ops.
pkill -f "inject.mjs --port" 2>/dev/null || true
sleep 1

launchctl unload "$L1" 2>/dev/null || true
launchctl unload "$L2" 2>/dev/null || true
launchctl load "$L1"   # relaunches the app flagged right now (one-time restart)
launchctl load "$L2"

echo "installed:"
echo "  $L1  (app launches flagged at login)"
echo "  $L2  (daemon, kept alive, watchdog on)"
echo "log: $LOG"
echo
echo "From now on just use the app normally — no scripts needed."
