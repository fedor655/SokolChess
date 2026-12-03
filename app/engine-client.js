// Runs the Sokol engine in a background Web Worker built from the engine's own inline <script>
// elements (so the app stays a single offline file). Falls back to the main thread if workers
// are unavailable (e.g. some file:// setups).
(function (S) {
  "use strict";
  const ENGINE_SCRIPT_IDS = ["src-board", "src-eval", "src-search", "src-notation", "src-book-data", "src-bot", "src-worker"];
  let blobUrl = null;
  function workerUrl() {
    if (blobUrl) return blobUrl;
    const code = ENGINE_SCRIPT_IDS.map(id => {
      const el = document.getElementById(id);
      if (!el || !el.textContent.trim()) throw new Error("engine source missing: " + id);
      return el.textContent;
    }).join("\n;\n");
    blobUrl = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    return blobUrl;
  }

  class EngineClient {
    constructor(ttBits = 20) {
      this.ttBits = ttBits;
      this.seq = 0;
      this.pending = new Map();
      this._spawn();
    }
    _spawn() {
      this.w = null;
      try {
        const w = new Worker(workerUrl());
        w.onmessage = e => this._onMsg(e.data);
        w.onerror = () => { this._failAll(new Error("worker error")); this.w = null; };
        w.postMessage({ cmd: "init", ttBits: this.ttBits });
        this.w = w;
      } catch (e) {
        this.w = null;
        this.state = this.state || { ttBits: Math.min(this.ttBits, 18) };
      }
    }
    _onMsg(d) {
      const p = this.pending.get(d.id);
      if (!p) return;
      this.pending.delete(d.id);
      if (d.error) p.reject(new Error(d.error)); else p.resolve(d);
    }
    _failAll(err) { for (const p of this.pending.values()) p.reject(err); this.pending.clear(); }
    request(msg) {
      const id = ++this.seq;
      return new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        if (this.w) this.w.postMessage(Object.assign({}, msg, { id }));
        else setTimeout(() => S.engineHandle(this.state || (this.state = { ttBits: 18 }), Object.assign({}, msg, { id }), d => this._onMsg(d)), 20);
      });
    }
    // Abort whatever is being computed (new game, undo while thinking).
    cancel() {
      this._failAll(new Error("cancelled"));
      if (this.w) { this.w.terminate(); this._spawn(); }
    }
    newGame() { if (this.w) this.w.postMessage({ cmd: "new" }); else if (this.state && this.state.bot) this.state.bot.newGame(); }
    bot(fen, moves, elo) { return this.request({ cmd: "bot", fen, moves, elo }); }
    analyse(fen, moves, timeMs = 800, multipv = 2) { return this.request({ cmd: "analyse", fen, moves, timeMs, multipv }); }
  }
  S.EngineClient = EngineClient;
})(globalThis.Sokol);
