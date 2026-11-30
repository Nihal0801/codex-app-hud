// CDP injector daemon: reads the plugin's session store + live git state and
// renders an overlay panel inside the ChatGPT (Codex) app via Chrome DevTools
// Protocol. Requires the app to be launched with scripts/launch-codex.sh.
//
//   node injector/inject.mjs [--port 9223] [--once]
//
// No dependencies: uses Node's built-in fetch and WebSocket (Node >= 22).

import { execFile, execFileSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, watch, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { clearGitCache, readGitSnapshot } from "../shared/git.mjs";
import { MAX_NOTE_TEXT, NotesStore } from "../shared/notes.mjs";
import { RolloutTailer } from "./rollout-tail.mjs";
import { readPluginInventory, SessionActivity } from "./session-activity.mjs";
import { allowedTarget, displayState, inspectListener, macMetrics, needsDebuggerRestart, recentUsage, repositoryDetails } from "./center-data.mjs";
import { redactLog } from "./hud-log.mjs";

const args = process.argv.slice(2);
// --port <n>    fixed CDP port (default 9223)
// --port auto   passenger mode: detect the port from the RUNNING flagged
//               ChatGPT process, whoever launched it (us, or another CDP tool
//               like a skin injector) — removes port-coordination conflicts.
const PORT_RAW = args.includes("--port") ? args[args.indexOf("--port") + 1] : "9223";
const PORT_AUTO = PORT_RAW === "auto";
const DEFAULT_PORT = 9223;
let PORT = PORT_AUTO ? null : Number(PORT_RAW);
const ONCE = args.includes("--once");
const POLL = args.includes("--poll"); // force the old fixed-interval polling mode
const AUTO_RELAUNCH = args.includes("--auto-relaunch"); // watchdog: re-flag a flagless app instance
const TICK_MS = 3000; // poll interval when --poll
const BACKSTOP_MS = 30000; // event mode: rare safety refresh to self-heal missed events
const RECONNECT_MS = 2000; // only while the automatic watchdog is disconnected
const WATCH_DEBOUNCE_MS = 150;

const here = dirname(fileURLToPath(import.meta.url));
const overlaySource = ["center-ui.js", "overlay.js"].map(file => readFileSync(join(here, file), "utf8")).join("\n");
import { dataDir, healthPath, migrateLegacyData, notesPath, storePath } from "../shared/paths.mjs";

migrateLegacyData(); // must run before anything creates the new data dir
const notesStore = new NotesStore(notesPath);

// --- health monitor ----------------------------------------------------------
// Aggregates per-page probes into one status, logs only on transitions (not
// every 3s), and mirrors the current status + a machine-readable alert to
// injector-health.json so an external check (or the user) can notice breakage
// without watching stdout.
const CONSEC_BEFORE_ALERT = 3; // ~9s of sustained "broken" before we cry wolf

const health = {
  state: "starting", // starting | healthy | idle | broken
  brokenStreak: 0,
  lastLogged: null,
  since: Date.now(),
};

function updateHealth(pageStates) {
  // Aggregate: broken wins (a real regression), else healthy, else idle.
  const relevant = pageStates.filter((s) => s.state !== "no-window");
  let agg;
  let hints;
  if (relevant.some((s) => s.state === "broken")) {
    agg = "broken";
    hints = relevant.find((s) => s.state === "broken")?.hints;
  } else if (relevant.some((s) => s.state === "healthy")) {
    agg = "healthy";
  } else if (relevant.length) {
    agg = "idle";
  } else {
    agg = "no-window";
  }

  health.brokenStreak = agg === "broken" ? health.brokenStreak + 1 : 0;
  const alerting = agg === "broken" && health.brokenStreak >= CONSEC_BEFORE_ALERT;

  if (agg !== health.state) {
    health.state = agg;
    health.since = Date.now();
    if (agg === "broken") {
      console.error(
        `[health] DOM probe found no sidebar thread ids — Codex may have changed its markup. ` +
          `Following is degraded (cards show "Not tracked"). Hints: ${JSON.stringify(hints)}`,
      );
    } else if (health.lastLogged === "broken") {
      console.error(`[health] recovered → ${agg}`);
    }
    health.lastLogged = agg;
  }

  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(
      healthPath,
      JSON.stringify(
        {
          state: health.state,
          alerting,
          brokenStreak: health.brokenStreak,
          since: new Date(health.since).toISOString(),
          updatedAt: new Date().toISOString(),
          selector: '[data-app-action-sidebar-thread-id][aria-current="page"]',
          hud: relevant.find(page => page.hud?.attached)?.hud ?? null,
          debugger: debugCheck.state,
          hints: agg === "broken" ? hints : undefined,
        },
        null,
        2,
      ),
    );
  } catch { /* health file is best-effort */ }

  return { state: agg, alerting };
}

function readRecords() {
  try {
    const data = JSON.parse(readFileSync(storePath, "utf8"));
    return data.records ?? [];
  } catch {
    return [];
  }
}

function findRecordByThread(threadId) {
  if (!threadId) return null;
  return readRecords().find((r) => r.hostSessionId === threadId) ?? null;
}

// Compact worktree label, matching how a Git GUI (Fork) shows Codex worktrees.
// Codex creates per-conversation worktrees at ~/.codex/worktrees/<id>/<repo>,
// so those show "<repo> (<id>)" to disambiguate; a plain project dir shows its
// leaf name. Full path stays in the overlay tooltip.
export function workspaceLabel(cwd) {
  if (!cwd) return null;
  const parts = cwd.replace(/\/+$/, "").split("/");
  const i = parts.indexOf("worktrees");
  if (i > 0 && parts[i - 1] === ".codex" && parts[i + 1] && parts[i + 2]) {
    return `${parts[i + 2]} (${parts[i + 1]})`; // "<repo> (<worktreeId>)"
  }
  return parts[parts.length - 1] || cwd;
}

// Codex's own per-thread state (cwd + title) lives in ~/.codex/state_5.sqlite.
// Reading it lets the overlay show workspace/branch for ANY conversation —
// including old ones that never ran init_session — instead of "Not tracked".
// Best-effort: if the db or sqlite3 is unavailable we simply return null and
// fall back to the plugin store.
const CODEX_STATE_DB = process.env.CODEX_STATE_DB ?? join(homedir(), ".codex", "state_5.sqlite");
export const CODEX_ROW_SEP = "|||CBT|||"; // printable delimiter; won't occur in a path or a title
const MAX_TITLE = 80;

