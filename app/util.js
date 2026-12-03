// Shared UI helpers: DOM builder, settings storage, sounds, toasts and dialogs, piece glyphs.
(function (S) {
  "use strict";
  const UI = {};

  UI.h = function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k === "html") el.innerHTML = v;
      else if (k === "value") el.value = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat(3)) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
    return el;
  };
  UI.svg = function svg(tag, attrs, ...kids) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    if (attrs) for (const k in attrs) if (attrs[k] != null) {
      if (k.startsWith("on") && typeof attrs[k] === "function") el.addEventListener(k.slice(2), attrs[k]);
      else el.setAttribute(k, attrs[k]);
    }
    for (const c of kids.flat(3)) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
    return el;
  };
  UI.clear = el => { while (el.firstChild) el.removeChild(el.firstChild); return el; };

  // ---- settings ----
  UI.store = {
    get(k, d) { try { const v = localStorage.getItem("sokol." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("sokol." + k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };
  UI.clientId = (() => {
    let id = UI.store.get("clientId", null);
    if (!id) { id = Math.random().toString(36).slice(2) + Date.now().toString(36); UI.store.set("clientId", id); }
    return id;
  })();
  UI.playerName = () => UI.store.get("name", "") || "Игрок " + UI.clientId.slice(0, 3).toUpperCase();

  // ---- sounds (synthesized, no files) ----
  UI.sound = (() => {
    let ctx = null;
    function tone(freq, start, dur, type = "sine", vol = 0.15) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; o.frequency.value = freq;
      g.gain.setValueAtTime(0, ctx.currentTime + start);
      g.gain.linearRampToValueAtTime(vol, ctx.currentTime + start + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + start); o.stop(ctx.currentTime + start + dur + 0.02);
    }
    function noise(start, dur, vol) {
      const n = Math.floor(ctx.sampleRate * dur), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 6);
      const src = ctx.createBufferSource(), g = ctx.createGain(), f = ctx.createBiquadFilter();
      f.type = "bandpass"; f.frequency.value = 1800; g.gain.value = vol;
      src.buffer = buf; src.connect(f).connect(g).connect(ctx.destination); src.start(ctx.currentTime + start);
    }
    return {
      play(kind) {
        if (!UI.store.get("sound", true)) return;
        try {
          ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
          if (ctx.state === "suspended") ctx.resume();
          if (kind === "move") { noise(0, 0.08, 0.9); tone(520, 0, 0.05, "triangle", 0.05); }
          else if (kind === "capture") { noise(0, 0.12, 1.3); tone(300, 0, 0.09, "triangle", 0.08); }
          else if (kind === "check") { noise(0, 0.08, 0.9); tone(880, 0.02, 0.18, "sine", 0.12); }
          else if (kind === "end") { tone(523, 0, 0.25); tone(659, 0.15, 0.25); tone(784, 0.3, 0.45); }
          else if (kind === "notify") { tone(740, 0, 0.12); tone(988, 0.1, 0.18); }
          else if (kind === "illegal") tone(160, 0, 0.12, "square", 0.05);
        } catch (e) { /* audio unavailable */ }
      },
    };
  })();

  // ---- toasts and dialogs ----
  UI.toast = function (msg, ms = 2600) {
    let box = document.getElementById("toasts");
    if (!box) document.body.append(box = UI.h("div", { id: "toasts" }));
    const t = UI.h("div", { class: "toast" }, msg);
    box.append(t);
    setTimeout(() => t.classList.add("out"), ms);
    setTimeout(() => t.remove(), ms + 400);
  };
  // buttons: [{ text, cls, value, onClick }]; resolves with the clicked button's value (or null on close)
  UI.modal = function (title, body, buttons = [{ text: "OK", value: true, cls: "primary" }], opts = {}) {
    return new Promise(resolve => {
      const close = v => { wrap.remove(); document.removeEventListener("keydown", onKey); resolve(v); };
      const onKey = e => { if (e.key === "Escape" && !opts.noClose) close(null); };
      const wrap = UI.h("div", { class: "modal-wrap", onclick: e => { if (e.target === wrap && !opts.noClose) close(null); } },
        UI.h("div", { class: "modal" + (opts.wide ? " wide" : "") },
          title ? UI.h("h2", null, title) : null,
          UI.h("div", { class: "modal-body" }, body),
          buttons.length ? UI.h("div", { class: "modal-btns" + (opts.grid ? " grid" : "") }, buttons.map(b => UI.h("button", {
            class: "btn " + (b.cls || ""), onclick: () => { const r = b.onClick ? b.onClick() : undefined; if (r !== false) close(b.value !== undefined ? b.value : r); },
          }, b.text))) : null));
      document.body.append(wrap);
      document.addEventListener("keydown", onKey);
      if (opts.onOpen) opts.onOpen(close);
    });
  };
  // options: [{ text, value, cls }] -> resolves with the chosen value (null if dismissed)
  UI.choose = (title, options, body = null) => UI.modal(title, body, options, { grid: true });

  // ---- pieces (font glyphs, filled + outline layered for a classic look) ----
  const FILLED = ["", "♟", "♞", "♝", "♜", "♛", "♚"];
  const OUTLINE = ["", "♙", "♘", "♗", "♖", "♕", "♔"];
  // colors: { fill, line } ; badge: small text on the piece (e.g. "3" for a 3-axis bishop)
  UI.piece = function (type, colors, badge) {
    const el = UI.h("div", { class: "pc" },
      UI.h("span", { class: "pf", style: { color: colors.fill } }, FILLED[type] + "︎"),
      UI.h("span", { class: "po", style: { color: colors.line } }, OUTLINE[type] + "︎"));
    if (badge) el.append(UI.h("span", { class: "pb" }, badge));
    return el;
  };
  UI.PIECE_COLORS = [
    { fill: "#fbf8f1", line: "#1d1d1d", name: "Белые" },
    { fill: "#262626", line: "#0b0b0b", name: "Чёрные", dark: true },
  ];
  UI.glyph = (type, filled = true) => (filled ? FILLED : OUTLINE)[type] + "︎";

  UI.fmtTime = ms => {
    if (ms == null) return "";
    ms = Math.max(0, ms);
    const s = Math.ceil(ms / 1000), m = Math.floor(s / 60);
    return ms < 20000 && ms > 0 ? (ms / 1000).toFixed(1) : `${m}:${String(s % 60).padStart(2, "0")}`;
  };

  S.UI = UI;
})(typeof globalThis !== "undefined" ? globalThis.Sokol : self.Sokol);
