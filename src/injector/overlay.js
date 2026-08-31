// Renderer payload for the CDP injector. The daemon wraps this file's content
// as `(function(view){ …this file… })(DATA)` and evaluates it on a timer, so
// everything here must be idempotent. It builds its own overlay element and
// touches nothing of the host UI — no Codex DOM selectors, update-proof.
// `view` is the single active session (or null). Values are set via
// textContent only, never innerHTML.

const ID = "cbt-overlay";
const STRUCT = "28"; // bump when the inner DOM structure changes, to force a rebuild
const C = { bg: "#161d2b", fg: "#e8ebf0", muted: "#8b93a3", border: "#273246", accent: "#4b8bff", ok: "#22c55e", warn: "#f59e0b", err: "#ef4444" };

let root = document.getElementById(ID);
if (root && root.dataset.struct !== STRUCT) { root.remove(); root = null; } // stale structure from an older payload
// Sweep ALL orphaned satellite elements (tooltip, mini icon) from older
// payloads — they live outside the panel and nothing controls them anymore, so
// a leftover tip would sit on screen forever. querySelectorAll (not
// getElementById) because historical rebuilds could stack several duplicates.
for (const el of document.querySelectorAll("#cbt-tip, #cbt-mini")) {
  if (el.dataset.struct !== STRUCT) el.remove();
}
if (!root) {
  root = document.createElement("div");
  root.id = ID;
  root.dataset.struct = STRUCT;
  root.style.cssText = [
    "position:fixed", "right:16px", "bottom:16px", "z-index:2147483646",
    "width:320px", "background:" + C.bg + "f2", "color:" + C.fg,
    "border:1px solid " + C.border, "border-radius:12px",
    "font:13px/1.45 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif",
    "box-shadow:0 10px 30px rgba(0,0,0,.5)", "backdrop-filter:blur(8px)",
    "user-select:none", "overflow:hidden",
  ].join(";");

  // Initial position: top-left of the conversation detail pane (just right of
  // the sidebar). Falls back to the bottom-right default from the cssText
  // above if no sidebar is found. Only seeds where the card first appears —
  // it stays fully draggable. seedLeft is reused for the minimized icon.
  let seedLeft = 16;
  try {
    const sb = document.querySelector("aside, nav, [role=\"navigation\"]");
    const sbRight = sb ? sb.getBoundingClientRect().right : 0;
    seedLeft = Math.max(16, Math.round(sbRight) + 16);
    root.style.left = seedLeft + "px";
    root.style.top = "16px";
    root.style.right = "auto"; root.style.bottom = "auto";
  } catch { /* keep the bottom-right default */ }

  const mkRow = (cls) => {
    const r = document.createElement("div");
    r.className = cls;
    r.style.cssText = "display:flex;align-items:center;gap:10px;padding:11px 14px;border-top:1px solid " + C.border;
    return r;
  };
  const icon = (d) => {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("width", "16"); s.setAttribute("height", "16"); s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("fill", "none"); s.setAttribute("stroke", C.muted); s.setAttribute("stroke-width", "2");
    s.setAttribute("stroke-linecap", "round"); s.setAttribute("stroke-linejoin", "round");
    s.style.flex = "none"; s.innerHTML = d; return s;
  };
  const label = (t) => { const e = document.createElement("span"); e.textContent = t; e.style.cssText = "color:" + C.muted + ";flex:none"; return e; };
  const value = (id, mono) => {
    const e = document.createElement("span"); e.id = id;
    e.style.cssText = "margin-left:auto;text-align:right;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"
      + (mono ? "font-family:ui-monospace,Menlo,monospace;font-size:12px" : "");
    e.textContent = "—"; return e;
  };

  // header
  const header = document.createElement("div");
  header.style.cssText = "display:flex;align-items:center;gap:8px;padding:12px 14px;cursor:grab";
  // The status dot doubles as a discreet manual-refresh button: click → the
  // daemon clears its git snapshot cache and repaints immediately.
  const dot = document.createElement("span"); dot.id = "cbt-dot";
  dot.style.cssText = "width:8px;height:8px;border-radius:50%;background:" + C.ok + ";flex:none;cursor:pointer;transition:transform .18s ease";
  dot.setAttribute("data-tip", "Refresh");
  dot.addEventListener("click", () => {
    try { if (typeof window.cbtNotify === "function") window.cbtNotify("cbt:refresh"); } catch (e) { /* daemon gone */ }
    dot.style.transform = "scale(1.7)"; // pulse as feedback
    setTimeout(() => { dot.style.transform = ""; }, 220);
  });
  const title = document.createElement("span"); title.id = "cbt-title";
  title.textContent = "Session"; title.style.cssText = "font-weight:600;font-size:14px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
  // minimize (no close: the card collapses into a corner icon instead)
  const minBtn = document.createElement("span"); minBtn.id = "cbt-min";
  minBtn.setAttribute("data-tip", "Minimize");
  minBtn.style.cssText = "flex:none;cursor:pointer;color:" + C.muted + ";display:flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:6px;transition:background .12s,color .12s";
  minBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" style="width:12px;height:12px;pointer-events:none"><line x1="5" y1="12" x2="19" y2="12"/></svg>';
  header.append(dot, title, minBtn);

  // git worktree row
  const rWt = mkRow("");
  const wtVal = value("cbt-wt", true);
  const kind = document.createElement("span"); kind.id = "cbt-kind";
  kind.style.cssText = "flex:none;margin-left:6px;padding:1px 6px;border-radius:5px;font-size:10px;font-family:-apple-system,sans-serif;border:1px solid " + C.border + ";color:" + C.muted + ";display:none";
  rWt.append(icon('<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>'), label("Worktree"), wtVal, kind);

  // branch row
  const rBr = mkRow("");
  const brVal = value("cbt-branch", true);
  const detach = document.createElement("span"); detach.id = "cbt-detach";
  detach.textContent = "!";
  detach.style.cssText = "flex:none;margin-left:6px;width:14px;height:14px;border-radius:50%;background:" + C.warn + ";color:" + C.bg + ";font-size:10px;font-weight:700;line-height:14px;text-align:center;display:none";
  const dirty = document.createElement("span"); dirty.id = "cbt-dirty";
  dirty.style.cssText = "width:7px;height:7px;border-radius:50%;background:" + C.warn + ";flex:none;margin-left:6px;display:none";
  rBr.append(icon('<line x1="6" x2="6" y1="3" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>'), label("Git Branch"), brVal, detach, dirty);

  // context-usage row (hidden until the rollout tail has seen a token_count)
  const rCtx = mkRow("");
  rCtx.id = "cbt-ctx-row";
  rCtx.style.display = "none";
  rCtx.append(icon('<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>'), label("Context"), value("cbt-ctx", true));

  // account usage row (hidden until any thread has reported rate limits)
  const rUsage = mkRow("");
  rUsage.id = "cbt-usage-row";
  rUsage.style.display = "none";
  rUsage.append(icon('<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>'), label("Usage Left"), value("cbt-usage", true));


  // sticky-notes (per-conversation todos) — header row + note-card list
  const nHead = mkRow("");
  nHead.id = "cbt-notes-head";
  nHead.style.padding = "10px 14px 4px";
  const nCount = document.createElement("span");
  nCount.id = "cbt-note-count";
  nCount.style.cssText = "flex:none;margin-left:2px;padding:1px 7px;border-radius:999px;background:#1e2637;color:" + C.muted + ";font-size:10px;line-height:1.5";
  const nAdd = document.createElement("span");
  nAdd.id = "cbt-note-add";
  nAdd.textContent = "+";
  nAdd.setAttribute("data-tip", "Add note");
  nAdd.style.cssText = "margin-left:auto;flex:none;cursor:pointer;color:" + C.muted + ";border-radius:6px;width:22px;height:22px;line-height:21px;text-align:center;font-size:16px;font-weight:400;transition:background .12s,color .12s";
  nHead.append(icon('<path d="M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11l5-5V5a2 2 0 0 0-2-2Z"/><path d="M15 21v-4a2 2 0 0 1 2-2h4"/>'), label("Notes"), nCount, nAdd);
  const nList = document.createElement("div");
  nList.id = "cbt-notes";
  nList.style.cssText = "display:none;flex-direction:column;gap:6px;padding:6px 10px 12px;max-height:220px;overflow-y:auto";

  // hover/placeholder/scrollbar styling that inline styles can't express
  const style = document.createElement("style");
  style.id = "cbt-style";
  style.textContent = [
    "#cbt-notes .cbt-note{transition:border-color .12s,background .12s,opacity .12s}",
    "#cbt-notes .cbt-note:hover{border-color:#31405c;background:#1e2739}",
    "#cbt-notes .cbt-nt-del,#cbt-notes .cbt-nt-cp{opacity:0;transition:opacity .12s,color .12s}",
    "#cbt-notes .cbt-note:hover .cbt-nt-del,#cbt-notes .cbt-note:hover .cbt-nt-cp{opacity:1}",
    "#cbt-notes .cbt-nt-del:hover{color:" + C.err + "!important}",
    "#cbt-notes .cbt-nt-cp:hover{color:" + C.accent + "!important}",
    "#cbt-notes .cbt-nt-toggle{transition:border-color .12s,background .12s}",
    '#cbt-notes .cbt-nt-toggle:not([data-done="1"]):hover{border-color:' + C.accent + "}",
    "#cbt-note-add:hover{background:#232d42;color:" + C.fg + "}",
    "#cbt-min:hover{background:#232d42;color:" + C.fg + "}",
    "#cbt-notes .cbt-nt-text:empty:before{content:attr(data-ph);color:#5c6575}",
    "#cbt-notes::-webkit-scrollbar{width:6px}",
    "#cbt-notes::-webkit-scrollbar-thumb{background:" + C.border + ";border-radius:3px}",
  ].join("\n");

  root.append(style, header, rCtx, rUsage, rWt, rBr, nHead, nList); // Context, then account Usage, under the title
  document.documentElement.appendChild(root);

  // --- sticky-note interactions (delegated once; ops go to the daemon via the
  // CDP binding window.cbtNote and come back as a repaint with fresh view.notes)
  const sendNote = (payload) => {
    try {
      if (typeof window.cbtNote === "function") { window.cbtNote(JSON.stringify(payload)); return true; }
    } catch (e) { /* binding gone (daemon stopped) */ }
    return false;
  };
  const startEdit = (tx) => {
    tx.dataset.orig = tx.textContent;
    tx.setAttribute("contenteditable", "plaintext-only");
    tx.focus();
    const sel = window.getSelection(); const rg = document.createRange();
    rg.selectNodeContents(tx); rg.collapse(false); sel.removeAllRanges(); sel.addRange(rg);
  };
  const endEdit = (tx, commit) => {
    const el = tx.closest(".cbt-note");
    const key = root.dataset.noteKey;
    tx.removeAttribute("contenteditable");
    const text = (tx.textContent || "").trim();
    if (el.dataset.draft) {
      el.remove(); // the daemon repaint brings the persisted note back
      if (commit && text && key) sendNote({ op: "add", key, text });
    } else if (!commit || !text) {
      tx.textContent = tx.dataset.orig || ""; // cancelled or emptied → revert
    } else if (text !== tx.dataset.orig && key) {
      sendNote({ op: "update", key, id: el.dataset.nid, text });
    }
  };
  // svg markup for the copy button's transient "copied" feedback (static string, no user data)
  const CP_OK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="' + C.ok + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" style="width:12px;height:12px;pointer-events:none"><polyline points="20 6 9 17 4 12"/></svg>';
  const copyText = (t) => {
    // legacy fallback: hidden textarea + execCommand — used when the async
    // clipboard API is missing OR rejects (e.g. transient focus loss)
    const legacy = () => new Promise((res, rej) => {
      const ta = document.createElement("textarea");
      ta.value = t; ta.style.cssText = "position:fixed;opacity:0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy") ? res() : rej(new Error("copy failed")); } finally { ta.remove(); }
    });
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t).catch(legacy);
    return legacy();
  };
  // click-to-copy on the Worktree / Git Branch values. What to copy is fed by
  // the update pass via dataset.copy (full path for the worktree, bare branch
  // name); empty means nothing copyable right now. Feedback: green flash.
  const bindCopyValue = (el) => {
    el.style.cursor = "pointer";
    el.addEventListener("click", () => {
      const t = el.dataset.copy;
      if (!t) return;
      copyText(t).then(() => {
        el.style.color = C.ok;
        setTimeout(() => { el.style.color = ""; }, 700);
      }).catch(() => {});
    });
  };
  bindCopyValue(wtVal);
  bindCopyValue(brVal);

  nList.addEventListener("click", (e) => {
    const key = root.dataset.noteKey;
    const el = e.target.closest(".cbt-note");
    if (!el) return;
    const cp = e.target.closest(".cbt-nt-cp");
    if (cp) {
      if (cp.dataset.busy) return;
      const text = (el.querySelector(".cbt-nt-text").textContent || "").trim();
      if (!text) return;
      copyText(text).then(() => {
        cp.dataset.busy = "1";
        const orig = cp.innerHTML;
        cp.innerHTML = CP_OK_SVG; // brief green check as feedback
        setTimeout(() => { cp.innerHTML = orig; delete cp.dataset.busy; }, 900);
      }).catch(() => {});
      return;
    }
    if (e.target.classList.contains("cbt-nt-del")) {
      if (el.dataset.draft) el.remove();
      else if (key) sendNote({ op: "remove", key, id: el.dataset.nid });
      return;
    }
    if (e.target.classList.contains("cbt-nt-toggle") && !el.dataset.draft) {
      if (key) sendNote({ op: "update", key, id: el.dataset.nid, done: e.target.dataset.done !== "1" });
      return;
    }
    const tx = e.target.closest(".cbt-nt-text");
    if (tx && !tx.isContentEditable) startEdit(tx);
  });
  nList.addEventListener("keydown", (e) => {
    const tx = e.target.closest && e.target.closest(".cbt-nt-text");
    if (!tx || !tx.isContentEditable) return;
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); tx.blur(); } // blur → focusout commits
    else if (e.key === "Escape") { e.preventDefault(); endEdit(tx, false); }
    e.stopPropagation(); // keep keystrokes out of Codex's own shortcuts
  });
  nList.addEventListener("focusin", (e) => {
    if (e.target.closest(".cbt-nt-text")) root.dataset.editing = "1"; // pause list re-render while typing
  });
  nList.addEventListener("focusout", (e) => {
    root.dataset.editing = "";
    const tx = e.target.closest && e.target.closest(".cbt-nt-text");
    if (tx && tx.isContentEditable) endEdit(tx, true);
  });
  nAdd.addEventListener("click", () => {
    if (!root.dataset.noteKey) return;
    let draft = nList.querySelector('[data-draft="1"]');
    if (!draft) {
      draft = root.__cbtBuildNote({ draft: true });
      nList.prepend(draft);
      nList.style.display = "flex";
    }
    startEdit(draft.querySelector(".cbt-nt-text"));
  });

  // Custom tooltip: native title= has a ~1s delay and can't be styled. This one
  // appears instantly. Rows opt in via data-tip; the tip lives outside the
  // overflow-hidden panel so it isn't clipped.
  const tip = document.createElement("div");
  tip.id = "cbt-tip";
  tip.dataset.struct = STRUCT;
  tip.style.cssText = [
    "position:fixed", "z-index:2147483647", "max-width:380px", "padding:5px 9px",
    "border-radius:6px", "background:#0b1120", "color:" + C.fg, "border:1px solid " + C.border,
    "font:11px/1.4 ui-monospace,Menlo,monospace", "word-break:break-all", "pointer-events:none",
    "box-shadow:0 6px 18px rgba(0,0,0,.5)", "display:none",
  ].join(";");
  document.documentElement.appendChild(tip);
  root.addEventListener("mouseover", (e) => {
    const el = e.target.closest("[data-tip]");
    const text = el && el.getAttribute("data-tip");
    if (!text) { tip.style.display = "none"; return; }
    tip.textContent = text;
    tip.style.display = "block";
    const r = el.getBoundingClientRect();
    const tr = tip.getBoundingClientRect();
    let top = r.top - tr.height - 6;
    if (top < 4) top = r.bottom + 6;
    let left = Math.min(r.right - tr.width, window.innerWidth - tr.width - 4);
    tip.style.top = Math.max(4, top) + "px";
    tip.style.left = Math.max(4, left) + "px";
  });
  root.addEventListener("mouseout", (e) => {
    const to = e.relatedTarget;
    if (!to || !to.closest || !to.closest("[data-tip]")) tip.style.display = "none";
  });
  // Belt-and-braces hiding: a fast exit or a re-render that replaces the
  // hovered node can eat the mouseout above, leaving the tip stuck on screen.
  const hideTip = () => { tip.style.display = "none"; };
  root.addEventListener("mouseleave", hideTip); // fires reliably when the pointer exits the panel
  window.addEventListener("mousedown", hideTip, true); // any click (drag start, copy, minimize) clears it

  // Drag to reposition. Smoothness matters here: moving via left/top forces
  // layout + repaint per mousemove, and the panel's backdrop-filter re-samples
  // the blur every frame. So during a drag we (1) move with translate3d only
  // (compositor-side), (2) coalesce moves into requestAnimationFrame so style
  // writes match display frames, (3) promote a layer via will-change, and
  // (4) pause the backdrop blur (the bg is ~95% opaque — visually negligible).
  // On release the offset is committed into left/top once and everything
  // saved is restored.
  const makeDraggable = (el, handle, canStart) => {
    const st = { moved: false };
    let sx = 0, sy = 0, ox = 0, oy = 0, dx = 0, dy = 0, active = false, raf = 0;
    let savedTransition = "", savedBlur = "";
    const apply = () => { raf = 0; el.style.transform = "translate3d(" + dx + "px," + dy + "px,0)"; };
    handle.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      if (canStart && !canStart(e)) return;
      active = true; st.moved = false;
      sx = e.clientX; sy = e.clientY; dx = 0; dy = 0;
      const r = el.getBoundingClientRect(); ox = r.left; oy = r.top;
      savedTransition = el.style.transition; savedBlur = el.style.backdropFilter;
      el.style.transition = "none";
      el.style.backdropFilter = "none";
      el.style.willChange = "transform";
      e.preventDefault();
    });
    window.addEventListener("mousemove", (e) => {
      if (!active) return;
      dx = e.clientX - sx; dy = e.clientY - sy;
      if (!st.moved && Math.abs(dx) + Math.abs(dy) > 3) st.moved = true;
      if (!raf) raf = requestAnimationFrame(apply);
    });
    window.addEventListener("mouseup", () => {
      if (!active) return;
      active = false;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      el.style.transform = "";
      el.style.left = ox + dx + "px"; el.style.top = oy + dy + "px";
      el.style.right = "auto"; el.style.bottom = "auto";
      el.style.willChange = "";
      // COMMIT the transition-less final position before restoring transition.
      // Same-frame restore would make the browser animate the transform
      // removal (mini icon has "transform .18s"), causing a settle-slide.
      el.getBoundingClientRect();
      el.style.transition = savedTransition;
      el.style.backdropFilter = savedBlur;
    });
    return st;
  };
  makeDraggable(root, header, (e) => !e.target.closest("#cbt-min") && !e.target.closest("#cbt-dot"));

  // --- minimized state: the card flies into a small corner icon --------------
  // The icon stays in the DOM even while "hidden" (opacity 0, no pointer
  // events) so its rect is always measurable as the animation target.
  const mini = document.createElement("div");
  mini.id = "cbt-mini";
  mini.dataset.struct = STRUCT;
  mini.style.cssText = [
    "position:fixed", "left:" + seedLeft + "px", "top:16px", "z-index:2147483646",
    "width:38px", "height:38px", "border-radius:50%",
    "background:" + C.bg + "f2", "border:1px solid " + C.border,
    "box-shadow:0 6px 18px rgba(0,0,0,.5)", "backdrop-filter:blur(8px)",
    "display:flex", "align-items:center", "justify-content:center",
    "cursor:pointer", "user-select:none",
    "opacity:0", "pointer-events:none", "transform:scale(.5)",
    "transition:opacity .18s ease,transform .18s ease",
  ].join(";");
  mini.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="' + C.muted + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:17px;height:17px;pointer-events:none"><path d="M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11l5-5V5a2 2 0 0 0-2-2Z"/><path d="M15 21v-4a2 2 0 0 1 2-2h4"/></svg>';
  const miniBadge = document.createElement("span");
  miniBadge.id = "cbt-mini-badge";
  miniBadge.style.cssText = "position:absolute;top:-4px;right:-4px;min-width:15px;height:15px;padding:0 3px;border-radius:999px;background:" + C.accent + ";color:#fff;font-size:9px;font-weight:600;line-height:15px;text-align:center;display:none;box-sizing:border-box";
  mini.appendChild(miniBadge);
  document.documentElement.appendChild(mini);

  const EASE = "cubic-bezier(.4,0,.2,1)";
  const deltaToMini = () => {
    const mr = mini.getBoundingClientRect();
    const rr = root.getBoundingClientRect();
    return {
      dx: mr.left + mr.width / 2 - (rr.left + rr.width / 2),
      dy: mr.top + mr.height / 2 - (rr.top + rr.height / 2),
    };
  };
  const collapse = () => {
    root.dataset.min = "1";
    const { dx, dy } = deltaToMini();
    root.style.transition = "transform .28s " + EASE + ",opacity .24s ease";
    root.style.transform = "translate(" + dx + "px," + dy + "px) scale(.06)";
    root.style.opacity = "0";
    setTimeout(() => {
      if (root.dataset.min !== "1") return; // re-expanded mid-flight
      root.style.display = "none";
      root.style.transition = ""; root.style.transform = ""; root.style.opacity = "";
      mini.style.opacity = "1"; mini.style.pointerEvents = "auto"; mini.style.transform = "scale(1)";
    }, 290);
  };
  const expand = () => {
    root.dataset.min = "";
    mini.style.opacity = "0"; mini.style.pointerEvents = "none"; mini.style.transform = "scale(.5)";
    root.style.display = "";
    const { dx, dy } = deltaToMini();
    root.style.transition = "none";
    root.style.transform = "translate(" + dx + "px," + dy + "px) scale(.06)";
    root.style.opacity = "0";
    root.getBoundingClientRect(); // reflow so the start state commits
    root.style.transition = "transform .28s " + EASE + ",opacity .24s ease";
    root.style.transform = ""; root.style.opacity = "1";
    setTimeout(() => { root.style.transition = ""; }, 300);
  };
  minBtn.addEventListener("click", collapse);

  // the icon drags too (same smooth path); a press that barely moved counts
  // as a click → expand
  const miniDrag = makeDraggable(mini, mini);
  mini.addEventListener("click", () => {
    if (miniDrag.moved) { miniDrag.moved = false; return; } // that was a drag, not a click
    expand();
  });
}

