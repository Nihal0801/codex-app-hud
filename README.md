# Codex App HUD

Codex App HUD is an open-source Codex HUD for the ChatGPT desktop app on macOS, maintained by Nihal Patel. The composer status bar shows activity, token usage, context, and quota at a glance. Open **Inspect** for the current chat’s Command Center.

## Latest design preview

The Usage tab breaks down last-turn and conversation tokens, including cached input, reasoning, and quota.

![Command Center Usage tab with last-turn and conversation token totals, cache hit rate, context usage, and account quota](docs/screenshots/command-center-usage.png)

![Command Center overview after a completed turn, showing duration, activity metrics, and remaining quota](docs/screenshots/command-center-completed-overview.png)

![Completed-turn status bar with elapsed time, tokens, and separate context and quota meters](docs/screenshots/hud-status-bar-quota-meters.png)

## Earlier screenshots

<details>
<summary>View earlier screenshots (13)</summary>

Select a thumbnail to open the full-size screenshot.

### Compact HUD and Command Center

| Status bar | Command Center |
| --- | --- |
| [![Compact status bar with separate context and quota meters](docs/screenshots/hud-status-bar-compact-meters.png)](docs/screenshots/hud-status-bar-compact-meters.png) | [![Command Center with compact meters and remaining quota](docs/screenshots/command-center-compact-meters.png)](docs/screenshots/command-center-compact-meters.png) |
| [![Completed turn with elapsed time, tokens, and quota meters](docs/screenshots/hud-status-bar-completed.png)](docs/screenshots/hud-status-bar-completed.png) | |

### Earlier design preview

| Status bar | Command Center |
| --- | --- |
| [![Refreshed status bar with tool activity, tokens, quota, and Git branch](docs/screenshots/latest-hud-status-bar.png)](docs/screenshots/latest-hud-status-bar.png) | [![Refreshed Command Center with connection status and activity metrics](docs/screenshots/latest-command-center.png)](docs/screenshots/latest-command-center.png) |

### Command Center

| Status bar | Overview |
| --- | --- |
| [![Compact HUD from the first Command Center preview](docs/screenshots/command-center-status-bar.png)](docs/screenshots/command-center-status-bar.png) | [![First Command Center overview with running-turn metrics](docs/screenshots/command-center-overview.png)](docs/screenshots/command-center-overview.png) |

### Screenshots from v0.2.0

| HUD and Inspect views | |
| --- | --- |
| [![Composer with working status, elapsed time, tokens, and quota](docs/screenshots/composer-hud.png)](docs/screenshots/composer-hud.png) | [![Plugins and skills tab with recorded calls and skill file reads](docs/screenshots/plugins-and-skills.png)](docs/screenshots/plugins-and-skills.png) |
| [![Activity tab with recorded shell and tool calls](docs/screenshots/activity.png)](docs/screenshots/activity.png) | [![Terminal tab with recorded commands](docs/screenshots/terminal.png)](docs/screenshots/terminal.png) |
| [![HUD showing the active exec tool](docs/screenshots/working-tool.png)](docs/screenshots/working-tool.png) | [![Close-up of the compact HUD status bar](docs/screenshots/status-bar.png)](docs/screenshots/status-bar.png) |

</details>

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

## Compatibility and data

This is an unofficial macOS add-on. It uses the desktop app's local debug interface and leaves the app bundle intact. Desktop app updates can change the composer layout or local data format that the overlay relies on.

The overlay reads local Codex session records and displays excerpts from commands and outputs in Inspect. Notes and diagnostics are stored in `~/.codex-app-hud/`. Review what Inspect displays before screen sharing. Check the HUD with `node src/injector/inject.mjs --health`. See the [injector documentation](src/injector/README.md) for more diagnostics and configuration.

## Install the Codex plugin

Add the GitHub-backed marketplace once:

```bash
codex plugin marketplace add Nihal0801/codex-app-hud
```

In the desktop app, open **Plugins**, choose the **Codex App HUD** marketplace, open **Codex App HUD**, and click **Install**. Reopen the app to refresh the marketplace list if needed.

You can also install from the CLI:

```bash
codex plugin add codex-app-hud@nihal-codex-hud
```

In a new local Codex chat, select **Codex App HUD** and ask “Check whether my Codex HUD is running” or “Help me set up the Codex HUD on this Mac.” The plugin bundles the HUD and guides you through launching it from Terminal. The macOS helper draws the composer bar. Press **Inspect** to open [Command Center](docs/command-center.md).

To refresh the marketplace, run `codex plugin marketplace upgrade nihal-codex-hud`. To remove the plugin, run `codex plugin remove codex-app-hud@nihal-codex-hud`. Use the macOS uninstall instructions above if you separately enabled startup at login.

## Development

```bash
pnpm install --frozen-lockfile
pnpm test
```

## Credits

This fork builds on the MIT-licensed [sxy-kumako/codex-app-hud](https://github.com/sxy-kumako/codex-app-hud) by xiongji. The original copyright notice is included in [LICENSE](LICENSE).
