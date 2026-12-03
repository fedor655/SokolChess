// Opening book + playing bot with Elo 200..3500 (ported from SokolChess Bot.cs / OpeningBook.cs).
(function (S) {
  "use strict";
  const { Board, parseSan, Searcher, KING, isMateScore } = S;

  // ---------- opening book ----------
  const Book = {
    positions: null, names: null, errors: [],
    load() {
      if (this.positions) return;
      const pos = new Map(), names = new Map();
      for (const line of S.BOOK_DATA || []) {
        const parts = line.split("|");
        const def = parts[1].split(" ").filter(Boolean);
        const tokens = def.concat((parts[2] || "").split(" ").filter(Boolean));
        const b = new Board();
        for (let i = 0; i < tokens.length; i++) {
          const m = parseSan(b, tokens[i]);
          if (!m) { this.errors.push(parts[0] + ": " + tokens[i]); break; }
          const key = b.hashKey();
          let e = pos.get(key);
          if (!e) pos.set(key, e = new Map());
          const u = b.uci(m);
          e.set(u, (e.get(u) || 0) + 1);
          b.makeMove(m);
          if (i === def.length - 1 && parts[0]) names.set(b.hashKey(), parts[0]);
        }
      }
      this.positions = pos; this.names = names;
    },
    isBookMove(b, m) { this.load(); const e = this.positions.get(b.hashKey()); return !!(e && e.has(b.uci(m))); },
    inBook(b) { this.load(); return this.positions.has(b.hashKey()); },
    nameOf(b) { this.load(); return this.names.get(b.hashKey()) || null; },
    // Name of the opening for the game in `b` (latest named position in its history).
    gameName(b) {
      this.load();
      const c = b.clone();
      let n = this.nameOf(c);
      while (!n && c.history.length) { c.unmakeMove(); n = this.nameOf(c); }
      return n;
    },
    pick(b, rnd = Math.random) {
      this.load();
      const e = this.positions.get(b.hashKey());
      if (!e || !e.size) return null;
      let total = 0;
      for (const w of e.values()) total += Math.sqrt(w);
      let r = rnd() * total;
      for (const [u, w] of e) { r -= Math.sqrt(w); if (r <= 0) return b.moveFromUci(u); }
      return null;
    },
  };

  // ---------- strength profiles ----------
  // elo, depth, temperature (cp), blunder chance, book plies, time ms
  const ANCHORS = [
    [200, 1, 260, 0.30, 2, 0], [400, 1, 190, 0.20, 4, 0], [600, 2, 140, 0.13, 4, 0], [800, 2, 100, 0.08, 6, 0],
    [1000, 3, 75, 0.05, 6, 0], [1200, 3, 55, 0.03, 8, 0], [1400, 4, 40, 0.015, 10, 0], [1600, 5, 28, 0.007, 12, 0],
    [1800, 6, 20, 0.003, 14, 0], [2000, 7, 14, 0, 16, 0], [2200, 9, 9, 0, 20, 0], [2400, 11, 6, 0, 24, 0],
    [2600, 13, 3, 0, 30, 0], [2800, 64, 0, 0, 40, 500], [3000, 64, 0, 0, 40, 1000], [3200, 64, 0, 0, 40, 2000],
    [3500, 64, 0, 0, 40, 3500],
  ];
  function profile(elo) {
    elo = Math.max(200, Math.min(3500, elo | 0));
    let i = 0;
    while (i < ANCHORS.length - 2 && elo > ANCHORS[i + 1][0]) i++;
    const a = ANCHORS[i], c = ANCHORS[i + 1];
    const t = Math.max(0, Math.min(1, (elo - a[0]) / (c[0] - a[0])));
    const L = k => a[k] + (c[k] - a[k]) * t;
    const p = { elo, temperature: L(2), blunder: L(3), bookPlies: Math.round(L(4)), scoreAll: elo <= 2000 };
    if (elo >= 2800) { p.depth = 64; p.timeMs = Math.round(L(5)); p.temperature = 0; }
    else { p.depth = Math.round(L(1)); p.timeMs = 0; }
    return p;
  }

  const clampScore = s => Math.max(-1500, Math.min(1500, s));
  function softmax(list, temperature, rnd) {
    if (temperature <= 0) return list[0].move;
    const best = Math.max(...list.map(x => clampScore(x.score)));
    const w = list.map(x => Math.exp(-(best - clampScore(x.score)) / temperature));
    let r = rnd() * w.reduce((a, c) => a + c, 0);
    for (let i = 0; i < list.length; i++) { r -= w[i]; if (r <= 0) return list[i].move; }
    return list[0].move;
  }

  class Bot {
    constructor(ttBits = 20, rnd = Math.random) { this.searcher = new Searcher(ttBits); this.rnd = rnd; }
    newGame() { this.searcher.clear(); }
    // Returns { move, book?, score?, depth? } for position `b`.
    choose(b, elo, onInfo) {
      const p = profile(elo), rnd = this.rnd;
      const legal = b.legalMoves();
      if (!legal.length) return { move: null };
      if (legal.length === 1) return { move: legal[0] };
      const ply = (b.fullmove - 1) * 2 + b.turn;
      if (ply < p.bookPlies && rnd() < (elo < 800 ? 0.6 : 0.95)) {
        const bm = Book.pick(b, rnd);
        if (bm) return { move: bm, book: true };
      }
      if (p.scoreAll) {
        const scored = this.searcher.scoreAllMoves(b, p.depth, 2500);
        if (!scored.length) return { move: legal[0] };
        const top = scored[0].score;
        let temperature = p.temperature, blunder = p.blunder;
        if (isMateScore(top) && top > 0) {
          if (elo >= 700) return { move: scored[0].move, score: top };
          temperature *= 0.3; blunder *= 0.3;
        } else if (top >= 300) {
          const k = top >= 800 ? 0.2 : 0.45;
          temperature *= k; blunder *= k;
        }
        if (rnd() < blunder) {
          const cand = legal.filter(m => (b.sq[m.from] & 7) !== KING);
          const list = cand.length ? cand : legal;
          return { move: list[Math.floor(rnd() * list.length)], blunder: true };
        }
        return { move: softmax(scored, temperature, rnd), score: top };
      }
      if (p.temperature > 0) {
        const r = this.searcher.search(b, { maxDepth: p.depth, multipv: 4, timeMs: 4000, onInfo });
        return { move: softmax(r.lines, p.temperature, rnd), score: r.score, depth: r.depth };
      }
      const r = this.searcher.search(b, { maxDepth: p.depth, timeMs: p.timeMs, onInfo });
      return { move: r.bestMove || legal[0], score: r.score, depth: r.depth };
    }
  }

  Object.assign(S, { Book, Bot, botProfile: profile });
})(typeof globalThis !== "undefined" ? globalThis.Sokol : self.Sokol);