// Parse the `cwd <SEP> title` row from the sqlite query into {cwd, title}.
// Exported and pure so the separator/pollution handling stays unit-tested —
// an earlier non-printing separator silently glued the title onto the path.
export function parseThreadRow(out) {
  if (!out) return null;
  const parts = out.split(CODEX_ROW_SEP); // cwd SEP title [SEP updatedAtMs]
  const cwd = (parts[0] || "").trim();
  let title = (parts[1] || "").split("\n")[0].trim();
  if (title.length > MAX_TITLE) title = title.slice(0, MAX_TITLE - 1).trimEnd() + "…";
  const ms = parts.length >= 3 ? Number(parts[2]) : NaN;
  // empty/absent timestamps come through as "" → Number("")===0; treat as null
  return { cwd: cwd || null, title: title || null, updatedMs: Number.isFinite(ms) && ms > 0 ? ms : null };
}

// Read-only, WAL-aware open. NOT immutable=1: Codex writes this db live
// (multi-MB WAL), and immutable=1 ignores the WAL, so freshly-created threads
// (still in the WAL) read as missing. mode=ro respects the WAL and locking.
function queryCodexRow(whereSql) {
  if (!existsSync(CODEX_STATE_DB)) return null;
  try {
    const uri = `file:${CODEX_STATE_DB}?mode=ro`;
    const sql = `SELECT cwd || '${CODEX_ROW_SEP}' || coalesce(nullif(name,''), first_user_message) || '${CODEX_ROW_SEP}' || coalesce(updated_at_ms,'')
                 FROM threads WHERE ${whereSql} ORDER BY updated_at_ms DESC LIMIT 1;`;
    const out = execFileSync("sqlite3", ["-readonly", uri, sql], { encoding: "utf8", timeout: 2000 }).trim();
    return parseThreadRow(out);
  } catch {
    return null;
  }
}

function codexThread(threadId) {
  if (!threadId) return null;
  return queryCodexRow(`id = '${threadId.replace(/'/g, "''")}'`);
}

