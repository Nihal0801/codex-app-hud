# injector — CDP overlay for the Codex desktop app

An **L3-in-app** presentation path: render session metadata *inside* the ChatGPT (Codex) window without waiting on OpenAI to open a plugin UI surface. It drives the app's Electron renderer over the Chrome DevTools Protocol — the same technique theme tools like codexskin.cn use.

This is a **separate, optional track** from the MCP plugin. The plugin still owns the data (session store + git); the injector only reads that data and paints an overlay.

```
sessions.json + live git  ──►  inject.mjs (daemon)  ──CDP──►  ChatGPT renderer  ──►  overlay panel
```

## Run

### Set-and-forget (recommended)

```bash
./scripts/install-autostart.sh          # one time; --uninstall to remove
```

Installs two per-user LaunchAgents and relaunches the app once:

1. **app-launch** — at login, ChatGPT starts WITH the CDP flag. Day-to-day
   Dock clicks only bring the already-running (flagged) instance to front, so
   the user never runs a script again.
2. **injector** — the daemon runs persistently (`KeepAlive`, auto-restarts on
   crash) with `--auto-relaunch`: if the app ever runs flagless (auto-update
   relaunched it, or a manual launch after quitting), the watchdog re-flags it
   — only after the port has been unreachable ≥60s with the app running, at
   most once per 5 minutes, and never launches the app for a user who quit it.

This is the same approach Codex Dream Skin ships (loopback CDP, unmodified
app, a resident process owning the flagged launch) — minus their menu-bar GUI.

### Manual (one session)

```bash
# 1. Relaunch the app with a debug port (fully quits any running instance first)
./scripts/launch-codex.sh 9223

# 2. Start the injector DAEMON — this must keep running for the card to follow
#    conversation switches (it re-reads the active thread every 3s).
pnpm overlay                              # = node src/injector/inject.mjs --port 9223

#    run it detached so it survives the terminal:
nohup node src/injector/inject.mjs --port 9223 > /tmp/cbt-inject.log 2>&1 & disown

#    one-shot paint (no following), health check, or per-page diagnosis:
node src/injector/inject.mjs --port 9223 --once
pnpm overlay:health                       # last health status; exit 1 if broken
pnpm overlay:diagnose                     # per-page: active thread, overlay, visibility
```

> **The daemon is required for following.** A `--once` run paints the card and exits; the card then freezes. If switching conversations doesn't update the card, the daemon isn't running — check `pgrep -f "inject.mjs --port"`.

### Event-driven vs polling

The daemon is **event-driven by default** — no fixed-interval DOM polling:

- **Conversation switch** → a `MutationObserver` injected into the page (re-armed on every navigation via `Page.addScriptToEvaluateOnNewDocument`) watches `aria-current` and pushes the new thread id to the daemon through a CDP `Runtime.addBinding` (`window.cbtNotify`). The card follows the instant you switch.
- **Plugin store change** (`sessions.json`) → `fs.watch` → immediate repaint.
- **Branch switch** → `fs.watch` on the active worktree's `.git/HEAD` (resolves linked-worktree gitdirs) → immediate repaint.
- **Codex thread state** (`state_5.sqlite` WAL) → `fs.watch` on its directory.
- **Backstop:** a 30s tick re-attaches newly opened windows and self-heals any missed event. This is the only periodic timer, and it's rare.

Renders are debounced (150ms) to coalesce bursts. If event arming fails for any reason, the backstop still refreshes — the overlay degrades to ~30s latency rather than freezing.

Force the old fixed-interval behavior with `--poll` (3s):

```bash
node src/injector/inject.mjs --port 9223 --poll
```

`--diagnose` reports `observerInstalled` / `bindingInstalled` per page so you can confirm the push path is armed.

The overlay appears bottom-right and is draggable. It mirrors the plugin's widget card: title, Workspace, Git Branch (amber dot when dirty), Latest Modified.

