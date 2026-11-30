// This payload runs in the existing HUD renderer, with "view" supplied by the daemon.
const id = "cbt-overlay";
const structure = "composer-status-1";
const footerSelector = '[data-pip-obstacle="thread-footer"]';
const composerSelector = "[data-composer-body]";
const motionLabel = window.matchMedia("(prefers-reduced-motion: reduce)");
let root = document.getElementById(id) ?? window.__cbtHudRoot;
if (root?.dataset.struct !== structure) {
  root?.remove();
  document.getElementById("cbt-mini")?.remove();
  document.getElementById("cbt-tip")?.remove();
  root = null;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(label, className) {
  const node = element("button", className, label);
  node.type = "button";
  return node;
}

function elapsed(ms) {
  if (!Number.isFinite(ms)) return "";
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds < 60 ? seconds + "s" : Math.floor(seconds / 60) + "m " + String(seconds % 60).padStart(2, "0") + "s";
}

function clock(ms) {
  return Number.isFinite(ms) ? new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "";
}

function readSetting() {
  try {
    const value = JSON.parse(localStorage.getItem("codex-hud-elements"));
    return value && typeof value === "object" ? value : {};
  }
  catch { return {}; }
}

function skillPlugin(path) {
  const matched = path.match(/\/plugins\/cache\/([^/]+)\/([^/]+)\//);
  return matched ? matched[2] + "@" + matched[1] : null;
}

if (!root) {
  root = element("section");
  window.__cbtHudRoot = root;
  root.id = id;
  root.dataset.struct = structure;
  root.setAttribute("aria-label", "Codex HUD");

  const style = element("style", "", `
    #cbt-overlay { box-sizing:border-box; display:block; padding:3px 0 2px; min-width:0; flex:none; width:100%;
      font:inherit; color:var(--color-token-text-primary, CanvasText); font-size:12px; line-height:1.45; }
    #cbt-overlay [hidden] { display:none !important; }
    #cbt-overlay .hud-bar { display:flex; align-items:center; min-width:0; flex-wrap:wrap; gap:3px 11px;
      min-height:26px; padding:0 8px; color:var(--color-token-text-secondary, GrayText); }
    #cbt-overlay .hud-run { display:inline-flex; gap:6px; align-items:center; font-weight:560; }
    #cbt-overlay .hud-glyph { display:flex; justify-content:center; align-items:center; width:12px; height:12px; }
    #cbt-overlay .hud-glyph::before { content:""; display:block; box-sizing:border-box; width:5px; height:5px; border-radius:50%;
      background:currentColor; opacity:.6; }
    #cbt-overlay[data-working="true"] .hud-run { color:var(--color-token-text-link-foreground, LinkText); }
    #cbt-overlay[data-working="true"] .hud-glyph::before { width:11px; height:11px; background:transparent;
      border:1.5px solid currentColor; border-inline-end-color:transparent; animation:cbt-hud-orbit .74s linear infinite; opacity:1; }
    @keyframes cbt-hud-orbit { to { transform:rotate(360deg) } }
    @media (prefers-reduced-motion:reduce) { #cbt-overlay .hud-glyph::before { animation:none !important; } }
    #cbt-overlay .hud-metric { display:inline-flex; gap:4px; align-items:center; white-space:nowrap; font-variant-numeric:tabular-nums; }
    #cbt-overlay .hud-meter { width:35px; height:5px; accent-color:var(--color-token-text-link-foreground, LinkText); }
    #cbt-overlay .hud-repo { min-width:0; max-width:150px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    #cbt-overlay .hud-button { display:inline-flex; align-items:center; justify-content:center; gap:4px; padding:2px 6px;
      min-height:22px; border:1px solid transparent; border-radius:5px; background:transparent; color:inherit;
      font:inherit; cursor:pointer; }
    #cbt-overlay .hud-button:hover, #cbt-overlay .hud-button[aria-pressed="true"] {
      background:var(--color-token-bg-tertiary, ButtonFace); color:var(--color-token-text-primary, CanvasText); }
    #cbt-overlay :is(button,summary,input):focus-visible { outline:2px solid var(--color-token-text-link-foreground, LinkText); outline-offset:1px; }
    #cbt-overlay .hud-open { margin-inline-start:auto; }
    #cbt-overlay .hud-panel { border:1px solid var(--color-token-border-default, ButtonBorder);
      border-radius:10px; margin:3px 0 4px; background:var(--color-token-bg-secondary, Canvas); }
    #cbt-overlay .hud-tabs { display:flex; flex-wrap:wrap; align-items:center; gap:3px; padding:5px 6px;
      border-bottom:1px solid var(--color-token-border-light, ButtonBorder); }
    #cbt-overlay .hud-body { padding:5px 8px; max-height:min(30vh,260px); overflow:auto; overscroll-behavior:contain; }
    #cbt-overlay .hud-row { display:flex; align-items:baseline; justify-content:space-between; gap:8px; padding:4px 0; }
    #cbt-overlay .hud-row > :first-child { min-width:0; overflow-wrap:anywhere; }
    #cbt-overlay .hud-muted { color:var(--color-token-text-secondary, GrayText); font-size:11px; }
    #cbt-overlay .hud-group { padding:5px 0; border-bottom:1px solid var(--color-token-border-light, ButtonBorder); }
    #cbt-overlay .hud-group:last-child { border-bottom:0; }
    #cbt-overlay .hud-heading { margin:4px 0; font-size:12px; font-weight:620; }
    #cbt-overlay summary { cursor:pointer; overflow-wrap:anywhere; }
    #cbt-overlay .hud-detail { padding:4px 0 4px 12px; }
    #cbt-overlay .hud-code { margin:4px 0 0; padding:6px; max-height:180px; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere;
      font:11px/1.45 ui-monospace,Menlo,monospace; background:var(--color-token-bg-tertiary, ButtonFace); border-radius:5px; }
    #cbt-overlay .hud-setting { display:flex; align-items:center; gap:8px; padding:3px 0; }
    #cbt-overlay .hud-note { width:100%; min-width:0; color:inherit; background:var(--color-token-bg-primary, Canvas);
      border:1px solid var(--color-token-border-default, ButtonBorder); border-radius:5px; padding:3px 5px; font:inherit; }
  `);
  const bar = element("div", "hud-bar");
  const run = element("span", "hud-run");
  const glyph = element("span", "hud-glyph");
  glyph.setAttribute("aria-hidden", "true");
  const status = element("span", "", "Ready");
  status.setAttribute("role", "status");
  run.append(glyph, status);
  const timer = element("span", "hud-metric");
  const tokenCount = element("span", "hud-metric");
  const context = element("span", "hud-metric");
  const meter = element("progress", "hud-meter");
  meter.max = 100;
  meter.setAttribute("aria-label", "Context usage");
  const contextText = element("span");
  context.append(meter, contextText);
  const quota = element("span", "hud-metric");
  const repo = element("span", "hud-repo");
  const open = button("Inspect ▾", "hud-button hud-open");
  open.setAttribute("aria-controls", "cbt-inspector");
  open.setAttribute("aria-expanded", "false");
  bar.append(run, timer, tokenCount, context, quota, repo, open);
  const panel = element("div", "hud-panel");
  panel.id = "cbt-inspector";
  panel.hidden = true;
  const tabs = element("div", "hud-tabs");
  const body = element("div", "hud-body");
  panel.append(tabs, body);
  root.append(style, bar, panel);

  const settings = readSetting();
  const options = [
    ["status", "Working indicator"], ["timer", "Elapsed time"], ["tokens", "Token consumption"],
    ["context", "Context meter"], ["quota5h", "5-hour quota"], ["quotaWeek", "Weekly quota"],
    ["branch", "Git branch"], ["worktree", "Worktree"],
    ["terminal", "Terminal output"], ["activity", "Execution activity"], ["plugins", "Plugins and skills"],
    ["agents", "Subagents"], ["notes", "Notes"],
  ];
  const sections = [
    ["activity", "Activity"], ["terminal", "Terminal"], ["plugins", "Plugins & skills"], ["agents", "Subagents"],
    ["notes", "Notes"], ["settings", "Settings"],
  ];
  const tabButtons = new Map();
  let selected = "activity";
  let model = {};
  let composer;
  let footer;
  let timerHandle;
  let seenRunning;
  let displayedActive = false;
  let nextFrame;
  let renderedPanel = "";

  const enabled = key => settings[key] !== false;
  const noteOperation = payload => {
    if (model.noteKey && typeof window.cbtNote === "function") {
      window.cbtNote(JSON.stringify({ ...payload, key: model.noteKey }));
    }
  };

  function row(label, value) {
    const node = element("div", "hud-row");
    node.append(element("span", "", label), element("span", "hud-muted", value));
    return node;
  }

  function hint(text) { return element("p", "hud-muted", text); }

  function logPanel(kind, expanded) {
    const events = model.activity?.events ?? [];
    const shown = kind === "terminal" ? events.filter(event => event.kind === "Shell") : events;
    if (kind === "terminal") body.append(hint("Output updates when Codex records it."));
    if (!shown.length) {
      body.append(hint(kind === "terminal" ? "No shell commands recorded for this chat." : "No execution events recorded for this chat."));
      return;
    }
    for (const event of shown.slice().reverse()) {
      const metadata = [clock(event.time), event.status, elapsed(event.durationMs),
        Number.isInteger(event.exitCode) ? "exit " + event.exitCode : ""].filter(Boolean).join(" · ");
      const label = (kind === "terminal" ? "" : event.kind + " · ") + event.label;
      const entry = element("div", "hud-group");
      if (event.output && (kind === "terminal" || enabled("terminal"))) {
        const detail = element("details");
        detail.dataset.event = event.id ?? (metadata + label);
        detail.open = expanded.has(detail.dataset.event);
        detail.append(element("summary", "", label), element("div", "hud-muted hud-detail", metadata),
          element("pre", "hud-code", event.output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")));
        entry.append(detail);
      } else entry.append(row(label, metadata));
      body.append(entry);
    }
  }

  function pluginsPanel() {
    const activities = model.activity ?? {};
    const available = new Set((activities.availableSkills ?? []).map(skillPlugin).filter(Boolean));
    const disabled = new Set(activities.disabledPlugins ?? []);
    const uses = new Map((activities.pluginUses ?? []).map(item => [item.id, item]));
    const pending = new Set((activities.pending ?? []).map(item => item.pluginId).filter(Boolean));
    const names = new Map((model.plugins ?? []).map(plugin => [plugin.id, plugin]));
    for (const id of new Set([...available, ...uses.keys(), ...pending])) {
      if (!names.has(id)) names.set(id, { id, name: id.split("@")[0], enabled: null });
    }
    const skillUses = activities.skillUses ?? [];
    if (!names.size) body.append(hint("No local plugin inventory available."));
    else {
      body.append(hint("Activity reflects recorded events in this chat. A skill file read is shown separately from an explicit invocation."));
      const entries = [...names.values()].sort((a, b) =>
        Number(pending.has(b.id)) - Number(pending.has(a.id)) || Number(uses.has(b.id)) - Number(uses.has(a.id)) || a.name.localeCompare(b.name));
      for (const plugin of entries) {
        const use = uses.get(plugin.id);
        const state = disabled.has(plugin.id) ? "Disabled in this turn"
          : plugin.enabled === false ? "Disabled"
          : plugin.enabled === true ? "Enabled locally"
          : available.has(plugin.id) ? "Available in this chat"
          : plugin.cached ? "Installed cache · enablement unknown" : "Observed in this chat";
        const activity = pending.has(plugin.id) ? "Running"
          : use ? [use.calls && use.calls + " calls", use.invocations && use.invocations + " invocations",
            use.reads && use.reads + " skill reads"].filter(Boolean).join(" · ")
          : "No activity observed";
        const detail = element("details", "hud-group");
        detail.dataset.event = "plugin:" + plugin.id;
        detail.open = root.__hudExpanded.has(detail.dataset.event);
        detail.append(element("summary", "", plugin.name + " · " + activity),
          element("div", "hud-muted hud-detail", [state, plugin.version].filter(Boolean).join(" · ")));
        const records = new Map(skillUses.filter(skill => skill.pluginId === plugin.id).map(skill => [skill.name, skill]));
        for (const name of plugin.skills ?? []) if (!records.has(name)) records.set(name, null);
        for (const [name, skill] of records) {
          const detailText = skill ? [
            skill.reads && skill.reads + " reads", skill.invocations && skill.invocations + " invocations",
            skill.lastAt && clock(skill.lastAt), elapsed(skill.durationMs),
          ].filter(Boolean).join(" · ") : "No activity observed";
          detail.append(row(name, detailText));
        }
        body.append(detail);
      }
    }
    const local = skillUses.filter(skill => !skill.pluginId);
    if (local.length) {
      body.append(element("h3", "hud-heading", "Local skills"));
      for (const skill of local) body.append(row(skill.name,
        [skill.reads && skill.reads + " reads", skill.invocations && skill.invocations + " invocations", elapsed(skill.durationMs)].filter(Boolean).join(" · ")));
    }
  }

  function agentPanel() {
    const agents = model.agents ?? [];
    if (!agents.length) body.append(hint("No subagents are recorded for this chat."));
    for (const agent of agents) {
      const name = agent.name || agent.role || "Subagent " + agent.id.slice(0, 8);
      const state = agent.working ? "Last recorded running"
        : Number.isFinite(agent.lastDurationMs) ? "Last turn ended · " + elapsed(agent.lastDurationMs)
        : agent.status === "open" ? "Spawn recorded" : agent.status;
      body.append(row(name, state));
    }
  }

  function notesPanel() {
    if (!model.noteKey) { body.append(hint("Open a saved chat to add notes.")); return; }
    for (const note of model.notes ?? []) {
      const line = element("div", "hud-row");
      const done = element("input");
      done.type = "checkbox";
      done.checked = note.done;
      done.setAttribute("aria-label", "Mark note done");
      done.addEventListener("change", () => noteOperation({ op: "update", id: note.id, done: done.checked }));
      const text = element("input", "hud-note");
      text.value = note.text;
      text.maxLength = 500;
      text.setAttribute("aria-label", "Note");
      text.addEventListener("change", () => noteOperation({ op: "update", id: note.id, text: text.value }));
      const del = button("Remove", "hud-button");
      del.addEventListener("click", () => noteOperation({ op: "remove", id: note.id }));
      line.append(done, text, del);
      body.append(line);
    }
    const noteForm = element("form", "hud-row");
    const note = element("input", "hud-note");
    note.placeholder = "New note";
    note.setAttribute("aria-label", "New note");
    note.maxLength = 500;
    const add = button("Add", "hud-button");
    add.type = "submit";
    noteForm.append(note, add);
    noteForm.addEventListener("submit", event => {
      event.preventDefault();
      if (!note.value.trim()) return;
      noteOperation({ op: "add", text: note.value.trim() });
      note.value = "";
    });
    body.append(noteForm);
  }

  function settingsPanel() {
    for (const [key, label] of options) {
      const line = element("label", "hud-setting");
      const toggle = element("input");
      toggle.type = "checkbox";
      toggle.checked = enabled(key);
      toggle.addEventListener("change", () => {
        settings[key] = toggle.checked;
        try { localStorage.setItem("codex-hud-elements", JSON.stringify(settings)); } catch { /* session setting still applies */ }
        updateTabs();
        renderBar();
      });
      line.append(toggle, document.createTextNode(label));
      body.append(line);
    }
  }

  function updateTabs() {
    if (selected !== "settings" && !enabled(selected)) selected = "settings";
    for (const [key, control] of tabButtons) {
      control.hidden = key !== "settings" && !enabled(key);
      control.setAttribute("aria-pressed", String(key === selected));
    }
  }

  function renderPanel() {
    if (panel.hidden || selected === "settings" && renderedPanel === "settings") return;
    let content;
    switch (selected) {
      case "activity": case "terminal": content = model.activity; break;
      case "plugins": content = [model.plugins, model.activity?.skillUses, model.activity?.pluginUses,
        model.activity?.availableSkills, model.activity?.disabledPlugins, model.activity?.pending]; break;
      case "agents": content = model.agents; break;
      case "notes": content = [model.noteKey, model.notes]; break;
      default: content = null;
    }
    const signature = selected === "settings" ? "settings" : JSON.stringify([selected, model.noteKey, content, model.historyLimited]);
    if (signature === renderedPanel) return;
    if (selected === "notes" && body.contains(document.activeElement) && document.activeElement.tagName === "INPUT"
        && renderedPanel.startsWith('["notes"')) return;
    renderedPanel = signature;
    root.__hudExpanded = new Set([...body.querySelectorAll("details[open]")].map(item => item.dataset.event));
    body.replaceChildren();
    if (selected === "activity" || selected === "terminal") logPanel(selected, root.__hudExpanded);
    else if (selected === "plugins") pluginsPanel();
    else if (selected === "agents") agentPanel();
    else if (selected === "notes") notesPanel();
    else settingsPanel();
    if (model.historyLimited && ["activity", "terminal", "plugins"].includes(selected)) {
      body.append(hint("Activity counts cover recent records from this session log."));
    }
  }
  body.addEventListener("focusout", () => requestAnimationFrame(renderPanel));

  for (const [key, label] of sections) {
    const control = button(label, "hud-button");
    control.addEventListener("click", () => { selected = key; updateTabs(); renderPanel(); });
    tabButtons.set(key, control);
    tabs.append(control);
  }
  function setOpen(expanded) {
    panel.hidden = !expanded;
    open.textContent = expanded ? "Inspect ▴" : "Inspect ▾";
    open.setAttribute("aria-expanded", String(expanded));
    if (expanded) { updateTabs(); renderPanel(); }
  }
  open.addEventListener("click", () => setOpen(panel.hidden));
  root.addEventListener("keydown", event => {
    if (event.key === "Escape" && !panel.hidden) {
      event.stopPropagation();
      setOpen(false);
      open.focus();
    }
  });

  function renderBar() {
    const activity = model.activity;
    const active = Boolean(activity?.working) || Boolean(footer?.querySelector(
      'button[aria-label="Stop"], button[aria-label="Stop generation"]'
    ));
    if (active && !displayedActive) seenRunning = Date.now();
    root.dataset.working = String(active);
    displayedActive = active;
    const pending = active ? activity?.pending?.at(-1) : null;
    const label = pending?.label ? pending.label.replace(/^.*__/, "") : "";
    const state = active ? label ? "Working · " + label : "Working" : "Ready";
    if (status.textContent !== state) status.textContent = state;
    run.hidden = !enabled("status");
    const time = active ? Date.now() - (activity?.working?.startedAt ?? seenRunning) : activity?.lastDurationMs;
    timer.textContent = elapsed(time);
    timer.hidden = !enabled("timer") || !timer.textContent;
    tokenCount.hidden = !enabled("tokens") || !Number.isFinite(model.tokens?.cumulative);
    tokenCount.textContent = tokenCount.hidden ? "" : new Intl.NumberFormat(undefined, { notation: "compact" }).format(model.tokens.cumulative) + " tokens";
    context.hidden = !enabled("context") || !Number.isFinite(model.tokens?.pct);
    if (!context.hidden) {
      meter.value = model.tokens.pct;
      contextText.textContent = "Ctx " + model.tokens.pct + "%";
      context.title = model.tokens.used.toLocaleString() + " / " + model.tokens.window.toLocaleString() + " context tokens";
    }
    const windows = model.accountUsage?.limits ?? [];
    quota.textContent = [300, 10080].map((minutes, index) => {
      if (!enabled(index ? "quotaWeek" : "quota5h")) return null;
      const sample = windows.find(window => window.winMin === minutes);
      return sample ? (index ? "1w " : "5h ") + Math.max(0, Math.round(100 - sample.pct)) + "%" : null;
    }).filter(Boolean).join(" · ");
    quota.title = model.accountUsage?.ts ? "Quota recorded " + new Date(model.accountUsage.ts).toLocaleString() : "";
    quota.hidden = !quota.textContent;
    repo.textContent = [enabled("branch") && model.branch !== "unavailable" ? model.branch : null,
      enabled("worktree") ? model.worktree : null].filter(Boolean).join(" · ");
    repo.title = [model.branch, model.worktreePath].filter(Boolean).join(" · ");
    repo.hidden = !repo.textContent;
    if (active && !timerHandle) timerHandle = setInterval(renderBar, 500);
    if (!active && timerHandle) { clearInterval(timerHandle); timerHandle = null; }
  }

  const observe = new MutationObserver(changes => {
    if (nextFrame || !changes.some(change => !root.contains(change.target))) return;
    nextFrame = requestAnimationFrame(() => { nextFrame = null; mount(); });
  });
  let observeTarget;
  function mount() {
    const replacement = document.getElementById(id);
    if (replacement && replacement !== root) {
      root.__hud.dispose();
      return;
    }
    const footers = document.querySelectorAll(footerSelector);
    footer = [...footers].find(candidate => candidate.getClientRects().length &&
      candidate.querySelector(composerSelector)?.getClientRects().length);
    composer = footer?.querySelector(composerSelector);
    if (composer && composer.nextElementSibling !== root) composer.after(root);
    if (!composer && root.isConnected) root.remove();
    const target = footer ?? document.body;
    if (target && target !== observeTarget) {
      observe.disconnect();
      observeTarget = target;
      observe.observe(target, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-label"] });
    }
    renderBar();
  }
  root.__hud = {
    dispose() {
      observe.disconnect();
      clearInterval(timerHandle);
      cancelAnimationFrame(nextFrame);
      root.remove();
      if (window.__cbtHudRoot === root) delete window.__cbtHudRoot;
    },
    paint(next) {
      if (model.noteKey !== next.noteKey) {
        body.replaceChildren();
        renderedPanel = "";
      }
      model = next;
      mount();
      renderPanel();
      return { attached: root.isConnected && root.previousElementSibling === composer,
        working: displayedActive, activity: model.activity?.events?.length ?? 0,
        shells: model.activity?.events?.filter(event => event.kind === "Shell").length ?? 0,
        files: model.activity?.events?.filter(event => event.kind === "File").length ?? 0,
        skills: model.activity?.skillUses?.length ?? 0, agents: model.agents?.length ?? 0,
        plugins: model.plugins?.length ?? 0, motion: !motionLabel.matches,
        spinner: root.isConnected ? getComputedStyle(glyph, "::before").animationName !== "none" : false,
        totals: !tokenCount.hidden, context: !context.hidden, quotas: !quota.hidden };
    },
  };
}
return root.__hud.paint(view ?? {});
