# Codex PIP Session Metadata MVP Design

**Status:** MVP implemented; step-zero validated at L1 inline  
**Date:** 2026-08-28  
**Scope:** Minimal local plugin that renders per-conversation metadata in an MCP Apps Picture-in-Picture (PIP) widget, targeting the Codex feature of the native ChatGPT macOS app (with a documented fallback ladder if widget rendering is gated there).

## Goal

Build the smallest useful plugin that displays the current conversation's own metadata in a PIP component:

- plugin-managed conversation title;
- bound Git worktree path;
- current branch name.

Each conversation must maintain an independent data record and an independent PIP view. The design must leave room for future per-conversation modules such as progress, tests, diff summaries, logs, and review checklists.

## Non-goals

- Modifying ChatGPT's native sidebar, project tabs, layout, or DOM.
- Reading ChatGPT's internal conversation ID or title through undocumented APIs.
- Implementing real-time push notifications in the MVP.
- Automatically guessing a worktree when the plugin has not been given one.
- Building a native macOS companion application (kept out of the MVP, but designated as the plan-B presentation if MCP Apps rendering stays gated in Codex — see "Presentation fallback ladder").

## Host environment

The target host is the **Codex feature inside the native ChatGPT macOS app**, not chatgpt.com in a browser. This has three hard consequences:

1. **The sidebar conversation tabs are native UI.** There is no plugin extension point for them, and because the host is a native app there is no browser-extension/userscript escape hatch either. Modifying the tabs is permanently out of scope, not just an MVP non-goal. Codex 0.147 ships native "persistent conversation sections" for organizing the sidebar; that is a user feature with no plugin API, and this plugin complements rather than replaces it.
2. **MCP Apps rendering in Codex Desktop is flag-gated but works.** It sits behind the `features.apps` / `features.enable_mcp_apps` config flags (disabled by default). The step-zero spike (below) verified that with both flags enabled the widget renders **inline**; PIP promotion is not granted by the Codex surface today, so the MVP ships at L1 of the fallback ladder.
3. **Distribution follows Codex Agent Plugins:** a `.codex-plugin/plugin.json` manifest with a bundled `.mcp.json` server, installable from local/personal/workspace plugin catalogs. Installed plugins run from a cache copy under `~/.codex/plugins/cache/`, so `.mcp.json` uses an absolute path to the server entry.

### Step-zero spike findings (2026-08-28, ChatGPT app 26.820 / codex 0.150.0-alpha.8)

