# codex-app-hud

A per-conversation **HUD inside the ChatGPT (Codex) macOS app**: context usage, remaining account quota, the conversation's Git worktree and **live branch** (dirty/detached indicators) — plus per-conversation **sticky-note todos**. Rendered over the Chrome DevTools Protocol into the app's own window; the official app is never modified.

<p align="center">
  <img src="docs/assets/hud-full.png" alt="The HUD living inside the Codex app window (app content blurred)" />
</p>
<p align="center">
  <img src="docs/assets/hud-card.png" width="420" alt="The HUD card: context, quota, worktree, branch, sticky notes" />
  &nbsp;&nbsp;
  <img src="docs/assets/hud-mini.png" width="96" alt="Minimized to a corner icon with an open-todo badge" />
</p>

> Same technique class as [Codex Dream Skin](https://github.com/Fei-Away/Codex-Dream-Skin): loopback-only CDP injection, signature intact, real interactive DOM (no fake overlay windows). Terminal user? See [codex-hud](https://github.com/fwyc0573/codex-hud) — a tmux HUD for the Codex **CLI**; this project is the HUD for the desktop **app**.

> **Not affiliated with OpenAI.** This tool drives the app's local debug channel (loopback only); nothing in the app bundle is modified, but OpenAI does not endorse it. Use at your own discretion.

**Platform: macOS only** (for now).

## Features

- **Follows the active conversation** — event-driven (MutationObserver push), switches instantly with the sidebar; title mirrors exactly what the sidebar shows, including renames
- **Live git** — branch, dirty dot, detached-HEAD badge, read fresh from the resolved worktree (fs.watch on `.git/HEAD`)
- **Sticky notes** — per-conversation todos on the card: add / edit inline / check off / copy / delete; stored under the stable thread id in `~/.codex-app-hud/notes.json`
- **Minimize to icon** — the card flies into a draggable corner icon with an open-todo badge; click to expand
- **Click-to-copy** — worktree path and branch name
- **Multi-worktree binding** — a conversation whose real work lands in a created worktree can be bound to it (confidence-gated auto-bind, or explicit `--bind`)
- **Self-diagnosing** — a broken Codex DOM probe degrades to a visible "Tracking unavailable" state plus `~/.codex-app-hud/injector-health.json`, never a crash

## Quick start

Requirements: macOS, the ChatGPT desktop app (Codex), Node ≥ 22. No `npm install` needed for the overlay — the daemon has zero dependencies.

```bash
git clone <this repo> && cd codex-app-hud
./scripts/install-autostart.sh
```

That's it — set-and-forget. It installs two per-user LaunchAgents (app launches with the CDP flag at login; daemon kept alive with a watchdog) and relaunches the app once. From then on, use the app completely normally. Remove everything with `./scripts/install-autostart.sh --uninstall`.

Manual one-session run, health checks, multi-worktree binding, coexistence with other CDP tools (`--port auto`), and the full architecture are documented in **[src/injector/README.md](src/injector/README.md)**.

## Layout

```
src/
  injector/        # the product: CDP daemon (inject.mjs), injected payload
                   # (overlay.js), multi-worktree binder — zero dependencies
  shared/          # data layer used by both tracks: session store, git
                   # snapshot reader, sticky-notes store
  mcp/             # optional MCP plugin track: tools (init_session,
                   # get_session_view) + MCP Apps widget (L1 inline)
scripts/           # user entry points: launch-codex.sh, install-autostart.sh
tests/             # vitest unit suite (pnpm install + pnpm test)
docs/              # design docs / spike findings
```

## Two presentation tracks

1. **CDP injector (`src/injector/`) — the main track.** Paints the card inside the Codex window. Unofficial (drives the app's debug channel) but robust: it renders into its own DOM element and depends on exactly one Codex selector, which is health-monitored.
2. **MCP plugin (`src/mcp/`) — optional.** Official plugin surface; renders an inline widget card in the conversation (Codex's PIP `requestDisplayMode` is currently a no-op stub, so inline is the ceiling — see the [design doc](docs/superpowers/specs/2026-08-28-codex-pip-session-metadata-design.md)). Register via `.mcp.json` if you want the `init_session` / `get_session_view` tools; the overlay does not need it.

## Development

```bash
pnpm install        # only needed for tests / the MCP track
pnpm test           # vitest unit suite
pnpm overlay        # run the daemon in the foreground (port 9223)
pnpm overlay:health # last health status; exit 1 if the DOM probe broke
```

Data lives in `~/.codex-app-hud/` (`sessions.json`, `notes.json`, `injector-health.json`; override the store path with `CODEX_APP_HUD_DATA`).

## Security & caveats

- The debug port is **loopback-only**, but any local process can reach it while the app runs flagged — quit the app (or uninstall autostart) when you don't want that.
- Unofficial / ToS grey area: nothing in the app bundle is modified and its signature stays intact, but OpenAI does not endorse driving the app's debug channel.
- A Codex update can change the sidebar DOM or the state db schema; the overlay degrades visibly instead of crashing, and `pnpm overlay:health` tells you what broke.

## License

[MIT](LICENSE)
