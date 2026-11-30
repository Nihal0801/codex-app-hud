---
name: codex-hud
description: Set up the Codex App HUD on macOS, check whether its composer status bar is attached, and explain how to use Command Center. Use when the user mentions this plugin or asks to install, start, check, or troubleshoot the HUD.
---

## Setup and status

The plugin bundles the macOS HUD. It needs the ChatGPT desktop app installed in `/Applications` and Node.js 22 or later. Use local execution for status and setup. If the current chat runs remotely, direct the user to a local Codex chat or macOS Terminal.

Resolve the plugin root two directories above the directory that contains this skill. When giving commands, use the actual absolute plugin root and quote it. For status, run `node "<plugin root>/scripts/hud-status.mjs"`. Report the returned state, attachment, and timestamp. If status is stale or unknown, report that a current attachment could not be verified. This command reads a small health summary and emits only status fields.

If the HUD is already attached, point the user to **Inspect** below the composer to open Command Center. They can click the token count to open Usage. Avoid starting a second helper.

For initial setup or a manual restart, provide these commands for macOS Terminal with the actual paths. The launcher can close and reopen the ChatGPT app, so have the user finish active work before starting it and leave Terminal running while using the HUD.

```bash
bash "<plugin root>/scripts/launch-codex.sh" &&
  node "<plugin root>/src/injector/inject.mjs"
```

The launcher enables an app debug port on loopback. Local processes with access to the port can control the app renderer. Press Ctrl+C to stop the foreground helper, then quit and reopen ChatGPT normally to close the listener.

For optional startup at login, use the app install guide in the bundled `README.md` from a stable Git checkout. The plugin cache changes across versions, so avoid using it as a permanent LaunchAgent path.
