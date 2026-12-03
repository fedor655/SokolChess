// WebSocket client for the Sokol Chess server: lobby, rooms, and an ordered action log per room.
(function (S) {
  "use strict";
  const UI = S.UI;
  // Per-tab identity (two tabs of one browser are two players); survives reloads of the tab.
  const tabId = (() => {
    try {
      let id = sessionStorage.getItem("sokol.tab");
      if (!id) { id = UI.clientId + "-" + Math.random().toString(36).slice(2, 7); sessionStorage.setItem("sokol.tab", id); }
      return id;
    } catch (e) { return UI.clientId; }
  })();

  function wsUrl() {
    let custom = String(UI.store.get("server", "") || "").trim();
    if (custom) {
      // "https://chess.example.com" asks for a secure connection even from the offline file (file://)
      const forced = /^(https|wss):\/\//i.test(custom) ? true : /^(http|ws):\/\//i.test(custom) ? false : null;
      custom = custom.replace(/^https?:\/\//i, "").replace(/^wss?:\/\//i, "").replace(/\/.*$/, "");
      const secure = forced != null ? forced : location.protocol === "https:";
      return (secure ? "wss://" : "ws://") + custom + "/ws";
    }
    if (location.protocol === "http:" || location.protocol === "https:")
      return (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws";
    return null;
  }

  const Net = {
    ws: null, status: "offline", wanted: false, retry: 0, timer: null,
    rooms: [], lan: [], room: null, seat: -1, log: [], subs: new Set(), id: tabId,
    available() { return !!wsUrl(); },
    on(fn) { this.subs.add(fn); return () => this.subs.delete(fn); },
    emit(msg) { for (const fn of [...this.subs]) { try { fn(msg); } catch (e) { console.error(e); } } },
    setStatus(s) { this.status = s; this.emit({ t: "status", status: s }); },
    connect() {
      this.wanted = true;
      if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
      const url = wsUrl();
      if (!url) { this.setStatus("nourl"); return; }
      clearTimeout(this.timer);
      this.setStatus("connecting");
      let ws;
      try { ws = new WebSocket(url); } catch (e) { this.setStatus("error"); return this._reconnect(); }
      this.ws = ws;
      ws.onopen = () => { this.retry = 0; this.setStatus("online"); this.send({ t: "hello", id: tabId, name: UI.playerName() }); };
      ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (err) { return; } this._msg(m); };
      ws.onclose = () => { if (this.ws === ws) { this.ws = null; this.setStatus("offline"); this._reconnect(); } };
      ws.onerror = () => { /* onclose follows */ };
    },
    _reconnect() {
      if (!this.wanted) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.connect(), Math.min(10000, 800 * Math.pow(1.6, this.retry++)));
    },
    disconnect() { this.wanted = false; clearTimeout(this.timer); if (this.ws) this.ws.close(); this.ws = null; this.setStatus("offline"); },
    send(obj) { if (this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify(obj)); return true; } return false; },
    _msg(m) {
      if (m.t === "hello") { this.lan = m.lan || []; this.rooms = m.rooms || []; }
      else if (m.t === "rooms") this.rooms = m.rooms || [];
      else if (m.t === "room") { this.room = m.room; this.seat = m.seat; this.log = m.log || []; }
      else if (m.t === "act") {
        if (m.n === this.log.length) this.log.push({ a: m.a, seat: m.seat });
        else { if (this.room) this.join(this.room.code); return; } // out of order: ask for a full resync
      }
      this.emit(m);
    },
    create(game, opts = {}) { this.send({ t: "create", game, title: opts.title || "", seat: opts.seat || 0, bots: opts.bots || [], opts: opts.opts || {} }); },
    join(code, seat, watch) { this.send({ t: "join", code: String(code).toUpperCase(), seat, watch }); },
    leave() { this.room = null; this.seat = -1; this.log = []; this.send({ t: "leave" }); },
    act(a, seat) { return this.send({ t: "act", n: this.log.length, a, seat }); },
    chat(text) { this.send({ t: "chat", text }); },
    restart(rotate) { this.send({ t: "restart", rotate: !!rotate }); },
    toggleBot(seat) { this.send({ t: "seat", seat }); },
    rename(name) { UI.store.set("name", name); this.send({ t: "name", name }); },
    isHost() { return !!(this.room && this.room.host === this.seat && this.seat >= 0); },
  };
  S.Net = Net;
})(globalThis.Sokol);
