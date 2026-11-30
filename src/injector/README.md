# Desktop HUD injector

Start with the [macOS install guide](../../README.md#install-on-macos). The injector runs as a Node.js process and uses the Chrome DevTools Protocol (CDP) to render the HUD under the active Codex composer.

## Diagnostics

Run these commands from the repository root:

```bash
node src/injector/inject.mjs --health
node src/injector/inject.mjs --port 9223 --diagnose
```

`--health` prints the most recent status from `~/.codex-app-hud/injector-health.json`. A broken sidebar probe exits with status 1, and a missing status file exits with status 2. Check `hud.attached` to confirm that the overlay mounted. The diagnosis command reports the active thread, overlay presence, and event bindings for each connected app page. Its output can contain chat identifiers and should be reviewed before sharing.

The launcher defaults to port `9223`. Pass the same alternate port to both `./scripts/launch-codex.sh` and the injector if needed. If another tool already launched ChatGPT with a local debug port, run the injector with `--port auto` to detect it. Use `--poll` to switch to fixed three-second polling for troubleshooting.

## Local data

- The active chat comes from the Codex sidebar. The injector queries the Codex SQLite state database in read-only mode for workspace and subagent metadata. Set `CODEX_STATE_DB` to override the database path.
- The injector tails the active chat's Codex session log for available tool activity, commands, token usage, quota samples, and the latest Git-valid execution directory. On startup it reads a bounded window of recent history, then reads appended events.
- Git data comes from the resolved worktree. An explicit binding takes precedence over the latest recorded execution directory, which takes precedence over the workspace recorded for the chat.
- Inspect notes are keyed by saved chat and stored locally. Settings are saved in the app renderer's local storage. Set `CODEX_APP_HUD_DATA` to override the session-store file path. Notes and health diagnostics use the same directory as that file.
- Sidebar changes, local file updates, and Git changes trigger refreshes. A 30-second check reconnects after app or window changes.

## Worktree bindings

To pin a chat to a worktree, start with the binder's dry run:

```bash
node src/injector/bind-worktrees.mjs
node src/injector/bind-worktrees.mjs --bind <threadIdPrefix> <worktreeName>
```

The first command lists inferred bindings. Use `--apply` to apply the high-confidence proposals in bulk. Bindings are written to the HUD's local session store and read by the running injector.
