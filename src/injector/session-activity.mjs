import { readdirSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";

const maxEvents = 70;
const preview = (value, limit = 1500) => typeof value === "string" ? value.slice(0, limit) : "";
const idOf = p => p?.call_id ?? p?.id;

function milliseconds(duration) {
  if (typeof duration === "number" && duration >= 0) return duration;
  if (typeof duration?.secs === "number") return duration.secs * 1000 + (duration.nanos ?? 0) / 1000000;
  return null;
}

export function pluginConfig(source) {
  const flags = new Map();
  let id;
  for (const line of source.split("\n")) {
    if (/^\s*\[/.test(line)) {
      id = line.match(/^\s*\[plugins\.(?:"([^"]+)"|'([^']+)'|([\w@-]+))\s*\]/)?.slice(1).find(Boolean);
    } else if (id) {
      const enabled = line.match(/^\s*enabled\s*=\s*(true|false)\s*(?:#.*)?$/);
      if (enabled) flags.set(id, enabled[1] === "true");
    }
  }
  return flags;
}

export function identifySkill(path) {
  if (typeof path !== "string") return null;
  const cache = path.match(/\/plugins\/cache\/([^/]+)\/([^/]+)\/[^/]+\/skills\/([^/]+)\/SKILL\.md$/);
  if (cache) return { name: cache[3], pluginId: cache[2] + "@" + cache[1] };
  const local = path.match(/\/skills\/(?:\.system\/)?([^/]+)\/SKILL\.md$/);
  if (local) return { name: local[1], pluginId: null };
  return null;
}

export function readPluginInventory(codexDir) {
  const dirs = path => {
    try { return readdirSync(path, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); }
    catch { return []; }
  };
  let config;
  try { config = pluginConfig(readFileSync(join(codexDir, "config.toml"), "utf8")); }
  catch { config = new Map(); }
  const cache = join(codexDir, "plugins", "cache");
  const found = new Map();
  for (const market of dirs(cache)) {
    for (const directory of dirs(join(cache, market))) {
      const folder = join(cache, market, directory);
      const versions = dirs(folder).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const version of versions) {
        const install = join(folder, version);
        let manifest;
        for (const file of [join(install, ".codex-plugin", "plugin.json"), join(install, "plugin.json")]) {
          try { manifest = JSON.parse(readFileSync(file, "utf8")); break; } catch { /* alternate layout */ }
        }
        if (!manifest?.name) continue;
        const id = manifest.name + "@" + market;
        const skillFolder = typeof manifest.skills === "string" ? resolve(install, manifest.skills) : "";
        const skills = skillFolder.startsWith(install + sep) ? dirs(skillFolder) : [];
        found.set(id, { id, name: manifest.interface?.displayName ?? manifest.name, version, enabled: config.get(id) ?? null,
          cached: true, skills });
        break;
      }
    }
  }
  for (const [id, enabled] of config) {
    if (!found.has(id)) found.set(id, { id, name: id.split("@")[0], enabled, cached: false, skills: [] });
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export class SessionActivity {
  events = [];
  currentTools = new Map();
  skillUses = new Map();
  pluginUses = new Map();
  availableSkills = new Set();
  disabledPlugins = [];
  working = null;
  lastDurationMs = null;

  add(event) {
    if (event.id) {
      const index = this.events.findIndex(row => row.id === event.id && row.kind === event.kind);
      if (index !== -1) this.events.splice(index, 1);
    }
    this.events.push(event);
    if (this.events.length > maxEvents) this.events.shift();
  }

  plugin(id) {
    if (!this.pluginUses.has(id)) this.pluginUses.set(id, { id, calls: 0, reads: 0, invocations: 0 });
    return this.pluginUses.get(id);
  }

  skill(path, time, mode, durationMs) {
    const identity = identifySkill(path);
    if (!identity) return;
    const key = (identity.pluginId ?? "") + "/" + identity.name;
    if (!this.skillUses.has(key)) this.skillUses.set(key, { ...identity, reads: 0, invocations: 0, durationMs: null });
    const skill = this.skillUses.get(key);
    if (mode !== "duration") {
      skill[mode]++;
      if (identity.pluginId) this.plugin(identity.pluginId)[mode]++;
    }
    skill.lastAt = time;
    if (durationMs !== null && durationMs !== undefined) skill.durationMs = durationMs;
  }

  record(row) {
    const p = row?.payload;
    if (!p) return;
    const time = Date.parse(row.timestamp);
    if (row.type === "world_state") {
      if (p.full) this.availableSkills.clear();
      for (const location of ["host_skills", "skills", "cloud_skills"]) {
        const entries = p.state?.[location]?.entries;
        for (const [key, access] of Object.entries(entries ?? {})) {
          try {
            const path = JSON.parse(key).at(-1);
            if (access?.shown && identifySkill(path)) this.availableSkills.add(path);
            else this.availableSkills.delete(path);
          } catch { /* only structured skill references */ }
        }
      }
      return;
    }
    if (row.type === "turn_context" && Array.isArray(p.disabled_plugin_ids)) {
      this.disabledPlugins = p.disabled_plugin_ids.filter(value => typeof value === "string");
      return;
    }
    if (row.type === "response_item") {
      const id = idOf(p);
      if (id && ["function_call", "custom_tool_call"].includes(p.type) && typeof p.name === "string") {
        const event = { id, kind: "Tool", label: preview(p.name, 150), time };
        this.currentTools.set(id, event);
        this.add({ ...event, status: "Running" });
      } else if (id && ["function_call_output", "custom_tool_call_output"].includes(p.type)) {
        const pending = this.currentTools.get(id);
        this.currentTools.delete(id);
        if (pending) this.add({ ...pending, durationMs: Number.isFinite(time) && Number.isFinite(pending.time)
          ? Math.max(0, time - pending.time) : null, status: "Returned" });
      }
      return;
    }
    if (row.type !== "event_msg") return;
    if (p.type === "task_started") {
      this.currentTools.clear();
      const epoch = p.started_at;
      this.working = { id: p.turn_id, startedAt: Number.isFinite(epoch) ? epoch < 1e12 ? epoch * 1000 : epoch : time };
      return;
    }
    if (["task_complete", "turn_aborted", "task_cancelled"].includes(p.type)) {
      if (!this.working || !p.turn_id || this.working.id === p.turn_id) {
        this.lastDurationMs = milliseconds(p.duration_ms);
        this.working = null;
        this.currentTools.clear();
      }
      return;
    }
    if (p.type === "skill_invoked" || p.type === "skill_started" || p.type === "skill_completed") {
      const path = p.path ?? p.skill_path;
      const duration = milliseconds(p.duration_ms ?? p.duration);
      if (p.type === "skill_invoked" || p.type === "skill_started") this.skill(path, time, "invocations", duration);
      else this.skill(path, time, "duration", duration);
      return;
    }
    const item = p.item;
    if (!item || !["item_completed", "item_started"].includes(p.type)) return;
    const running = p.type === "item_started";
    const event = { id: item.id, time, status: running ? "Running" : preview(item.status, 50) || "Recorded",
      durationMs: milliseconds(item.duration) };
    if (item.type === "CommandExecution") {
      const command = Array.isArray(item.command) ? item.command.join(" ") : item.command;
      const output = preview(item.aggregated_output, 16000);
      this.add({ ...event, kind: "Shell", label: preview(command, 3000) || "Shell command", output, exitCode: item.exit_code });
      if (running || !Array.isArray(item.parsed_cmd)) return;
      for (const action of item.parsed_cmd) {
        if (!["read", "list_files", "search"].includes(action.type) || typeof action.path !== "string") continue;
        this.add({ ...event, id: item.id + ":" + action.type + ":" + action.path, kind: "File",
          label: ({ read: "Read", list_files: "List", search: "Search" }[action.type]) + " " + preview(action.path) });
        if (action.type === "read" && item.exit_code === 0) this.skill(action.path, time, "reads");
      }
    } else if (item.type === "FileChange" && item.changes && !running) {
      for (const [path, change] of Object.entries(item.changes).slice(0, 30)) {
        this.add({ ...event, id: item.id + ":" + path, kind: "File", label: (change?.type ?? "Change") + " " + preview(path) });
      }
    } else if (item.type === "McpToolCall") {
      this.add({ ...event, kind: "Tool", pluginId: item.pluginId,
        label: [item.server, item.tool].filter(Boolean).join(" / ") || "MCP tool" });
      if (running && item.id) this.currentTools.set(item.id, { ...event, label: item.tool, pluginId: item.pluginId });
      if (!running) {
        this.currentTools.delete(item.id);
        if (typeof item.pluginId === "string") this.plugin(item.pluginId).calls++;
      }
    } else if (["CollabAgentToolCall", "CollabToolCall"].includes(item.type)) {
      this.add({ ...event, kind: "Agent", label: preview(item.tool ?? item.name) || "Subagent action" });
    }
  }

  recordLines(lines) {
    for (const line of lines) {
      try { this.record(JSON.parse(line)); } catch { /* partial or unsupported record */ }
    }
  }

  snapshot() {
    return { events: this.events, working: this.working, lastDurationMs: this.lastDurationMs,
      pending: [...this.currentTools.values()].slice(-16), availableSkills: [...this.availableSkills],
      pluginUses: [...this.pluginUses.values()], skillUses: [...this.skillUses.values()],
      disabledPlugins: this.disabledPlugins };
  }
}
