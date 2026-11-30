#!/bin/bash
set -euo pipefail

root="$HOME/Library/Application Support/Codex App HUD"
agents="$HOME/Library/LaunchAgents"
domain="gui/$(/usr/bin/id -u)"
labels=(com.codex-app-hud.app-launch com.codex-app-hud.injector)
helper="${labels[1]}"

unload_jobs() {
  for label in "${labels[@]}"; do
    /bin/launchctl bootout "$domain/$label" 2>/dev/null || true
  done
}

case "${1:-status}" in
  status)
    for label in "${labels[@]}"; do
      if /bin/launchctl print "$domain/$label" >/dev/null 2>&1; then
        printf '%s is loaded\n' "$label"
      else
        printf '%s is unloaded\n' "$label"
      fi
    done
    ;;
  disable)
    unload_jobs
    for label in "${labels[@]}"; do /bin/launchctl disable "$domain/$label"; done
    printf 'HUD startup disabled. Quit ChatGPT and reopen it normally to close the existing local debugging listener.\n'
    ;;
  enable)
    for label in "${labels[@]}"; do
      test -f "$agents/$label.plist"
    done
    for label in "${labels[@]}"; do
      /bin/launchctl enable "$domain/$label"
      if ! /bin/launchctl print "$domain/$label" >/dev/null 2>&1; then
        /bin/launchctl bootstrap "$domain" "$agents/$label.plist"
      fi
    done
    ;;
  rollback)
    checkpoint="${2:-before-command-center}"
    [[ "$checkpoint" =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,80}$ ]]
    backup="$root/backups/$checkpoint"
    test -f "$backup/src/injector/inject.mjs"
    restored="$(mktemp -d "$root/.restore.XXXXXX")"
    /bin/cp -R "$backup/src" "$restored/src"
    current="$root/backups/before-rollback-$(date +%Y%m%d-%H%M%S)-$$"
    /bin/mkdir "$current"
    /bin/mv "$root/src" "$current/src"
    if ! /bin/mv "$restored/src" "$root/src"; then
      /bin/mv "$current/src" "$root/src"
      exit 1
    fi
    /bin/rmdir "$restored"
    /bin/launchctl kickstart -k "$domain/$helper"
    printf 'Restored checkpoint %s. Saved the replaced source under %s.\n' "$checkpoint" "$current"
    ;;
  uninstall)
    unload_jobs
    saved="$(mktemp -d "$root/backups/uninstalled-agents.XXXXXX")"
    for label in "${labels[@]}"; do
      if [[ -f "$agents/$label.plist" ]]; then /bin/mv "$agents/$label.plist" "$saved/$label.plist"; fi
    done
    printf 'HUD launch agents removed. Quit ChatGPT and reopen normally to close its existing debugging listener. HUD files and backups were kept.\n'
    ;;
  *)
    printf 'Usage: %s {status|disable|enable|rollback [checkpoint]|uninstall}\n' "$0" >&2
    exit 2
    ;;
esac
