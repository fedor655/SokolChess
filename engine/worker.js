// Engine request handler. Used inside a Blob Web Worker (see app/engine-client.js) and, as a
// fallback, on the main thread. Requests:
//   { id, cmd: "bot", fen, moves[], elo }                         -> { id, move, book, score, depth }
//   { id, cmd: "analyse", fen, moves[], timeMs, multipv, depth }  -> { id, depth, turn, lines[{uci,score,pv}] }
//   { cmd: "new" } clears the hash tables.
(function (S) {
  "use strict";
  function position(msg) {
    const b = new S.Board(msg.fen || S.START_FEN);
    for (const u of msg.moves || []) {
      const m = b.moveFromUci(u);
      if (!m) break;
      b.makeMove(m);
    }
    return b;
  }
  S.engineHandle = function (state, msg, post) {
    try {
      if (msg.cmd === "init") { state.ttBits = msg.ttBits || state.ttBits; state.bot = null; return; }
      if (!state.bot) state.bot = new S.Bot(state.ttBits || 20);
      if (msg.cmd === "new") { state.bot.newGame(); return; }
      const b = position(msg);
      if (msg.cmd === "bot") {
        const r = state.bot.choose(b, msg.elo || 1500);
        post({ id: msg.id, move: r.move ? b.uci(r.move) : null, book: !!r.book, score: r.score, depth: r.depth });
      } else if (msg.cmd === "analyse") {
        const r = state.bot.searcher.search(b, { timeMs: msg.timeMs || 1000, maxDepth: msg.depth || 64, multipv: msg.multipv || 1, forceSearch: true });
        post({
          id: msg.id, depth: r.depth, nodes: r.nodes, timeMs: r.timeMs, turn: b.turn,
          lines: r.lines.map(l => ({ uci: b.uci(l.move), score: l.score, pv: l.pv.map(m => b.uci(m)) })),
        });
      }
    } catch (err) {
      post({ id: msg.id, error: String((err && err.stack) || err) });
    }
  };
  if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
    const state = { ttBits: (self.SOKOL_TT_BITS | 0) || 20 };
    self.onmessage = e => S.engineHandle(state, e.data || {}, d => self.postMessage(d));
  }
})(typeof globalThis !== "undefined" ? globalThis.Sokol : self.Sokol);
