import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createHash } from "node:crypto";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { readGitSnapshot } from "../shared/git.mjs";
import { SessionStore, extractHostSessionId } from "../shared/store.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const widgetPath = join(here, "widget", "session-view.html");
const widgetHtml = () => readFileSync(widgetPath, "utf8");

// The host caches widget resources by URI (skybridgeCacheState=warm), so a
// changed file behind a stable URI keeps serving the stale cached copy.
// Version the URI with a content hash, computed once per server start: edit
// the widget, restart the server process, and the next tool call registers a
// fresh URI the host has never cached.
const widgetVersion = createHash("sha256").update(widgetHtml()).digest("hex").slice(0, 8);
const WIDGET_URI = `ui://widget/session-view-${widgetVersion}.html`;
const LEGACY_WIDGET_URI = "ui://widget/session-view.html";

import { migrateLegacyData, storePath as dataFile } from "../shared/paths.mjs";

migrateLegacyData();
const store = new SessionStore(dataFile);

const server = new McpServer({ name: "codex-app-hud", version: "0.1.0" });

/**
 * Pull the host-injected conversation id out of the tool call _meta.
 * Codex Desktop sends thread_id/threadId; ChatGPT documents openai/session.
 * Everything is logged so spikes can see what the host actually sends —
 * including x-codex-turn-metadata, which may reveal the source thread when a
 * delegated sub-thread makes the call.
 */
function hostSessionFrom(extra) {
  const meta = extra?._meta ?? {};
  const keys = Object.keys(meta);
  console.error(keys.length ? `[identity] tool call _meta keys: ${keys.join(", ")}` : "[identity] tool call carried no _meta");
  const turnMeta = meta["x-codex-turn-metadata"];
  if (turnMeta !== undefined) {
    console.error(`[identity] x-codex-turn-metadata: ${JSON.stringify(turnMeta).slice(0, 300)}`);
  }
  const id = extractHostSessionId(meta);
  if (id) console.error(`[identity] host session id: ${id}`);
  return id;
}

const widgetMeta = {
  "openai/outputTemplate": WIDGET_URI,
  "openai/widgetAccessible": true,
  "mcp_app_resource_uri": WIDGET_URI,
};

server.registerResource(
  "session-view",
  WIDGET_URI,
  { title: "Session metadata panel", mimeType: "text/html+skybridge" },
  async () => ({
    contents: [{ uri: WIDGET_URI, mimeType: "text/html+skybridge", text: widgetHtml() }],
  }),
);

// Keep the unversioned URI readable for transcripts that still reference it.
server.registerResource(
  "session-view-legacy",
  LEGACY_WIDGET_URI,
  { title: "Session metadata panel (legacy URI)", mimeType: "text/html+skybridge" },
  async () => ({
    contents: [{ uri: LEGACY_WIDGET_URI, mimeType: "text/html+skybridge", text: widgetHtml() }],
  }),
);

const sessionViewShape = {
  conversationKey: z.string(),
  keySource: z.enum(["host-session", "explicit", "minted"]).optional(),
  state: z.enum(["ok", "uninitialized"]),
  title: z.string().optional(),
  worktree: z
    .object({
      path: z.string(),
      label: z.string(),
      state: z.enum(["ok", "unavailable", "unbound"]),
      branch: z.string().optional(),
      detached: z.boolean().optional(),
      isDirty: z.boolean().optional(),
      reason: z.string().optional(),
    })
    .optional(),
  updatedAt: z.string().optional(),
  version: z.number().optional(),
};

async function buildWorktreeView(record) {
  const bound = record.currentWorktree;
  if (!bound) return { path: "", label: "", state: "unbound" };
  const snapshot = await readGitSnapshot(bound.path);
  if (snapshot.state !== "ok") {
    return { path: bound.path, label: bound.label, state: "unavailable", reason: snapshot.reason };
  }
  return {
    path: bound.path,
    label: bound.label,
    state: "ok",
    branch: snapshot.branch,
    detached: snapshot.detached,
    isDirty: snapshot.isDirty,
  };
}

function viewText(view) {
  if (view.state === "uninitialized") {
    return "No session is initialized for this conversation. Call init_session with a title and worktree path.";
  }
  const lines = [`Session: ${view.title} (${view.conversationKey})`];
  const wt = view.worktree;
  if (!wt || wt.state === "unbound") {
    lines.push("Worktree: not bound");
  } else if (wt.state === "unavailable") {
    lines.push(`Worktree: ${wt.path} — unavailable (${wt.reason ?? "unknown"})`);
  } else {
    lines.push(`Worktree: ${wt.path}`);
    lines.push(`Branch: ${wt.branch}${wt.detached ? " (detached HEAD)" : ""}${wt.isDirty ? " · dirty" : ""}`);
  }
  lines.push(`Updated: ${view.updatedAt} · v${view.version}`);
  return lines.join("\n");
}

async function composeView(record, keySource) {
  const worktree = await buildWorktreeView(record);
  const fingerprint = JSON.stringify([record.title, worktree]);
  const version = store.bumpIfChanged(record, fingerprint);
  return {
    conversationKey: record.conversationKey,
    keySource,
    state: "ok",
    title: record.title,
    worktree,
    updatedAt: record.updatedAt,
    version,
  };
}

server.registerTool(
  "init_session",
  {
    title: "Initialize session metadata",
    description:
      "Create or update this conversation's session record (title + bound Git worktree). " +
      "If a previous tool result in this conversation already contains a conversationKey, pass it back as conversationKey.",
    inputSchema: {
      title: z.string().min(1).describe("Conversation title owned by the plugin"),
      worktreePath: z.string().min(1).optional().describe("Absolute path of the Git worktree to bind"),
      conversationKey: z
        .string()
        .optional()
        .describe("Key from an earlier tool result in this conversation, to reattach to the same record"),
    },
    outputSchema: sessionViewShape,
    _meta: widgetMeta,
  },
  async (args, extra) => {
    const hostSessionId = hostSessionFrom(extra);
    const { record, keySource } = store.ensure({
      hostSessionId,
      explicitKey: args.conversationKey ?? null,
      title: args.title,
      worktreePath: args.worktreePath ?? null,
    });
    const view = await composeView(record, keySource);
    return {
      content: [{ type: "text", text: viewText(view) }],
      structuredContent: view,
      _meta: widgetMeta,
    };
  },
);

server.registerTool(
  "get_session_view",
  {
    title: "Get session view",
    description:
      "Return the current renderable snapshot (title, worktree, branch) for this conversation's session. " +
      "Pass the conversationKey seen in earlier tool results when available.",
    inputSchema: {
      conversationKey: z
        .string()
        .optional()
        .describe("Fallback key; ignored when the host supplies a session id in _meta"),
    },
    outputSchema: sessionViewShape,
    _meta: widgetMeta,
  },
  async (args, extra) => {
    const hostSessionId = hostSessionFrom(extra);
    const { record, keySource } = store.resolve({
      hostSessionId,
      explicitKey: args.conversationKey ?? null,
    });
    if (!record) {
      const view = { conversationKey: args.conversationKey ?? "", state: "uninitialized" };
      return {
        content: [{ type: "text", text: viewText(view) }],
        structuredContent: view,
        _meta: widgetMeta,
      };
    }
    const view = await composeView(record, keySource ?? "explicit");
    return {
      content: [{ type: "text", text: viewText(view) }],
      structuredContent: view,
      _meta: widgetMeta,
    };
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`[server] codex-pip-session-metadata ready (store: ${dataFile}, widget: ${WIDGET_URI})`);