// --- update (idempotent) ---
const $ = (id) => document.getElementById(id);

// Sticky-note card builder. Reassigned on EVERY payload evaluation (the
// delegated handlers above were bound once at build time and call it through
// this expando), so cards always come from the newest payload version.
root.__cbtBuildNote = function (n) {
  const el = document.createElement("div");
  el.className = "cbt-note";
  if (n.draft) el.dataset.draft = "1"; else el.dataset.nid = n.id;
  // theme-matched card: one shade above the panel bg, hairline border; a done
  // note fades as a whole instead of shouting with color
  el.style.cssText = "display:flex;align-items:flex-start;gap:9px;padding:8px 11px;border-radius:10px;background:#1b2333;border:1px solid #232d42"
    + (n.done ? ";opacity:.55" : "");
  const tg = document.createElement("span");
  tg.className = "cbt-nt-toggle";
  tg.dataset.done = n.done ? "1" : "";
  tg.setAttribute("data-tip", n.done ? "Mark as not done" : "Mark as done");
  tg.style.cssText = "flex:none;box-sizing:border-box;width:15px;height:15px;margin-top:2.5px;border-radius:50%;cursor:pointer;position:relative;"
    + (n.done ? "border:1px solid " + C.ok + ";background:" + C.ok : "border:1.5px solid #566073;background:transparent");
  if (n.done) {
    // crisp SVG check instead of a text glyph (baseline never drifts)
    const ck = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    ck.setAttribute("viewBox", "0 0 24 24"); ck.setAttribute("fill", "none");
    ck.setAttribute("stroke", C.bg); ck.setAttribute("stroke-width", "3.5");
    ck.setAttribute("stroke-linecap", "round"); ck.setAttribute("stroke-linejoin", "round");
    ck.style.cssText = "position:absolute;inset:1px;pointer-events:none";
    ck.innerHTML = '<polyline points="20 6 9 17 4 12"/>';
    tg.appendChild(ck);
  }
  if (n.draft) tg.style.visibility = "hidden";
  const tx = document.createElement("div");
  tx.className = "cbt-nt-text";
  tx.textContent = n.text || "";
  if (n.draft) tx.dataset.ph = "Add a todo…";
  tx.style.cssText = "flex:1;min-width:0;font-size:12px;line-height:1.6;white-space:pre-wrap;word-break:break-word;cursor:text;outline:none;user-select:text;-webkit-user-select:text"
    + (n.done ? ";text-decoration:line-through;text-decoration-color:#566073;color:" + C.muted : ";color:#d7dce4");
  // action buttons: identical flex-centered 16px boxes inside one flex row, so
  // the copy icon and the × share exact vertical alignment
  const actBox = "flex:none;cursor:pointer;color:" + C.muted + ";display:flex;align-items:center;justify-content:center;width:16px;height:16px";
  const cp = document.createElement("span");
  cp.className = "cbt-nt-cp";
  cp.setAttribute("data-tip", "Copy");
  cp.style.cssText = actBox;
  // stroke=currentColor so the CSS hover color applies to the icon
  cp.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:12px;height:12px;pointer-events:none"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
  const del = document.createElement("span");
  del.className = "cbt-nt-del";
  del.textContent = "×";
  del.setAttribute("data-tip", "Delete");
  del.style.cssText = actBox + ";font-size:14px;line-height:1";
  if (n.draft) cp.style.display = "none";
  const acts = document.createElement("span");
  acts.style.cssText = "flex:none;display:flex;align-items:center;gap:2px;margin-top:1.5px";
  acts.append(cp, del);
  el.append(tg, tx, acts);
  return el;
};
// Format an epoch-ms in the VIEWER's locale, 24-hour (no AM/PM). undefined
// locale → the Codex renderer's locale, so the date follows the user's region.
function fmtWhen(ms) {
  if (!ms) return "—";
  try {
    return new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  } catch { return "—"; }
}
const fp = JSON.stringify(view);
if (root.dataset.fp !== fp) {
  root.dataset.fp = fp;
  // a re-render may replace the hovered node, so any showing tooltip is stale
  { const t = document.getElementById("cbt-tip"); if (t) t.style.display = "none"; }
  const broken = view && view.health === "broken";
  // Health badge: red dot + tooltip when conversation-tracking can't read the
  // Codex sidebar (likely a Codex update). Data may be stale/untracked.
  const dotEl = $("cbt-dot");
  dotEl.setAttribute(
    "data-tip",
    broken ? "Session tracking degraded: can't read Codex sidebar (Codex UI may have changed)" : "Refresh",
  );
  const kindEl = $("cbt-kind");
  if (!view || view.untracked) {
    const isNew = view && view.isNew;
    $("cbt-title").textContent = broken ? "Tracking unavailable" : (isNew ? "New conversation" : (view && view.untracked ? "Not tracked" : "No active session"));
    $("cbt-wt").textContent = broken ? "Codex UI changed — see injector-health.json" : (isNew ? "no worktree yet" : "—");
    $("cbt-wt").dataset.copy = "";
    kindEl.style.display = "none";
    { const r=$("cbt-wt").parentElement; if(r) r.removeAttribute("data-tip"); }
    $("cbt-branch").textContent = "—";
    $("cbt-branch").dataset.copy = "";
    $("cbt-branch").removeAttribute("data-tip");
    $("cbt-detach").style.display = "none";
    $("cbt-dirty").style.display = "none";
    dotEl.style.background = broken ? C.err : C.muted;
  } else {
    $("cbt-title").textContent = view.title || "Untitled session";
    const wt = $("cbt-wt");
    wt.textContent = view.worktree || "not bound";
    wt.dataset.copy = view.worktreePath || ""; // click copies the FULL path
    // full worktree path via the custom (instant) tooltip on the whole row,
    // suffixed with HOW it was resolved (live = follows the agent's execs)
    {
      const srcNote = view.cwdSource === "live" ? " — live (agent's latest exec location)"
        : view.cwdSource === "bound" ? " — bound" : "";
      const r = $("cbt-wt").parentElement;
      if (r) r.setAttribute("data-tip", (view.worktreePath || view.worktree || "") + srcNote);
    }
    // only flag the repo's default (main) worktree; sandbox/output worktrees show no chip
    if (view.worktreeKind === "main") {
      kindEl.textContent = "default";
      kindEl.style.color = C.ok;
      kindEl.style.display = "inline-block";
    } else {
      kindEl.style.display = "none";
    }
    const brEl = $("cbt-branch");
    brEl.textContent = view.branch || "—";
    const brCopy = view.branch && view.branch !== "unavailable" ? view.branch : "";
    brEl.dataset.copy = brCopy;
    $("cbt-detach").style.display = view.detached ? "inline-block" : "none";
    $("cbt-dirty").style.display = view.dirty ? "inline-block" : "none";
    const bad = !view.branch || view.branch === "unavailable";
    $("cbt-dot").style.background = bad ? C.warn : C.ok;
  }

  // --- context usage (from the rollout tail's token_count events) ---
  {
    const t = view && view.tokens;
    const row = $("cbt-ctx-row");
    const el = $("cbt-ctx");
    if (!t) {
      row.style.display = "none";
    } else {
      row.style.display = "flex";
      const k = (n) => (n >= 1000 ? (n >= 100000 ? Math.round(n / 1000) : (n / 1000).toFixed(1)) + "k" : String(n));
      el.textContent = t.pct + "% · " + k(t.used) + " / " + k(t.window);
      el.style.color = t.pct >= 85 ? C.err : t.pct >= 60 ? C.warn : C.ok;
      if (t.cumulative != null) row.setAttribute("data-tip", "thread total " + k(t.cumulative) + " tokens");
      else row.removeAttribute("data-tip");
    }
  }

  // --- account usage (global rate limits; freshest reading across all threads) ---
  {
    const au = view && view.accountUsage;
    const row = $("cbt-usage-row");
    if (!au || !au.limits || !au.limits.length) {
      row.style.display = "none";
    } else {
      row.style.display = "flex";
      // label each window by its DURATION — never by primary/secondary position
      const winLabel = (m) => (m == null ? "?" : m === 10080 ? "1w" : m % 1440 === 0 ? m / 1440 + "d" : m % 60 === 0 ? m / 60 + "h" : m + "m");
      const el2 = $("cbt-usage");
      // REMAINING, matching Codex's own "剩余用量" panel (server reports used%).
      // Each window is colored by ITS OWN remaining, so a burning 5h window
      // turns amber/red while the healthy weekly one stays green.
      const rem = (l) => Math.max(0, Math.round(100 - l.pct));
      el2.replaceChildren(...au.limits.flatMap((l, i) => {
        const out = [];
        if (i) {
          const sep = document.createElement("span");
          sep.textContent = " · ";
          sep.style.color = C.muted;
          out.push(sep);
        }
        const s = document.createElement("span");
        const r = rem(l);
        s.textContent = winLabel(l.winMin) + " " + r + "%";
        s.style.color = r <= 20 ? C.err : r <= 50 ? C.warn : C.ok;
        out.push(s);
        return out;
      }));
      const tips = au.limits
        .filter((l) => l.resetsAt)
        .map((l) => winLabel(l.winMin) + " resets " + fmtWhen(l.resetsAt * 1000));
      if (au.ts) tips.push("as of " + fmtWhen(Date.parse(au.ts)));
      if (tips.length) row.setAttribute("data-tip", tips.join(" · "));
    }
  }

  // --- sticky notes (per-conversation todos) ---
  // Renders for tracked AND untracked conversations — notes only need a stable
  // thread id (view.noteKey), not git data. A brand-new unsaved conversation
  // has no stable id yet, so the section stays hidden until Codex persists it.
  const noteKey = (view && view.noteKey) || "";
  root.dataset.noteKey = noteKey;
  const notes = (view && view.notes) || [];
  const canEdit = typeof window.cbtNote === "function"; // daemon binding armed?
  const nHeadEl = $("cbt-notes-head");
  const nListEl = $("cbt-notes");
  const showSection = !!noteKey && (canEdit || notes.length > 0);
  nHeadEl.style.display = showSection ? "flex" : "none";
  $("cbt-note-add").style.display = canEdit ? "" : "none";
  const openCount = notes.filter((n) => !n.done).length;
  const countEl = $("cbt-note-count");
  countEl.textContent = notes.length ? openCount + "/" + notes.length : "";
  countEl.style.display = notes.length ? "" : "none"; // an empty pill renders as a gray blob
  // open-todo badge on the minimized corner icon
  const badgeEl = $("cbt-mini-badge");
  if (badgeEl) {
    badgeEl.textContent = openCount > 9 ? "9+" : String(openCount);
    badgeEl.style.display = openCount > 0 ? "block" : "none";
  }
  if (root.dataset.editing !== "1") {
    // never clobber an in-progress edit; the commit's own op repaints anyway
    const draft = nListEl.querySelector('[data-draft="1"]');
    nListEl.replaceChildren(...(draft ? [draft] : []), ...notes.map((n) => root.__cbtBuildNote(n)));
  }
  const listVisible = showSection && nListEl.childElementCount > 0;
  nListEl.style.display = listVisible ? "flex" : "none";
  // with no note list below, the header is the card's last row — give it real
  // bottom padding so the card doesn't end cramped
  nHeadEl.style.paddingBottom = listVisible ? "4px" : "12px";
}