**It follows the conversation you're viewing.** Each tick the daemon reads the active conversation from the Codex sidebar (the item with `aria-current="page"`, whose `data-app-action-sidebar-thread-id="local:<thread_id>"` gives the thread id), matches it against the store by `hostSessionId`, and shows that conversation's card. Switch conversations in the sidebar and the card follows within one 3s tick. A conversation the plugin hasn't recorded (never ran `init_session`) shows a muted **Not tracked** state rather than another conversation's stale data. Multi-window works: each Codex window shows its own active conversation.

**Works for every conversation, not just plugin-tracked ones.** The primary data source is Codex's own per-thread state in `~/.codex/state_5.sqlite` (table `threads`: `cwd` + `name`/`first_user_message`), read read-only. So an old conversation that never ran `init_session` still shows its real workspace, branch, and title — no more "run init_session to bind". The plugin store (`~/.codex-app-hud/sessions.json`, override with `CODEX_APP_HUD_DATA`) is now an *enhancement layer*: when a record exists for the thread, its plugin-managed title and timestamp take precedence. Branch/dirty is always a live `git` read on the resolved `cwd`. Override the state db path with `CODEX_STATE_DB`.

Data-source precedence per field: **worktree** = plugin record's bound worktree, else Codex `cwd`; **title** = plugin title, else Codex thread name/first message; **branch/dirty** = live git on the resolved worktree. Only a thread with neither a plugin record nor a Codex row shows the muted **Not tracked** state.

### Live worktree tracking (rollout tail)

A conversation's recorded cwd never follows the agent when it moves into a different worktree — but the thread's rollout jsonl records every `CommandExecution` **with the exec's real cwd**. The daemon tails the active thread's rollout (cold start reads only the last 256KB even on a 200MB+ file; afterwards only appended bytes; lines are JSON-parsed only when they mention `CommandExecution`) and tracks the latest git-valid exec location. `session_meta`/`turn_context` cwd fields are deliberately ignored — those carry the recorded sandbox, not executions.

WHERE precedence: **explicit plugin binding > live exec location > recorded thread cwd**, and the worktree tooltip states how it was resolved (`— live (agent's latest exec location)` / `— bound`). When the agent creates a worktree mid-conversation and starts working there, the card follows within seconds, automatically.

### Multi-worktree conversations (`bind-worktrees.mjs`)

Live tracking above usually resolves multi-worktree conversations automatically; the binder remains as a **manual override** that pins a thread to a specific worktree (bindings take top precedence). It infers each conversation's main output worktree from its rollout log and writes a plugin-store binding:

```bash
pnpm overlay:bind            # dry-run: list HIGH/LOW proposals, write nothing
pnpm overlay:bind --apply    # auto-bind only HIGH-confidence conversations
node src/injector/bind-worktrees.mjs --bind <threadIdPrefix> <worktreeName>   # bind a reviewed LOW one
```

