import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({
  command: "node",
  args: ["src/mcp/index.mjs"],
  cwd: new URL("..", import.meta.url).pathname,
  env: { ...process.env, CODEX_BETTER_TABS_DATA: process.env.SMOKE_STORE },
});
const client = new Client({ name: "smoke", version: "0.0.1" });
await client.connect(transport);

const tools = await client.listTools();
console.log("tools:", tools.tools.map((t) => `${t.name} [${Object.keys(t._meta ?? {}).join(",")}]`));

const call = (name, args, meta) =>
  client.callTool({ name, arguments: args, _meta: meta });

// Conversation A: init with host session meta
const initA = await call(
  "init_session",
  { title: "Implement PIP session metadata", worktreePath: new URL("..", import.meta.url).pathname },
  { "openai/session": "conv-A" },
);
console.log("initA:", JSON.stringify(initA.structuredContent, null, 2));

// Second call, same host session, no explicit key -> must resolve to same record
const viewA = await call("get_session_view", {}, { "openai/session": "conv-A" });
console.log("viewA same key:", viewA.structuredContent.conversationKey === initA.structuredContent.conversationKey);
console.log("viewA text:\n" + viewA.content[0].text);

// Conversation B: no host meta -> minted
const initB = await call("init_session", { title: "Other conversation" }, undefined);
console.log("initB keySource:", initB.structuredContent.keySource, "key:", initB.structuredContent.conversationKey);

// Explicit-key fallback for B
const viewB = await call("get_session_view", { conversationKey: initB.structuredContent.conversationKey });
console.log("viewB state:", viewB.structuredContent.state, "title:", viewB.structuredContent.title);

// Unknown session
const viewX = await call("get_session_view", { conversationKey: "session_nope" });
console.log("unknown state:", viewX.structuredContent.state);

// Bad worktree
const initC = await call(
  "init_session",
  { title: "Broken", worktreePath: "/nonexistent/nope" },
  { "openai/session": "conv-C" },
);
console.log("bad worktree:", JSON.stringify(initC.structuredContent.worktree));

// Widget resource: fetch the versioned URI advertised in tool _meta, plus the legacy URI
const template = tools.tools[0]._meta?.["openai/outputTemplate"];
console.log("outputTemplate:", template);
const res = await client.readResource({ uri: template });
console.log("widget resource:", res.contents[0].mimeType, res.contents[0].text.length, "bytes");
const legacy = await client.readResource({ uri: "ui://widget/session-view.html" });
console.log("legacy URI still served:", legacy.contents[0].text === res.contents[0].text);

await client.close();
