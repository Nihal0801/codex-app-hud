# Codex App HUD

A status bar under the Codex composer in the ChatGPT macOS app. See whether Codex is working, how long the turn has been running, and how much context and quota you have left. Open **Inspect** to see what Codex recorded for the current chat.

## Command Center preview

![Command Center overview showing a running turn, context usage, tool calls, commands, subagents, files, and failures](docs/screenshots/command-center-overview.png)

![Compact HUD showing a running turn, elapsed time, tokens, context, remaining quota, and Git branch](docs/screenshots/command-center-status-bar.png)

## What it shows

- **Status bar** — working status, active tool, elapsed time, cumulative tokens, context usage, remaining five-hour and weekly quotas, and live Git branch and worktree.
- **Activity and Terminal** — recorded tool calls, commands, and available shell output.
- **Plugins & skills** — recorded plugin calls, skill invocations, and skill file reads.
- **Subagents** — recorded subagents and their last known status.
- **Notes and Settings** — add per-chat notes and choose which metrics and panels appear.

Metrics and activity depend on the local records your Codex version provides. Quota values reflect the latest reported account sample. Hover over the quota to see when it was recorded.

## Install on macOS

You need the ChatGPT desktop app in `/Applications`, Git, and Node.js 22 or newer. Finish any active chats before setup. The launch script quits and reopens ChatGPT with a local Chrome DevTools Protocol (CDP) port. Local processes that can reach the port can control the app renderer while it is open.

```bash
git clone https://github.com/Nihal0801/codex-app-hud.git
cd codex-app-hud
./scripts/launch-codex.sh
node src/injector/inject.mjs
```

Keep that terminal running, then open a Codex chat. To stop the HUD, press **Ctrl+C** in the terminal, quit ChatGPT, and reopen it normally to close the debug port.

<details>
<summary>Start automatically at login</summary>

From the cloned repository, run:

```bash
./scripts/install-autostart.sh
```

The installer registers two per-user macOS LaunchAgents, relaunches ChatGPT, and starts the HUD in the background. The background process can relaunch ChatGPT if it detects that the debug port has been unavailable for an extended period. Keep the repository at the same path while autostart is enabled.

To remove the LaunchAgents, run `./scripts/install-autostart.sh --uninstall`, then quit and reopen ChatGPT normally to close the debug port.

</details>

## Screenshots from v0.2.0

<details>
<summary>Composer, Plugins &amp; skills, Activity, Terminal, and status bar</summary>

![Codex composer with the HUD showing working status, elapsed time, token usage, context, quota, and Git branch](docs/screenshots/composer-hud.png)

**Plugins & skills**

![Plugins and skills tab with recorded calls and skill file reads](docs/screenshots/plugins-and-skills.png)

**Activity**

![Activity tab with recorded shell and tool calls](docs/screenshots/activity.png)

**Terminal**

![Terminal tab with recorded commands](docs/screenshots/terminal.png)

**Active tool and compact status bar**

![HUD showing the active exec tool](docs/screenshots/working-tool.png)

![Close-up of the compact HUD status bar](docs/screenshots/status-bar.png)

</details>

## Compatibility and data

This is an unofficial macOS add-on. It uses the desktop app's local debug interface and leaves the app bundle intact. Desktop app updates can change the composer layout or local data format that the overlay relies on.

The overlay reads local Codex session records and displays excerpts from commands and outputs in Inspect. Notes and diagnostics are stored in `~/.codex-app-hud/`. Review what Inspect displays before screen sharing. Check the HUD with `node src/injector/inject.mjs --health`. See the [injector documentation](src/injector/README.md) for more diagnostics and configuration.

## Codex plugin

The composer overlay currently installs through the macOS scripts above. OpenAI's [plugin architecture](https://developers.openai.com/plugins/concepts/plugins) documents skills, MCP tools, and MCP-hosted interfaces. It does not document a composer extension point. The upstream MCP widget in `src/mcp/` is an inline experiment and can serve as a starting point for a future Codex companion plugin.

## Development

```bash
pnpm install --frozen-lockfile
pnpm test
```

## Credits

This fork builds on the MIT-licensed [sxy-kumako/codex-app-hud](https://github.com/sxy-kumako/codex-app-hud) by xiongji. The original copyright notice is included in [LICENSE](LICENSE).