Confidence (`classifyBindingConfidence`, unit-tested): **HIGH** = the top-referenced worktree also has ≥500 references, dominates the runner-up ≥10×, and was the last one touched → auto-bind. Everything else is **LOW** — listed with its proposed `codex/<slug>` branch so a wrong guess (e.g. an investigation conversation that merely browsed another feature's worktree) is obvious; bind those manually after review. Bindings key on the stable server thread id and are read live, so they apply on the daemon's next tick without a restart.

### Sticky notes (per-conversation todos)

The card grows a **便签** section: small sticky-note cards that belong to the active conversation only. `+` adds a note (Enter commits, Esc cancels), click the text to edit, the circle toggles done (strikethrough), hover reveals `×` to delete. The header shows an `open/total` counter.

- **Storage:** `~/.codex-app-hud/notes.json`, keyed by the STABLE server thread id — notes survive app restarts and follow the conversation, not the window. A brand-new unsaved conversation (session-local `client-new-thread` id) hides the section until Codex persists the thread (resolved via the sidebar title), so notes can't orphan under a throwaway uuid.
- **Write path:** the overlay sends `{op, key, …}` JSON through a second CDP binding (`window.cbtNote`); the daemon validates it strictly (`validateNoteOp`, unit-tested — page input is untrusted), applies it to `NotesStore` (`src/shared/notes.mjs`), and repaints. Other windows sync via an `fs.watch` on `notes.json`.
- **Re-render safety:** the payload never rebuilds the list while a note editor has focus, so a git/store event can't clobber in-progress typing.
- The daemon must be running for edits (the binding is its channel); without it existing notes still display read-only.

## How it works

- `launch-codex.sh` starts `/Applications/ChatGPT.app` (bundle id `com.openai.codex`, an Electron app, Chromium 151) with `--remote-debugging-port`. **It force-quits every running instance first** — a surviving process makes the singleton hand off the launch and silently drop the flag, which is the one failure mode to watch for.
- `inject.mjs` speaks CDP with zero dependencies (Node's built-in `fetch` + `WebSocket`, needs Node ≥ 22): lists page targets, attaches, and `Runtime.evaluate`s the payload on each tick. New tabs are picked up automatically; closed tabs drop out.
- `overlay.js` is the injected payload. It creates its own `#cbt-overlay` element and never queries Codex's DOM for *rendering*, so UI reshuffles don't break the panel. It is idempotent (safe every tick), escapes all values via `textContent`, and carries a `STRUCT` version so a structure change forces a rebuild of a stale overlay.
- **One DOM dependency, actively monitored:** active-conversation detection reads `[data-app-action-sidebar-thread-id][aria-current="page"]` from the Codex sidebar (`ACTIVE_THREAD_EXPR`). This is the single fragile point. Rather than fail silently after a Codex update, each tick classifies health (`classifyHealth`):
  - `healthy` — selector works, an active conversation was found.
  - `idle` — selector works, nothing selected (benign).
  - `no-window` — not the main Codex window (avatar overlay etc.); excluded.
  - `broken` — a sidebar/nav clearly exists but the attribute returned nothing → **Codex likely renamed it.** The daemon logs this once (not every tick), writes `~/.codex-app-hud/injector-health.json` with `state`/`alerting`/`hints`, and the overlay shows a red dot + "Tracking unavailable". The `hints` field reports redundant probes (how many `[aria-current="page"]`, project-id, generic `data-thread-id` nodes exist) to jump-start finding the new attribute.

  Check health without a daemon:

  ```bash
  node src/injector/inject.mjs --health   # prints status JSON; exit 1 if broken, 2 if never run
  ```

  A `broken` state degrades gracefully — following stops, cards read "Tracking unavailable", the panel never crashes — and tells you exactly what to fix.

- **Second soft dependency — Codex state db.** `~/.codex/state_5.sqlite` (table `threads`, columns `cwd`/`name`) is Codex-internal and could change across versions. It is read read-only via `sqlite3 -readonly … immutable=1` and every failure path returns null → the overlay falls back to the plugin store (or "Not tracked"). If a Codex update moves this schema, untracked conversations stop resolving a workspace but nothing crashes; re-inspect the db (`sqlite3 ~/.codex/state_5.sqlite .schema threads`) to find the new columns. `parseThreadRow` is unit-tested so the parse itself can't silently regress.

## Caveats

- **Debug port = full local control of the app.** Anyone on the machine who can reach `127.0.0.1:9223` can drive the renderer. The port is loopback-only; close the app (or relaunch without the flag) when you don't need the overlay.
- **Unofficial / ToS grey area.** Nothing in the install bundle is modified and the app signature is intact, but this drives a production app through its debug channel. OpenAI does not endorse it.
- **The flag exists only on a flagged process start.** With `install-autostart.sh` this is handled automatically (login launch + watchdog); without it the app must be started via `launch-codex.sh`, and a normal launch has no debug port.
- **v2 (per-tab decoration)** — writing the branch name onto each sidebar tab — *would* need Codex DOM selectors and would be fragile across updates. Not built yet; the current overlay is the robust baseline.