// Resolve a conversation by its visible title. Needed because a conversation
// created in the current app session keeps a session-local client-new-thread id
// in the DOM that never maps to the server id on disk — but its title does.
// Uses the most-recently-updated exact-name match (best-effort; titles can
// collide or lag, so this is a fallback only).
function codexThreadByTitle(title) {
  if (!title) return null;
  const t = title.replace(/'/g, "''");
  return queryCodexRow(`name = '${t}'`);
}

// Resolve a conversation's STABLE server id by its visible title. Used to key
// sticky notes for a conversation whose DOM id is still a session-local
// client-new-thread uuid — notes written under that uuid would orphan on app
// restart, so they only attach once a stable id is resolvable.
function codexThreadIdByTitle(title) {
  if (!title || !existsSync(CODEX_STATE_DB)) return null;
  try {
    const uri = `file:${CODEX_STATE_DB}?mode=ro`;
    const sql = `SELECT id FROM threads WHERE name = '${title.replace(/'/g, "''")}' ORDER BY updated_at_ms DESC LIMIT 1;`;
    return execFileSync("sqlite3", ["-readonly", uri, sql], { encoding: "utf8", timeout: 2000 }).trim() || null;
  } catch {
    return null;
  }
}

// --- live worktree tracking (rollout tail) -------------------------------------
// A conversation's recorded cwd never follows the agent when it moves into a
// different worktree. The rollout jsonl DOES: every CommandExecution carries
// the exec's real cwd. Tail the active thread's rollout and remember the
// latest git-valid exec location; it beats the recorded cwd (explicit plugin
// bindings still beat both).
const ROLLOUT_RECHECK_MS = 60_000; // a resumed thread can get a NEW rollout file

function codexRolloutPath(threadId) {
  if (!threadId || !existsSync(CODEX_STATE_DB)) return null;
  try {
    const uri = `file:${CODEX_STATE_DB}?mode=ro`;
    const sql = `SELECT coalesce(rollout_path,'') FROM threads WHERE id = '${threadId.replace(/'/g, "''")}';`;
    return execFileSync("sqlite3", ["-readonly", uri, sql], { encoding: "utf8", timeout: 2000 }).trim() || null;
  } catch {
    return null;
  }
}

const rolloutTails = new Map(); // threadId -> {path, tailer, cwd, recheckAt}
let inventory;
let inventoryExpires = 0;

function pluginsForHud() {
  if (!inventory || Date.now() >= inventoryExpires) {
    inventory = readPluginInventory(dirname(CODEX_STATE_DB));
    inventoryExpires = Date.now() + 10000;
  }
  return inventory;
}

const childSessions = new Map();
const agentLists = new Map();
function agentRun(path) {
  if (!path) return {};
  let fd;
  try {
    const info = statSync(path);
    const previous = childSessions.get(path);
    if (previous?.mtime === info.mtimeMs && previous?.size === info.size) return previous.run;
    const length = Math.min(info.size, 256 * 1024);
    fd = openSync(path, "r");
    const buffer = Buffer.alloc(length);
    const count = readSync(fd, buffer, 0, length, info.size - length);
    const activity = new SessionActivity();
    activity.recordLines(buffer.subarray(0, count).toString("utf8").split("\n").slice(info.size > length ? 1 : 0, -1));
    const { working, lastDurationMs, usage, events, turnReport } = activity.snapshot();
    const run = { working, lastDurationMs, tokens: usage.conversation, turnReport,
      events: events.slice(-12).map(({ label, kind, status, command, output, durationMs, time }) =>
        ({ label, kind, status, command: command?.slice(0, 1500), output: output?.slice(0, 3500), durationMs, time })) };
    if (childSessions.size >= 60) childSessions.delete(childSessions.keys().next().value);
    childSessions.set(path, { mtime: info.mtimeMs, size: info.size, run });
    return run;
  } catch {
    return {};
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function agentsForHud(threadId, includeDetails) {
  if (!threadId || !/^[\w-]{1,80}$/.test(threadId)) return [];
  const cached = agentLists.get(threadId);
  let rows = cached?.rows;
  if (!cached || Date.now() >= cached.until) {
    try {
      const output = execFileSync("sqlite3", ["-readonly", "-json", `file:${CODEX_STATE_DB}?mode=ro`, `
        SELECT e.child_thread_id AS id, e.status, t.agent_nickname AS name, t.agent_role AS role,
               t.rollout_path AS path, t.model, t.reasoning_effort AS effort, t.created_at_ms AS created
        FROM thread_spawn_edges e LEFT JOIN threads t ON t.id = e.child_thread_id
        WHERE e.parent_thread_id = '${threadId}'
        ORDER BY t.updated_at_ms DESC LIMIT 20;`], { encoding: "utf8", timeout: 1000 });
      rows = output.trim() ? JSON.parse(output) : [];
    } catch { rows = []; }
    if (agentLists.size >= 24) agentLists.delete(agentLists.keys().next().value);
    agentLists.set(threadId, { rows, until: Date.now() + 5000 });
  }
  return rows.map(({ path, ...agent }) => {
    const { events, turnReport, tokens, ...state } = agentRun(path);
    return includeDetails ? { ...agent, ...state, events, turnReport, tokens } : { ...agent, ...state };
  });
}

function liveCwdFor(threadId) {
  return (threadId && rolloutTails.get(threadId)?.cwd) || null;
}

function tokensFor(threadId) {
  return (threadId && rolloutTails.get(threadId)?.tokens) || null;
}

// Account usage is GLOBAL, but the events carrying it are per-thread — an idle
// thread's last reading can be days stale. Keep only the freshest reading
// across every tailed thread (ISO timestamps compare lexicographically).
let accountUsage = null; // { ts, limits: [{pct, winMin, resetsAt}] }
function noteAccountUsage(rate) {
  if (!rate?.ts || !rate.limits?.length) return;
  if (!accountUsage || rate.ts > accountUsage.ts) accountUsage = rate;
}

function armRolloutTail(threadId) {
  if (!threadId) return;
  const now = Date.now();
  const cur = rolloutTails.get(threadId);
  if (cur && now < cur.recheckAt) return;
  const path = codexRolloutPath(threadId);
  if (cur && cur.path === path) { cur.recheckAt = now + ROLLOUT_RECHECK_MS; return; }
  cur?.tailer?.stop(); // rollout file moved (thread resumed into a new session file)
  const entry = { path, tailer: null, cwd: cur?.cwd ?? null, tokens: cur?.tokens ?? null, recheckAt: now + ROLLOUT_RECHECK_MS,
    activity: new SessionActivity(), historyLimited: false };
  if (!cur && rolloutTails.size >= 12) {
    const oldest = rolloutTails.keys().next().value;
    rolloutTails.get(oldest)?.tailer?.stop();
    rolloutTails.delete(oldest);
  }
  rolloutTails.set(threadId, entry);
  if (!path || !existsSync(path)) return; // no rollout yet — recheck later
  entry.tailer = new RolloutTailer(path, {
    isValidCwd: (p) => existsSync(join(p, ".git")), // repos and linked worktrees; skips /tmp one-offs
    onCwd: (p) => {
      entry.cwd = p;
      clearGitCache(); // the new location needs a fresh git read
      scheduleRender("rollout-cwd");
    },
    onTokens: (info) => {
      entry.tokens = info;
      noteAccountUsage(info.rate);
      scheduleRender("rollout-tokens");
    },
    onLines: (lines, options) => {
      entry.activity.recordLines(lines, options);
      entry.historyLimited ||= Boolean(options?.historyLimited);
      scheduleRender("rollout-activity");
    },
  });
  entry.tailer.start();
}

// --- sticky notes (per-conversation todos) ------------------------------------
// The overlay sends note operations back through a CDP binding (window.cbtNote)
// as a JSON string. Validate strictly before touching the store — the payload
// crosses the page boundary, so treat it as untrusted input.
export function validateNoteOp(raw) {
  let op;
  try { op = JSON.parse(raw); } catch { return null; }
  if (!op || typeof op !== "object") return null;
  const key = typeof op.key === "string" && /^[\w-]{1,80}$/.test(op.key) ? op.key : null;
  if (!key) return null;
  if (op.op === "add") {
    const text = typeof op.text === "string" ? op.text.trim().slice(0, MAX_NOTE_TEXT) : "";
    return text ? { op: "add", key, text } : null;
  }
  if (op.op === "update") {
    if (typeof op.id !== "string" || !op.id) return null;
    const patch = {};
    if (typeof op.text === "string" && op.text.trim()) patch.text = op.text.trim().slice(0, MAX_NOTE_TEXT);
    if (typeof op.done === "boolean") patch.done = op.done;
    return Object.keys(patch).length ? { op: "update", key, id: op.id, patch } : null;
  }
  if (op.op === "remove") {
    return typeof op.id === "string" && op.id ? { op: "remove", key, id: op.id } : null;
  }
  return null;
}

function applyNoteOp(op) {
  try {
    if (op.op === "add") notesStore.add(op.key, op.text);
    else if (op.op === "update") notesStore.update(op.key, op.id, op.patch);
    else if (op.op === "remove") notesStore.remove(op.key, op.id);
  } catch (err) {
    console.error(`[inject] note op failed: ${err.message}`);
  }
}

// Build the card view for the active conversation. Title precedence:
// sidebar DOM text (exactly what the user sees — renames live only there:
// Codex does NOT write them to threads.name in state_5.sqlite) > Codex db
// name/first message > plugin record. The plugin record's bound worktree
// still takes precedence for WHERE (multi-worktree conversations).
// Git is read from whichever cwd we resolved. Returns untracked only when we
// have neither Codex state nor a plugin record for the thread.
async function buildViewForThread(threadId, titleHint, domTitle) {
  const record = findRecordByThread(threadId);
  // id lookup first; fall back to title match when the id is a session-local
  // client id with no on-disk mapping (conversation created this app session).
  const codex = codexThread(threadId) || (titleHint ? codexThreadByTitle(titleHint) : null);

  // Sticky notes key on the STABLE server thread id only. titleHint is set iff
  // the DOM id is a session-local client-new-thread uuid — resolve the real id
  // by title; if that misses, the notes section stays hidden until Codex
  // persists the thread (notes under a throwaway uuid would orphan).
  const noteKey = titleHint ? codexThreadIdByTitle(titleHint) : threadId || null;
  const notes = noteKey ? notesStore.listFor(noteKey) : [];

  // WHERE precedence: explicit plugin binding > live exec location from the
  // rollout tail (follows the agent across worktrees) > recorded thread cwd.
  const boundCwd = record?.currentWorktree?.path || null;
  const liveCwd = liveCwdFor(noteKey);
  const cwd = boundCwd || liveCwd || codex?.cwd || null;
  const cwdSource = boundCwd ? "bound" : liveCwd ? "live" : codex?.cwd ? "codex" : null;
  // untracked is judged on STORED data only — every selected thread has a DOM
  // title, so domTitle must not mask a thread we truly know nothing about
  const storedTitle = codex?.title || record?.title || null;
  if (!cwd && !storedTitle) return { untracked: true, threadId, noteKey, notes };
  const title = domTitle || storedTitle; // what the user sees in the sidebar wins

  let branch = null;
  let dirty = false;
  let detached = false;
  let kind = null; // main | sandbox | worktree — is this the repo's main checkout or a created one?
  if (cwd) {
    const snap = await readGitSnapshot(cwd);
    branch = snap.state === "ok" ? snap.branch : "unavailable";
    dirty = Boolean(snap.isDirty);
    detached = Boolean(snap.detached);
    const repoRoot = (snap.repoPath || "").replace(/\/+$/, "");
    const here = cwd.replace(/\/+$/, "");
    if (repoRoot && here === repoRoot) kind = "main";
    else if (here.includes("/.codex/worktrees/")) kind = "sandbox";
    else if (snap.state === "ok") kind = "worktree";
  }
  // Raw epoch ms — the overlay formats it in the VIEWER's locale (24-hour), so
  // the date follows each region's conventions instead of the daemon's.
  const pluginMs = record?.updatedAt ? Date.parse(record.updatedAt) : NaN;
  const updatedMs = Number.isFinite(pluginMs) ? pluginMs : codex?.updatedMs || null;
  return {
    title: title || "Untitled session",
    worktree: cwd ? workspaceLabel(cwd) : null, // git worktree label "<repo> (<id>)"
    worktreePath: cwd,
    cwdSource, // bound / live / codex — how the worktree was resolved
    worktreeKind: kind, // main / sandbox / worktree
    branch,
    dirty,
    detached,
    updatedMs,
    tokens: tokensFor(noteKey), // context usage from the rollout tail (null until seen)
    accountUsage, // freshest account rate limits across ALL tailed threads
    noteKey,
    notes,
    source: record ? "plugin+codex" : "codex",
  };
}

export function parseAppThreadRoute(location) {
  const [hashPath, hashSearch] = (location.hash ?? "").replace(/^#/, "").split("?");
  const useHash = hashPath.startsWith("/local/");
  const path = useHash ? hashPath : location.pathname;
  const query = useHash ? hashSearch : location.search;
  const host = new URLSearchParams(query).get("hostId");
  if (host && host !== "local") return null;
  return path?.match(/^\/local\/([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\/?$/i)?.[1] ?? null;
}

const APP_RENDERER = `location.protocol === "app:" && location.hostname === "-" &&
  ["/index.html", "/detached-window.html"].includes(location.pathname)`;

// Saved local conversations can be open even when absent from the sidebar.
// Prefer the route ID and fall back to the selected sidebar row.
//
// The probe also returns independent health signals so the daemon can tell a
// broken selector (Codex renamed the attribute) apart from a benign "no
// conversation selected" — see classifyHealth().  DOM_PROBES lists redundant
// selectors: if the primary attribute disappears we can spot a likely
// replacement and report it instead of failing silently.
export const ACTIVE_THREAD_EXPR = `(() => {
  const primary = '[data-app-action-sidebar-thread-id]';
  const threadNodes = document.querySelectorAll(primary);
  const active = document.querySelector(primary + '[aria-current="page"]');
  const raw0 = active && active.getAttribute('data-app-action-sidebar-thread-id');
  const routeThread = (${parseAppThreadRoute.toString()})(location);
  // Sidebar ids carry stacked prefixes: "local:<threadId>" for a saved thread,
  // and "local:client-new-thread:<uuid>" for a brand-new unsaved conversation.
  // Strip "local:" first, then detect/strip "client-new-thread:".
  const afterLocal = raw0 ? raw0.replace(/^local:/, '') : null;
  const isNew = !routeThread && !!afterLocal && afterLocal.startsWith('client-new-thread:');
  const threadId = routeThread || (afterLocal ? afterLocal.replace(/^client-new-thread:/, '') : null);
  const alt = {
    ariaCurrentPage: document.querySelectorAll('[aria-current="page"]').length,
    threadAttrLike: document.querySelectorAll('[data-app-action-sidebar-project-id]').length,
    dataThreadAny: document.querySelectorAll('[data-thread-id],[data-conversation-id]').length,
  };
  const hasNav = !!document.querySelector('nav, [role="navigation"], aside');
  // The row label is the chat title. Its text also includes status and action
  // labels, which break the exact SQLite name lookup for client-new-thread IDs.
  const activeTitle = active?.getAttribute('aria-label')?.trim()
    || active?.textContent?.trim().replace(/\\s+/g, ' ').slice(0, 80) || null;
  return { primaryCount: threadNodes.length, activeFound: !!active, routeThread, threadId, isNew, activeTitle, hasNav, alt };
})()`;

// Health classification from one page's probe result.
// healthy   — selector works and an active conversation was found
// idle      — selector works, nothing selected (benign; e.g. on a home screen)
// no-window — not the conversation view (settings page, avatar overlay, etc.);
//             excluded from health. Detected by the ABSENCE of any conversation
//             -sidebar signal, so a generic settings nav no longer trips broken.
// broken    — the conversation sidebar is clearly present (sibling project-id or
//             data-thread-id rows exist) but the thread-id attribute returned
//             nothing → a Codex update likely renamed it; surfaces alt hints.
// Parse a sidebar thread-id attribute into its bare thread id + new-conversation
// flag. Handles stacked prefixes: "local:<id>" and "local:client-new-thread:<uuid>".
export function parseSidebarThreadId(raw) {
  if (!raw) return { threadId: null, isNew: false };
  const afterLocal = raw.replace(/^local:/, "");
  const isNew = afterLocal.startsWith("client-new-thread:");
  return { threadId: afterLocal.replace(/^client-new-thread:/, ""), isNew };
}

export function classifyHealth(info) {
  if (!info) return { state: "no-window" };
  if (info.routeThread) return { state: "healthy" };
  if (info.primaryCount > 0) {
    return info.activeFound ? { state: "healthy" } : { state: "idle" };
  }
  // primaryCount === 0: is this actually the conversation view, or some other
  // page (settings, avatar overlay)? Only a corroborating conversation-sidebar
  // signal makes a missing thread-id attribute a real regression.
  const a = info.alt || {};
  const conversationSidebarPresent = (a.threadAttrLike || 0) > 0 || (a.dataThreadAny || 0) > 0;
  if (conversationSidebarPresent) return { state: "broken", hints: a };
  return { state: "no-window" };
}

// --- minimal CDP client ------------------------------------------------------

async function listPages() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`, {
    redirect: "error", signal: AbortSignal.timeout(2500),
  });
  if (!res.ok) throw new Error("Local debugger endpoint unavailable");
  const targets = await res.json();
  return Array.isArray(targets) ? targets.filter(target => allowedTarget(target, PORT)) : [];
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    const listeners = new Set(); // event handlers: (method, params) => void
    const connectTimeout = setTimeout(() => { ws.close(); reject(new Error("Local debugger connection timed out")); }, 3000);
    const clearPending = () => {
      clearTimeout(connectTimeout);
      for (const p of pending.values()) {
        clearTimeout(p.timeout);
        p.rej2(new Error("Local debugger disconnected"));
      }
      pending.clear();
      listeners.clear();
    };
    ws.addEventListener("close", clearPending);
    ws.onopen = () => {
      clearTimeout(connectTimeout);
      resolve({
        ws,
        call(method, params = {}) {
          return new Promise((res2, rej2) => {
            const id = nextId++;
            if (ws.readyState !== WebSocket.OPEN) return rej2(new Error("Local debugger disconnected"));
            const timeout = setTimeout(() => {
              pending.delete(id);
              rej2(new Error("Local debugger request timed out"));
            }, 3000);
            pending.set(id, { res2, rej2, timeout });
            try { ws.send(JSON.stringify({ id, method, params })); }
            catch (error) { clearTimeout(timeout); pending.delete(id); rej2(error); }
          });
        },
        onEvent(fn) {
          listeners.add(fn);
        },
      });
    };
    ws.onerror = (e) => reject(new Error(`ws error: ${e.message ?? "unknown"}`));
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.id) {
          const p = pending.get(msg.id);
          if (!p) return;
          pending.delete(msg.id);
            clearTimeout(p.timeout);
          msg.error ? p.rej2(new Error(msg.error.message)) : p.res2(msg.result);
        } else if (msg.method) {
          for (const fn of listeners) fn(msg.method, msg.params);
        }
      } catch { /* ignore protocol noise */ }
    };
  });
}

// Injected once per page (and re-armed on every navigation via
// Page.addScriptToEvaluateOnNewDocument): a MutationObserver that pushes the
// active thread id to Node through the CDP binding whenever the sidebar's
// aria-current selection changes. Replaces polling for conversation switches.
const OBSERVER_BOOTSTRAP = `(() => {
  if (!(${APP_RENDERER}) || window.__cbtObserverVersion === 3) return;
  window.__cbtObserver?.disconnect();
  const routeOf = ${parseAppThreadRoute.toString()};
  const read = () => {
    const active = document.querySelector('[data-app-action-sidebar-thread-id][aria-current="page"]');
    const raw = active && active.getAttribute('data-app-action-sidebar-thread-id');
    // include the visible title so a RENAME pushes too, not just a switch
    const t = active ? (active.textContent || '').trim() : '';
    return (routeOf(location) || raw || "") + '|' + t;
  };
  let last = null;
  const fire = () => {
    const v = read();
    if (v !== last) { last = v; try { window.cbtNotify(v); } catch (e) {} }
  };
  const obs = new MutationObserver(() => fire());
  obs.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['aria-current'], childList: true });
  window.__cbtObserver = obs;
  window.__cbtObserverVersion = 3;
  window.addEventListener('popstate', fire);
  window.addEventListener('hashchange', fire);
  fire();
})()`;

// --- watchdog: recover a flagless app instance --------------------------------
// The debug flag only exists if the app PROCESS was started with it. Two ways
// to lose it: the user launches the app normally (Dock) after quitting it, or
// the app relaunches itself after an auto-update. With --auto-relaunch the
// daemon detects "app running but CDP unreachable" and re-launches it flagged
// via launch-codex.sh after a grace period. A failed recovery has a cooldown.
const RELAUNCH_AFTER_MS = 4_000;
const RELAUNCH_COOLDOWN_MS = 5 * 60_000;
let cdpDownSince = null;
let lastRelaunchAt = 0;

function officialAppNeedsDebugger(listener) {
  if (listener !== "No listener") return false;
  try {
    const list = execFileSync("/bin/ps", ["-ax", "-o", "command="], { encoding: "utf8", timeout: 1500 });
    return needsDebuggerRestart(list, listener);
  } catch {
    return false;
  }
}

// Parse the CDP port out of a `ps ax -o command` dump. Only trusts a line that
// is clearly the ChatGPT app itself — Chrome or other Electron apps may carry
// the same flag for unrelated tooling.
export function parseDebugPort(psOutput) {
  if (!psOutput) return null;
  const line = psOutput.split("\n").find(
    (l) => l.includes("ChatGPT.app") && l.includes("--remote-debugging-port="),
  );
  const m = line && line.match(/--remote-debugging-port=(\d{2,5})/);
  return m ? Number(m[1]) : null;
}

function detectPort() {
  try {
    const out = execFileSync("ps", ["ax", "-o", "command"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    return parseDebugPort(out);
  } catch {
    return null;
  }
}

function maybeAutoRelaunch(listener, port) {
  if (!AUTO_RELAUNCH) return;
  if (!officialAppNeedsDebugger(listener)) { cdpDownSince = null; return; }
  const now = Date.now();
  if (!cdpDownSince) { cdpDownSince = now; return; }
  if (now - cdpDownSince < RELAUNCH_AFTER_MS) return;
  if (now - lastRelaunchAt < RELAUNCH_COOLDOWN_MS) return;
  lastRelaunchAt = now;
  console.error(`[watchdog] app is running without the CDP flag — relaunching with launch-codex.sh ${port}`);
  execFile(join(here, "..", "..", "scripts", "launch-codex.sh"), [String(port)], (err) => {
    if (err) {
      console.error(`[watchdog] relaunch failed: ${err.message}`);
      return;
    }
    debugCheck.at = 0;
    scheduleRender("app-restarted");
  });
}

// --- main loop ---------------------------------------------------------------

const clients = new Map(); // target id -> {call, ws}
let debugCheck = { at: 0, port: null, state: "Unavailable" };
let nextDebugCheck;
async function verifyDebugger() {
  const maxAge = debugCheck.state === "No listener" ? RECONNECT_MS : BACKSTOP_MS;
  if (debugCheck.port !== PORT || Date.now() - debugCheck.at >= maxAge) {
    const port = PORT;
    nextDebugCheck ??= inspectListener(port).finally(() => { nextDebugCheck = null; });
    debugCheck = { at: Date.now(), port, state: await nextDebugCheck };
  }
  return debugCheck.port === PORT && debugCheck.state === "Loopback only";
}

let targetsInFlight;
function ensureClients() {
  targetsInFlight ??= refreshClients().finally(() => { targetsInFlight = null; });
  return targetsInFlight;
}

async function refreshClients() {
  // --port auto: latch onto whatever flagged instance exists, whoever launched
  // it — coexists with other CDP tools (e.g. a skin injector) instead of
  // fighting them over a fixed port.
  if (PORT == null) {
    PORT = detectPort();
    if (PORT == null) {
      console.error(`[inject] --port auto: no flagged ChatGPT process found — waiting`);
      if (AUTO_RELAUNCH) maybeAutoRelaunch(await inspectListener(DEFAULT_PORT), DEFAULT_PORT);
      return [];
    }
    console.error(`[inject] --port auto: detected CDP port ${PORT}`);
  }
  let pages;
  try {
    if (!await verifyDebugger()) {
      for (const client of clients.values()) client.ws.close();
      clients.clear();
      if (debugCheck.state === "Unexpected listener") console.error("[inject] refused debugger listener outside loopback");
      maybeAutoRelaunch(debugCheck.state, PORT);
      return [];
    }
    pages = await listPages();
    cdpDownSince = null; // CDP reachable
    lastRelaunchAt = 0; // a separate manual quit can recover immediately
  } catch {
    debugCheck.at = 0;
    // auto mode: the owning tool may have relaunched the app on a NEW port
    if (PORT_AUTO) {
      const p = detectPort();
      if (p && p !== PORT) {
        console.error(`[inject] --port auto: port moved ${PORT} → ${p}`);
        PORT = p;
        return [];
      }
    }
    console.error(`[inject] CDP not reachable on :${PORT} — run scripts/launch-codex.sh first`);
    return [];
  }
  const present = new Set(pages.map(page => page.id));
  for (const [id, client] of clients) {
    if (!present.has(id)) { client.ws.close(); clients.delete(id); }
  }
  for (const page of pages) {
    if (clients.has(page.id)) continue;
    try {
      const client = await connect(page.webSocketDebuggerUrl);
      client.ws.onclose = () => {
        if (clients.get(page.id) !== client) return;
        clients.delete(page.id);
        if (!clients.size && AUTO_RELAUNCH && !ONCE) {
          debugCheck.at = 0;
          scheduleRender("debugger-disconnected");
        }
      };
      clients.set(page.id, client);
      await armEvents(client); // bindings arm in both modes; the observer only in event mode
      console.error("[inject] attached to a Codex renderer");
    } catch (err) {
      console.error(`[inject] attach failed for ${page.id}: ${err.message}`);
    }
  }
  return [...clients.values()];
}

// Wire push-based updates for one page: a CDP binding the injected observer
// calls on conversation switch (event mode only), plus the sticky-note channel
// (window.cbtNote → validate → store → repaint) armed in BOTH modes. Falls
// back silently — if any of this fails, the backstop poll still refreshes.
async function armEvents(client) {
  try {
    const appContexts = new Set();
    client.appContexts = appContexts;
    client.onEvent((method, params) => {
      if (method === "Runtime.executionContextCreated") {
        const context = params?.context;
        if (context?.origin === "app://-" && context.auxData?.isDefault !== false) appContexts.add(context.id);
        return;
      }
      if (method === "Runtime.executionContextDestroyed") { appContexts.delete(params?.executionContextId); return; }
      if (method === "Runtime.executionContextsCleared") { appContexts.clear(); return; }
      if (method !== "Runtime.bindingCalled") return;
      if (!appContexts.has(params?.executionContextId)) return;
      if (params?.name === "cbtNotify") {
        // manual refresh from the overlay (dot click): bypass the git TTL cache
        if (params?.payload === "cbt:refresh") clearGitCache();
        const section = params?.payload?.match(/^cbt:section:(overview|usage|history|files|agents|plugins|health|settings|closed)$/)?.[1];
        if (section) client.centerSection = section;
        renderPage(client).then((h) => updateHealth([h])).catch(() => {});
      } else if (params?.name === "cbtNote") {
        const op = validateNoteOp(params?.payload);
        if (!op || op.key !== client.centerThreadKey) return;
        applyNoteOp(op);
        // repaint this page immediately; other windows follow via the notes.json watch
        renderPage(client).then((h) => updateHealth([h])).catch(() => {});
      }
    });
    await client.call("Runtime.enable");
    await client.call("Page.enable");
    await client.call("Runtime.addBinding", { name: "cbtNotify" });
    await client.call("Runtime.addBinding", { name: "cbtNote" });
    if (!POLL) {
      // re-inject the observer on every future navigation, and once for the current document
      await client.call("Page.addScriptToEvaluateOnNewDocument", { source: OBSERVER_BOOTSTRAP });
      await client.call("Runtime.evaluate", { expression: OBSERVER_BOOTSTRAP, silent: true });
    }
  } catch (err) {
    console.error(`[inject] event arming failed (backstop poll still active): ${err.message}`);
  }
}

const panelCache = new Map();
async function cachedPanel(key, ttl, load) {
  const entry = panelCache.get(key);
  if (entry && Date.now() - entry.at < ttl) return entry.value;
  const value = Promise.resolve().then(load).catch(() => null);
  if (panelCache.size >= 14) panelCache.delete(panelCache.keys().next().value);
  panelCache.set(key, { at: Date.now(), value });
  return value;
}

function readCenterRows() {
  const since = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const output = execFileSync("/usr/bin/sqlite3", ["-readonly", "-json", `file:${CODEX_STATE_DB}?mode=ro`, `
    SELECT t.id, coalesce(nullif(t.name,''),nullif(t.title,''),'Untitled chat') AS title,
        coalesce(nullif(p.name,''), nullif(t.cwd,''), 'No project') AS project, t.rollout_path AS path
    FROM threads t LEFT JOIN projects p ON p.id=t.project_id
    WHERE t.updated_at_ms >= ${since} AND t.rollout_path LIKE '%.jsonl'
    ORDER BY t.updated_at_ms DESC LIMIT 41;`], { encoding: "utf8", timeout: 1200 });
  return output.trim() ? JSON.parse(output) : [];
}

const startCpu = process.cpuUsage();
const startWall = performance.now();
async function enrichCenter(view, client) {
  switch (client.centerSection) {
    case "health":
      view.metrics = await cachedPanel("mac", 8000, async () => {
        const sample = await macMetrics(fileURLToPath(import.meta.url));
        const usage = process.cpuUsage(startCpu);
        return { ...sample, hudCpu: 100 * (usage.user + usage.system) / Math.max(1000000, (performance.now() - startWall) * 1000),
          at: Date.now(), clients: clients.size, tails: rolloutTails.size };
      });
      break;
    case "files":
      if (view.worktreePath) view.repository = await cachedPanel("git:" + view.worktreePath, 12000, () => repositoryDetails(view.worktreePath));
      break;
    case "history":
      view.history = await cachedPanel("history", 30000, () => recentUsage(readCenterRows(), dirname(CODEX_STATE_DB)));
      break;
  }
}

async function renderPage(client) {
  const sequence = (client.hudRenderSequence ?? 0) + 1;
  client.hudRenderSequence = sequence;
  // Phase 1: read the active conversation + health signals from this page.
  let info;
  try {
    const probe = await client.call("Runtime.evaluate", {
      expression: `(${APP_RENDERER}) ? ${ACTIVE_THREAD_EXPR} : null`,
      returnByValue: true,
      silent: true,
    });
    info = probe?.result?.value;
  } catch {
    return { state: "no-window" }; // page went away
  }
  const h = classifyHealth(info);
  if (client.hudRenderSequence !== sequence) return h;
  // Only the main Codex window carries the overlay. Remove any overlay left in
  // a non-main page (e.g. the avatar-overlay webContents) from an earlier run.
  if (h.state === "no-window") {
    await client.call("Runtime.evaluate", {
      expression: `(${APP_RENDERER}) && (()=>{window.__cbtHudRoot?.__hud?.dispose();
        for(const id of ['cbt-overlay','cbt-mini','cbt-tip']) document.getElementById(id)?.remove();})()`,
      silent: true,
    }).catch(() => {});
    return h;
  }

  // Phase 2: build the matching view and paint the overlay. For a session-local
  // client-new-thread id, pass the visible title so we can still resolve a
  // persisted conversation; only if that also misses is it truly "New".
  const view = await buildViewForThread(info.threadId, info.isNew ? info.activeTitle : null, info.activeTitle);
  if (client.hudRenderSequence !== sequence) return h;
  client.centerThreadKey = view.noteKey;
  if (view.untracked && info.isNew) view.isNew = true;
  view.health = h.state;
  if (!POLL && view.worktreePath) armGitWatch(view.worktreePath); // instant branch updates for this worktree
  if (view.noteKey) armRolloutTail(view.noteKey); // follow the agent's real exec location
  const rollout = rolloutTails.get(view.noteKey);
  if (rollout) rollout.title = redactLog(view.title);
  view.activity = rollout?.activity.snapshot();
  view.historyLimited = rollout?.historyLimited ?? false;
  view.plugins = pluginsForHud();
  view.agents = agentsForHud(view.noteKey, client.centerSection === "agents");
  view.execution = displayState(view.activity, view.agents);
  view.debugger = debugCheck.state;
  view.sourceAvailable = Boolean(rollout?.tailer);
  if (client.centerSection === "overview") {
    view.activeChats = [...rolloutTails].filter(([, entry]) => entry.activity.working)
      .map(([id, entry]) => ({ id, title: entry.title })).slice(0, 12);
  }
  await enrichCenter(view, client);
  if (client.hudRenderSequence !== sequence) return h;
  view.title = redactLog(view.title);
  const expression = `(${APP_RENDERER}) && (function(view){\n${overlaySource}\n})(${JSON.stringify(view)})`;
  try {
    const result = await client.call("Runtime.evaluate", { expression, returnByValue: true, silent: true });
    if (result?.exceptionDetails) console.error(`[inject] payload threw: ${result.exceptionDetails.text}`);
    else if (result?.result?.value && typeof result.result.value === "object") {
      h.hud = { ...result.result.value, appBindingContexts: client.appContexts?.size ?? 0 };
    }
  } catch (err) {
    console.error(`[inject] evaluate failed: ${err.message}`);
  }
  return h;
}

async function tick() {
  const targets = await ensureClients();
  if (!POLL && !ONCE && AUTO_RELAUNCH) maintainReconnect(targets.length > 0);
  if (!targets.length) { updateHealth([]); return; }
  const results = await Promise.all(targets.map((c) => renderPage(c)));
  updateHealth(results);
}

// --- event-driven refresh ----------------------------------------------------

let renderScheduled = null;
let reconnectTimer;
function maintainReconnect(connected) {
  if (connected) {
    clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
  } else if (!reconnectTimer) {
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      scheduleRender("debugger-reconnect");
    }, RECONNECT_MS);
  }
}

function scheduleRender(reason) {
  if (renderScheduled) return; // coalesce bursts
  renderScheduled = setTimeout(() => {
    renderScheduled = null;
    tick().catch((err) => console.error(`[inject] render (${reason}) failed: ${err.message}`));
  }, WATCH_DEBOUNCE_MS);
}

// Resolve the gitdir DIRECTORY to watch for a worktree. A linked worktree has
// `.git` as a file ("gitdir: …/worktrees/<id>"); a normal repo's gitdir is
// `.git/` itself. We watch the directory, NOT the HEAD file: git updates HEAD
// by atomic rename, and a file watch pins the old inode — it fires once for
// the first branch switch and then goes deaf. A directory watch survives
// replacement and also sees index changes (staging/commits → dirty updates).
function gitWatchDir(cwd) {
  try {
    const dotgit = join(cwd, ".git");
    if (!existsSync(dotgit)) return null;
    const stat = readFileSync(dotgit, "utf8"); // throws if it's a directory → caught below
    const m = stat.match(/^gitdir:\s*(.+)\s*$/m);
    return m ? m[1].trim() : null;
  } catch {
    // .git is a directory (normal repo)
    return join(cwd, ".git");
  }
}

// Only these direct children matter to the card; ignoring the rest (object
// writes, lock files) keeps render churn low during heavy agent activity.
const GIT_WATCH_FILES = new Set(["HEAD", "index", "ORIG_HEAD", "MERGE_HEAD", "packed-refs"]);

const gitWatchers = new Map(); // cwd -> FSWatcher
function armGitWatch(cwd) {
  if (!cwd || gitWatchers.has(cwd)) return;
  const dir = gitWatchDir(cwd);
  if (!dir || !existsSync(dir)) return;
  if (gitWatchers.size >= 24) {
    const leastRecent = gitWatchers.keys().next().value;
    gitWatchers.get(leastRecent)?.close();
    gitWatchers.delete(leastRecent);
  }
  try {
    const w = watch(dir, (_e, f) => {
      if (!f || !GIT_WATCH_FILES.has(f)) return;
      clearGitCache(); // the snapshot TTL cache would otherwise serve pre-switch data
      scheduleRender("git");
    });
    gitWatchers.set(cwd, w);
  } catch { /* watching git is best-effort */ }
}

function setupWatches() {
  // Plugin store: title/binding changes push immediately.
  try {
    if (existsSync(storePath)) watch(storePath, () => scheduleRender("store"));
    else watch(dataDir, (_e, f) => { if (f === "sessions.json") scheduleRender("store-created"); });
  } catch (err) {
    console.error(`[inject] store watch unavailable: ${err.message}`);
  }
  // Sticky notes: a change from any window (or a manual edit) repaints the rest.
  try {
    watch(dataDir, (_e, f) => { if (f === "notes.json") scheduleRender("notes"); });
  } catch { /* optional */ }
  // Codex thread state: title/cwd updates (WAL file changes on writes).
  try {
    const codexDir = dirname(CODEX_STATE_DB);
    if (existsSync(codexDir)) {
      watch(codexDir, (_e, f) => { if (f && f.startsWith(basename(CODEX_STATE_DB))) scheduleRender("codex-state"); });
    }
  } catch { /* optional */ }
}

// `--health`: print the last written health status and exit non-zero when the
// DOM probe is broken. Cheap hook for a shell check / CI without a daemon.
function printHealthAndExit() {
  try {
    const h = JSON.parse(readFileSync(healthPath, "utf8"));
    console.log(JSON.stringify(h, null, 2));
    process.exit(h.state === "broken" ? 1 : 0);
  } catch {
    console.log('{"state":"unknown","reason":"no health file yet — run the daemon first"}');
    process.exit(2);
  }
}

// `--diagnose`: print, per page target, what the daemon sees — to debug why a
// conversation switch might not reflect in the overlay.
async function diagnoseAndExit() {
  const targets = await ensureClients();
  const expr = `(() => {
    const nodes = document.querySelectorAll('[data-app-action-sidebar-thread-id]');
    const active = document.querySelector('[data-app-action-sidebar-thread-id][aria-current="page"]');
    const raw = active && active.getAttribute('data-app-action-sidebar-thread-id');
    return {
      url: location.href,
      threadCount: nodes.length,
      activeThread: raw ? raw.replace(/^local:/, '').replace(/^client-new-thread:/, '') : null,
      overlay: !!document.getElementById('cbt-overlay'),
      overlayTitle: document.getElementById('cbt-overlay')?.getAttribute('aria-label') || null,
      observerInstalled: !!window.__cbtObserver,
      bindingInstalled: typeof window.cbtNotify === 'function',
      noteBindingInstalled: typeof window.cbtNote === 'function',
      visible: document.visibilityState,
      hidden: document.hidden,
    };
  })()`;
  for (const client of clients.values()) {
    try {
      const r = await client.call("Runtime.evaluate", { expression: expr, returnByValue: true, silent: true });
      console.log(JSON.stringify(r?.result?.value ?? r, null, 2));
    } catch (err) {
      console.log(`{"error":"${err.message}"}`);
    }
  }
  for (const client of clients.values()) client.ws.close();
  process.exit(0);
}

async function main() {
  if (args.includes("--health")) return printHealthAndExit();
  if (args.includes("--diagnose")) return diagnoseAndExit();
  console.error(`[inject] store: ${storePath}, cdp: ${PORT_AUTO ? "auto-detect" : `127.0.0.1:${PORT}`}`);
  await tick();
  if (ONCE) {
    // verify the overlay state, then exit (ws connections keep the loop alive otherwise)
    for (const client of clients.values()) {
      try {
        const r = await client.call("Runtime.evaluate", {
          expression:
            "(()=>{const o=document.getElementById('cbt-overlay');return o?('present: '+(o.getAttribute('aria-label')||'HUD')):'no overlay (not main window?)'})()",
          returnByValue: true,
        });
        console.error(`[inject] overlay: ${r?.result?.value}`);
      } catch (err) {
        console.error(`[inject] verify failed: ${err.message}`);
      }
    }
    for (const client of clients.values()) client.ws.close();
    process.exit(0);
  } else if (POLL) {
    console.error(`[inject] mode: polling every ${TICK_MS}ms`);
    setInterval(tick, TICK_MS);
  } else {
    // Event-driven: conversation switches arrive via the CDP binding, data
    // changes via fs.watch. A slow backstop tick re-attaches new windows and
    // self-heals any missed event.
    console.error(`[inject] mode: event-driven (backstop ${BACKSTOP_MS}ms)`);
    setupWatches();
    setInterval(tick, BACKSTOP_MS);
  }
}

// Run only when invoked directly; stays importable for unit tests.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