- **Identity: solved, better than designed.** Codex sends `_meta.thread_id` / `_meta.threadId` on every tool call — a real conversation thread id. `openai/session` is not sent. The resolution chain probes `thread_id` first. In the delegated test, `_meta["x-codex-turn-metadata"]` contained `session_id`, `thread_id`, `turn_id`, and `thread_source`, but no separate `source_thread_id`.
- **Rendering: L1 inline — final.** With `features.apps` and `features.enable_mcp_apps` enabled, Codex fetched the resource and logged `mcp_app_sandbox.widget_running ... displayMode=inline`. The user-gesture experiment concluded the same day: `requestDisplayMode({mode:"pip"})` resolves without a granted mode (an accept-and-ignore stub) from both mount and click contexts, the sandbox event vocabulary contains no display-mode-change event at all, and every `widget_running` is inline. Codex's MCP Apps surface currently implements inline only; PIP is not a timing or gesture issue. The widget's PIP button stays — it becomes functional the day the host implements the request. (The app log line "Remote hosted PiP availability" refers to the in-app browser's video PiP, unrelated to MCP Apps.)
- **Widget caching: the host caches resources by URI** (`skybridgeCacheState=warm`) and never hot-reloads a mounted iframe, so serving fresh file content behind a stable URI is not enough. The server versions the widget URI with a content hash computed at startup (`ui://widget/session-view-<hash8>.html`); a widget edit reaches the app via server-process restart + a new tool call. The unversioned URI stays registered for old transcript references.

## Product and platform constraints

1. MCP Apps components render inside a host-controlled iframe. The component can request inline, PIP, or fullscreen presentation, but cannot choose an arbitrary position in the ChatGPT window.
2. Codex tool call requests carry `_meta.thread_id` and `_meta.threadId`, which are the primary session identity fields for this host. The response-side widget metadata observed in the app contains `openai/outputTemplate`, `openai/widgetAccessible`, and `mcp_app_resource_uri`. ChatGPT's documented `openai/session` remains a compatibility fallback for other hosts.
3. `window.openai.widgetState` is scoped to **one rendered UI instance**, not to the conversation. A second tool call in the same conversation mounts a fresh instance with empty state, so widget state must never be the authority for session identity. It is used only as a cache for UI preferences (e.g. expanded/collapsed).
4. Tool results are visible to the model in conversation context. A `conversationKey` returned in structured tool output can therefore be re-supplied by the model on later calls; this is the fallback identity channel when `openai/session` is missing or turns out to be unstable.
5. The exact ChatGPT-generated conversation title is not available through the public plugin API. MVP title data is supplied during initialization or edited by the user.
6. The PIP component cannot directly read the local filesystem. A local MCP server or local helper must read Git metadata for a supplied worktree path.

## Recommended architecture

```text
ChatGPT Codex conversation
        |
        | renders MCP Apps resource
        v
PIP widget (one dynamic template)
        |
        | get_session_view  (identity resolved server-side from _meta.thread_id)
        v
Local MCP server
        |
        | cached snapshots, refreshed every 3–5 seconds by the widget
        v
Git metadata reader for the bound worktree
```

The system has three clear responsibilities:

- **PIP widget:** owns the presentation only. It reads the resolved `conversationKey` from `window.openai.toolOutput`, requests PIP mode, polls the session view, and caches UI preferences in widget state. It never generates identity.
- **MCP server:** owns session identity and session records. It resolves `conversationKey` from `_meta.thread_id` (falling back to an explicit argument), validates tool arguments, resolves the current worktree binding, and returns a stable response schema.
- **Git status reader:** reads the configured worktree and branch. It may use a lightweight in-memory cache; the MVP does not need an event-push channel.

## Session identity and binding model

`conversationKey` is the primary key for all plugin-owned conversation data. It must not be replaced by worktree ID, branch name, path, title, or the MCP transport session ID.

The server resolves `conversationKey` on every tool call, in this order:

1. **Host thread id from `_meta`** — probed in order: `thread_id`, `threadId` (Codex, verified), `openai/session` (ChatGPT, documented), `openai/conversationId`, `mcp/session`. When present, the key is a stable hash of it (`session_<16-hex>`). All tool calls from the same conversation — including the widget's own `callTool` polling — carry the same value, so records never fork.
2. **Explicit `conversationKey` argument** — the model re-supplies a key it saw in earlier tool output within the conversation. Used when the host thread id is absent, and for explicit rebinding.
3. **Server-minted key** — when neither source is available on `init_session`, the server mints `session_<uuid>`, returns it in structured tool output, and marks it `keySource: "minted"`.

When a later call carries both a host session id and an explicit key that point to different records, the server merges them: the host-session-derived record wins as canonical, the other key is kept in `aliases`, and subsequent lookups by either key resolve to the same record.

```json
{
  "conversationKey": "session_abc123",
  "hostSessionId": "openai-session-value-or-null",
  "aliases": [],
  "title": "Implement PIP session metadata",
  "currentWorktree": {
    "path": "/Users/mico/projects/codex-better-tabs",
    "label": "codex-better-tabs"
  },
  "modules": [
    { "type": "session", "enabled": true },
    { "type": "worktree", "enabled": true },
    { "type": "branch", "enabled": true }
  ],
  "uiState": {
    "expanded": true
  },
  "schemaVersion": 1,
  "updatedAt": "2026-08-28T10:00:00+08:00"
}
```

The worktree binding is mutable. A future `switch_worktree` operation can replace `currentWorktree` without changing `conversationKey`. Branch is read as live state from the current worktree.

If two conversations share one worktree, their Git values may be the same, while their titles, module configuration, and future progress data remain independent.

## Lifecycle

### First render in a conversation

1. The model calls `init_session` with the title and worktree path. No client-generated key is involved.
2. The server resolves `conversationKey` from the host thread id in `_meta` (or mints one) and returns it in structured tool output, together with `keySource`.
3. The widget mounts, reads the resolved `conversationKey` from `window.openai.toolOutput`, and caches UI preferences (not identity) with `window.openai.setWidgetState()`.
4. The widget requests PIP presentation through `window.openai.requestDisplayMode()`.
5. The widget starts polling `get_session_view` and renders the result. Its `callTool` requests carry the same host thread id in `_meta`, so the server resolves the same record without the widget passing a key; the key from `toolOutput` is passed along only as the fallback argument.

### Re-render or remount

1. Re-read `conversationKey` from `window.openai.toolOutput` — tool output persists with the message, so it survives remounts even when widget state is gone.
2. Ask the MCP server for the session view again.
3. Rebuild the PIP contents from the returned snapshot.

The component must not assume that the same iframe instance survives a conversation switch. It must also clean up timers when unmounted.

### Second tool call in the same conversation

A new tool call mounts a fresh widget instance with empty widget state. Because both calls carry the same host thread id in `_meta`, the server resolves them to the same record — the new instance renders the existing title and worktree binding instead of forking a new session. This is the scenario the previous widgetState-based design could not handle.

### Conversation switch

Each conversation's tool calls carry their own `thread_id` value, so server-side isolation is automatic. The MVP still relies on the host to mount the widget associated with the selected conversation. If the host keeps one widget instance alive across conversation switches without updating its state, the UI must expose a manual `Refresh` or `Rebind` action.

## MCP tool contract

Identity is resolved server-side on every call: the host thread id from `_meta` first, then the optional `conversationKey` argument, then (for `init_session` only) a freshly minted key. The tool descriptions must instruct the model to pass back the `conversationKey` it saw in earlier tool output whenever it calls these tools again in the same conversation.

### `init_session`

Creates or updates the plugin-owned session record.

**Input:**

```json
{
  "title": "Implement PIP session metadata",
  "worktreePath": "/Users/mico/projects/codex-better-tabs",
  "conversationKey": "optional — only to reattach to a known record"
}
```

**Output (structured content, so the widget and the model both see it):**

```json
{
  "conversationKey": "session_abc123",
  "keySource": "host-session | explicit | minted",
  "title": "Implement PIP session metadata",
  "worktreePath": "/Users/mico/projects/codex-better-tabs"
}
```

The server must validate that `worktreePath` is an existing Git worktree before claiming a branch value is available.

### `get_session_view`

Returns the current renderable snapshot for one conversation.

**Input:**

```json
{
  "conversationKey": "optional fallback — ignored when the host thread id is present in _meta"
}
```

**Output:**

```json
{
  "conversationKey": "session_abc123",
  "title": "Implement PIP session metadata",
  "worktree": {
    "path": "/Users/mico/projects/codex-better-tabs",
    "branch": "feat/pip-session-metadata",
    "isDirty": false
  },
  "updatedAt": "2026-08-28T10:02:00+08:00",
  "version": 2
}
```

`version` changes whenever the returned snapshot changes. The widget should skip DOM updates when the version is unchanged.

## Polling and performance

The MVP uses a simple read path:

```text
PIP widget --every 3–5 seconds--> get_session_view
                                  |
                                  v
                         cached Git snapshot
```

The widget must call the MCP tool directly rather than sending a follow-up model message. The server should avoid running a full Git scan for every request by caching the last snapshot and using a lightweight refresh strategy.

Recommended behavior:

- 3–5 second interval while PIP is active;
- immediate read on mount and manual refresh;
- stop the interval on unmount;
- compare `version` before rendering;
- return a clear unavailable state if the path is missing, no longer a Git worktree, or inaccessible.

An event-push channel can be added later without changing the PIP data contract.

## Presentation fallback ladder

Widget rendering in Codex is flag-gated and display-mode support varies, so the MVP must degrade gracefully. Every level reuses the same MCP server, identity model, and data contract; only the presentation changes. **Final position: L1** (verified 2026-08-28 — inline renders; `requestDisplayMode` is a no-op stub in Codex from both mount and click contexts, so L0 waits on a host release).

| Level | Condition | Presentation |
|-------|-----------|--------------|
| **L0** | PIP renders in Codex | The PIP widget as designed. |
| **L1** | Inline widget renders, PIP request rejected | The same template as an inline card; the `requestDisplayMode("pip")` failure is caught and ignored. |
| **L2** | No widget rendering at all | `get_session_view` returns human-readable `content` text; title / worktree / branch appear as formatted text in the transcript whenever the model calls the tool. No polling, no persistent view. |
| **L3** | A persistent always-on view is required and L0 is unavailable | A native macOS menu-bar or floating companion window reading the same local MCP server. Post-MVP; listed as a non-goal today. |

To keep L2 free, `get_session_view` must always return **both** `structuredContent` (consumed by the widget) and human-readable `content` text (consumed by the model/transcript).

## PIP UI structure

The first template should be a compact, dynamic shell:

```text
┌─────────────────────────────────┐
│ Conversation title        ⋯     │
├─────────────────────────────────┤
│ Worktree                        │
│ /Users/mico/projects/...        │
├─────────────────────────────────┤
│ Branch                          │
│ feat/pip-session-metadata       │
├─────────────────────────────────┤
│ Updated  •  10:02               │
│ [Refresh] [Expand] [Close]      │
└─────────────────────────────────┘
```

The shell should render modules from a registry rather than hard-code the entire view. The MVP only implements `session`, `worktree`, and `branch` modules. Detailed future content should open in fullscreen or a host-controlled modal instead of making the PIP widget grow without limit.

## Error handling

- **Identity unresolved** (no host thread id in `_meta` and no explicit key): `init_session` mints a key and reports `keySource: "minted"`; `get_session_view` returns an initialization state. The widget surfaces a hint that identity is degraded and continuity depends on the model echoing the key back.
- **Duplicate records for one conversation** (e.g. a minted key later meets a host session id): merge into the host-session record, keep the old key as an alias, never lose the title or worktree binding.
- **Unknown session:** show an initialization state and offer `Initialize`.
- **Missing worktree path:** show `Worktree unavailable`, preserve the session record, and allow rebinding later.
- **Branch unavailable:** show `Detached HEAD` or `Unknown branch`, not an empty label.
- **Permission failure:** show a concise error without exposing full filesystem contents.
- **MCP call failure:** retain the last successful snapshot and show its timestamp as stale.

## Security and privacy

- The local server should bind only to `127.0.0.1`.
- Worktree access must be limited to explicitly configured paths.
- Do not place account credentials or sensitive filesystem data in `conversationKey`.
- Treat title and path as untrusted display data and escape them in the widget.
- The widget should expose only the metadata needed for the current session.

## Proposed implementation layout

```text
.codex-plugin/plugin.json       # plugin manifest
.mcp.json                       # local MCP server registration
server/                         # MCP tools and session store
widget/                         # MCP Apps PIP resource and UI
tests/                          # unit tests for session and Git snapshot logic
README.md                       # local development and validation instructions
```

The implementation should use the plugin scaffold generator and then add only the files needed for this MVP. The exact runtime and dependency versions should be selected after checking the bundled workspace dependencies.

## Verification criteria

### Observed step-zero result

The real ChatGPT macOS app test passed with the following observations:

- The restarted app-server reported both `apps` and `enable_mcp_apps` as enabled.
- The widget resource was fetched and executed. The app log recorded `mcp_app_sandbox.widget_running ... displayMode=inline`; no PIP promotion was observed, so the MVP ships at **L1 inline**.
- Response `_meta` keys were `openai/outputTemplate`, `openai/widgetAccessible`, and `mcp_app_resource_uri`.
- Request `_meta` keys were `progressToken`, `thread_id`, and `threadId`; delegated calls additionally included `callId`, `x-codex-turn-metadata`, and `plugin_id`.
- `x-codex-turn-metadata` exposed `session_id`, `thread_id`, `turn_id`, and `thread_source`, but not a separate source-thread id in the tested delegated task.
- In the same test conversation, passing the old minted key to `get_session_view` returned `keySource: "host-session"`; the canonical thread-id record retained the title/worktree/branch and stored the minted key in `aliases`.
- The server process restarted multiple times while the ChatGPT app PID remained unchanged, proving server-code changes do not inherently require an app restart. The app/plugin manifest cache still requires a plugin refresh/reinstall and usually an app-server/app restart.

**Step zero — rendering spike (gates everything else):** with `features.apps` / `features.enable_mcp_apps` enabled in the Codex config, confirm whether a minimal MCP Apps resource renders inside a Codex conversation in the ChatGPT macOS app, and record which display modes (inline / PIP / fullscreen) actually work. The outcome selects the fallback-ladder level the MVP ships at. In the same spike, log the full `_meta` of tool calls to learn what identity field Codex actually sends.

The MVP is ready for manual validation when all of the following are true:

1. The plugin manifest validates successfully.
2. A new conversation resolves a unique `conversationKey` from the host thread id in `_meta` (logged with `keySource`); when host meta is absent, a minted key is returned in tool output.
3. A second tool call in the same conversation resolves to the **same** record — same title, same worktree binding, no fork.
4. The widget's own `callTool` polling requests are confirmed (via server logs) to carry the same host session meta as the model-initiated calls (L0/L1 only).
5. The PIP component requests PIP mode and renders the configured title.
6. The configured worktree path is displayed.
7. The current branch is displayed from Git.
8. Two conversations show different titles and retain independent records.
9. Switching away from and back to a conversation restores its own PIP data when the host remounts the widget.
10. Changing the branch in the bound worktree is reflected after the next refresh interval.
11. An unavailable worktree produces an explicit stale/error state rather than crashing the widget.
12. Unit tests cover identity resolution order (host meta > explicit key > minted), alias merging, session isolation, and branch lookup failure.

Criteria 4–7 and 9–11 assume L0/L1. If the spike lands the MVP at L2, they reduce to: `get_session_view`'s text content correctly reports title, worktree, branch, and error states in the transcript.

## Future extensions

- Add a `progress` session module backed by a per-conversation status record.
- Add explicit `switch_worktree(conversationKey, worktreePath)`.
- Add Git watcher-backed cache invalidation.
- Add optional WebSocket/SSE push if the ChatGPT-hosted iframe permits a secure local connection.
- Measure `thread_id` stability across app restarts and re-opened conversations; if it rotates, promote the model-echoed `conversationKey` to the primary channel (the alias map already persists across restarts).
- Adopt `ui/update-model-context` to push the resolved key into model-visible context explicitly, instead of relying on the model reading tool output.
- Build the L3 native macOS menu-bar/floating companion on top of the same local MCP server if a persistent always-on view outside the conversation proves necessary while PIP stays unavailable.
- Track Codex releases for PIP display-mode support (L1 → L0 promotion) and for any future sidebar/sections plugin API.
