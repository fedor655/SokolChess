// Sokol search: iterative deepening PVS with a typed-array transposition table, quiescence,
// null move, reverse futility, LMR, killers/history, repetition and mate-distance handling.
(function (S) {
  "use strict";
  const { evaluate, PIECE_VALUE, QUEEN } = S;
  const INF = 32000, MATE = 31000, MATE_BOUND = MATE - 1000;
  const isMate = s => s > MATE_BOUND || s < -MATE_BOUND;
  const EXACT = 1, LOWER = 2, UPPER = 3;
  const enc = m => m.from | (m.to << 7) | (m.promo << 14);
  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

  class Searcher {
    constructor(ttBits = 20) {
      const n = 1 << ttBits;
      this.mask = n - 1;
      this.tKey = new Int32Array(n); this.tMove = new Int32Array(n);
      this.tScore = new Int16Array(n); this.tDepth = new Int8Array(n); this.tFlag = new Int8Array(n);
      this.killers = new Int32Array(256 * 2);
      this.hist = new Int32Array(128 * 128);
      this.nodes = 0; this.stopped = false; this.deadline = 0;
    }
    clear() { this.tFlag.fill(0); this.hist.fill(0); this.killers.fill(0); }
    stop() { this.stopped = true; }
    _tick() {
      if ((++this.nodes & 2047) === 0 && this.deadline && now() >= this.deadline) this.stopped = true;
      return this.stopped;
    }

    _store(b, depth, score, flag, move, ply) {
      const i = b.hashLo & this.mask;
      if (score > MATE_BOUND) score += ply; else if (score < -MATE_BOUND) score -= ply;
      this.tKey[i] = b.hashHi; this.tMove[i] = move; this.tScore[i] = score; this.tDepth[i] = depth; this.tFlag[i] = flag;
    }

    _order(b, moves, ttMove, ply) {
      const k0 = this.killers[ply * 2], k1 = this.killers[ply * 2 + 1];
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i], e = enc(m);
        let sc;
        if (e === ttMove) sc = 1e8;
        else if (m.cap) sc = 1e7 + PIECE_VALUE[m.cap & 7] * 10 - (b.sq[m.from] & 7);
        else if (m.promo) sc = m.promo === QUEEN ? 9e6 : -1e6;
        else if (e === k0) sc = 8e6;
        else if (e === k1) sc = 7e6;
        else sc = this.hist[m.from * 128 + m.to];
        m.sc = sc;
      }
      moves.sort((a, c) => c.sc - a.sc);
    }

    _hasPieces(b) {
      const s = b.sq, us = b.turn;
      for (let sq = 0; sq < 120; sq++) {
        if (sq & 0x88) { sq += 7; continue; }
        const p = s[sq];
        if (p && (p >> 3) === us && (p & 7) > 1 && (p & 7) < 6) return true;
      }
      return false;
    }

    quiesce(b, alpha, beta, ply) {
      if (this._tick()) return 0;
      const stand = evaluate(b);
      if (ply >= 120 || stand >= beta) return stand;
      if (stand > alpha) alpha = stand;
      const moves = b.genPseudo([], true);
      this._order(b, moves, 0, 0);
      let best = stand;
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        if (!m.promo && stand + PIECE_VALUE[m.cap & 7] + 200 <= alpha) continue; // delta pruning
        b.makeMove(m);
        if (b.isAttacked(b.kings[b.turn ^ 1], b.turn)) { b.unmakeMove(); continue; }
        const s = -this.quiesce(b, -beta, -alpha, ply + 1);
        b.unmakeMove();
        if (this.stopped) return 0;
        if (s > best) { best = s; if (s > alpha) { alpha = s; if (s >= beta) break; } }
      }
      return best;
    }

    negamax(b, depth, alpha, beta, ply, canNull) {
      if (this._tick()) return 0;
      if (b.halfmove >= 100 || b.repetitions() > 0) return 0;
      if (ply >= 120) return evaluate(b);
      // mate distance pruning
      if (alpha < -MATE + ply) alpha = -MATE + ply;
      if (beta > MATE - ply - 1) beta = MATE - ply - 1;
      if (alpha >= beta) return alpha;

      const inCheck = b.inCheck();
      if (inCheck) depth++;
      if (depth <= 0) return this.quiesce(b, alpha, beta, ply);

      const ti = b.hashLo & this.mask;
      let ttMove = 0;
      if (this.tFlag[ti] && this.tKey[ti] === b.hashHi) {
        ttMove = this.tMove[ti];
        if (this.tDepth[ti] >= depth) {
          let s = this.tScore[ti];
          if (s > MATE_BOUND) s -= ply; else if (s < -MATE_BOUND) s += ply;
          const f = this.tFlag[ti];
          if (f === EXACT || (f === LOWER && s >= beta) || (f === UPPER && s <= alpha)) return s;
        }
      }

      const pvNode = beta - alpha > 1;
      if (!inCheck && !pvNode && !isMate(beta)) {
        const ev = evaluate(b);
        if (depth <= 3 && ev - 110 * depth >= beta) return ev; // reverse futility
        if (canNull && depth >= 3 && ev >= beta && this._hasPieces(b)) {
          const R = depth >= 7 ? 3 : 2;
          b.makeNullMove();
          const s = -this.negamax(b, depth - 1 - R, -beta, -beta + 1, ply + 1, false);
          b.unmakeNullMove();
          if (this.stopped) return 0;
          if (s >= beta) return s > MATE_BOUND ? beta : s;
        }
      }

      const moves = b.genPseudo();
      this._order(b, moves, ttMove, ply);
      const alpha0 = alpha;
      let best = -INF, bestMove = 0, legal = 0;
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        b.makeMove(m);
        if (b.isAttacked(b.kings[b.turn ^ 1], b.turn)) { b.unmakeMove(); continue; }
        legal++;
        const quiet = !m.cap && !m.promo;
        let s;
        if (legal === 1) s = -this.negamax(b, depth - 1, -beta, -alpha, ply + 1, true);
        else {
          let r = 0;
          if (depth >= 3 && legal > 3 && quiet && !inCheck && !b.inCheck()) r = legal > 8 && depth >= 5 ? 2 : 1;
          s = -this.negamax(b, depth - 1 - r, -alpha - 1, -alpha, ply + 1, true);
          if (s > alpha && r) s = -this.negamax(b, depth - 1, -alpha - 1, -alpha, ply + 1, true);
          if (s > alpha && s < beta) s = -this.negamax(b, depth - 1, -beta, -alpha, ply + 1, true);
        }
        b.unmakeMove();
        if (this.stopped) return 0;
        if (s > best) {
          best = s; bestMove = enc(m);
          if (s > alpha) {
            alpha = s;
            if (s >= beta) {
              if (quiet) {
                const e = enc(m);
                if (this.killers[ply * 2] !== e) { this.killers[ply * 2 + 1] = this.killers[ply * 2]; this.killers[ply * 2] = e; }
                const hi = m.from * 128 + m.to;
                this.hist[hi] += depth * depth;
                if (this.hist[hi] > 1e6) for (let j = 0; j < this.hist.length; j++) this.hist[j] >>= 1;
              }
              break;
            }
          }
        }
      }
      if (!legal) return inCheck ? -MATE + ply : 0;
      this._store(b, depth, best, best >= beta ? LOWER : best > alpha0 ? EXACT : UPPER, bestMove, ply);
      return best;
    }

    // Follow the TT from the current position to build a principal variation.
    pvFrom(b, maxLen = 12) {
      const pv = [];
      for (let n = 0; n < maxLen; n++) {
        const i = b.hashLo & this.mask;
        if (!this.tFlag[i] || this.tKey[i] !== b.hashHi || !this.tMove[i]) break;
        const e = this.tMove[i];
        const m = b.legalMoves().find(x => enc(x) === e);
        if (!m) break;
        pv.push(m); b.makeMove(m);
        if (b.repetitions() > 0) break;
      }
      for (let n = pv.length; n > 0; n--) b.unmakeMove();
      return pv;
    }

    // limits: { maxDepth, timeMs, multipv, forceSearch, onInfo(info) }
    search(b, lim = {}) {
      this.stopped = false; this.nodes = 0;
      const t0 = now();
      this.deadline = lim.timeMs ? t0 + lim.timeMs : 0;
      const maxDepth = Math.min(lim.maxDepth || 64, 99), multipv = Math.max(1, lim.multipv || 1);
      const root = b.legalMoves();
      if (!root.length) return { bestMove: null, score: b.inCheck() ? -MATE : 0, pv: [], depth: 0, nodes: 0, lines: [] };
      if (root.length === 1 && !lim.forceSearch) return { bestMove: root[0], score: 0, pv: [root[0]], depth: 0, nodes: 0, lines: [{ move: root[0], score: 0, pv: [root[0]] }] };

      let lines = root.map(m => ({ move: m, score: -INF }));
      let done = null, depthDone = 0;
      for (let depth = 1; depth <= maxDepth; depth++) {
        lines.sort((a, c) => c.score - a.score);
        const res = [];
        for (let i = 0; i < lines.length; i++) {
          const m = lines[i].move;
          b.makeMove(m);
          let s;
          if (res.length < multipv) s = -this.negamax(b, depth - 1, -INF, INF, 1, true);
          else {
            const kth = res.map(r => r.score).sort((a, c) => c - a)[multipv - 1];
            s = -this.negamax(b, depth - 1, -kth - 1, -kth, 1, true);
            if (s > kth && !this.stopped) s = -this.negamax(b, depth - 1, -INF, -kth, 1, true);
          }
          b.unmakeMove();
          if (this.stopped) break;
          res.push({ move: m, score: s });
        }
        if (this.stopped && !res.length) break;
        res.sort((a, c) => c.score - a.score);
        if (this.stopped) {
          // partial iteration: adopt a move only if it beat the previous best at the new depth
          if (done && res[0].move !== done[0].move && res[0].score > (res.find(r => r.move === done[0].move) || { score: -INF }).score)
            done = [res[0], ...done.filter(r => r.move !== res[0].move)];
          break;
        }
        // re-search ordering for the next iteration: searched moves first
        lines = res;
        done = res; depthDone = depth;
        const best = res[0];
        if (lim.onInfo) {
          b.makeMove(best.move);
          const pv = [best.move, ...this.pvFrom(b, 10)];
          b.unmakeMove();
          lim.onInfo({ depth, score: best.score, nodes: this.nodes, timeMs: Math.round(now() - t0), pv });
        }
        if (isMate(best.score) && MATE - Math.abs(best.score) <= depth) break;
        if (this.deadline && now() - t0 > (this.deadline - t0) * 0.55) break; // next iteration won't finish
      }
      if (!done) done = root.map(m => ({ move: m, score: 0 }));
      const out = done.slice(0, multipv).map(r => {
        b.makeMove(r.move);
        const pv = [r.move, ...this.pvFrom(b, 12)];
        b.unmakeMove();
        return { move: r.move, score: r.score, pv };
      });
      return { bestMove: out[0].move, score: out[0].score, pv: out[0].pv, depth: depthDone, nodes: this.nodes, timeMs: Math.round(now() - t0), lines: out };
    }

    // Exact score for every root move (used by the weak, human-like levels).
    scoreAllMoves(b, depth, timeMs) {
      this.stopped = false; this.nodes = 0;
      const t0 = now();
      this.deadline = timeMs ? t0 + timeMs : 0;
      const scored = b.legalMoves().map(m => ({ move: m, score: 0 }));
      for (let d = 1; d <= depth; d++) {
        const next = [];
        for (const e of scored) {
          b.makeMove(e.move);
          const s = -this.negamax(b, d - 1, -INF, INF, 1, true);
          b.unmakeMove();
          if (this.stopped) break;
          next.push({ move: e.move, score: s });
        }
        if (this.stopped) break;
        for (let i = 0; i < next.length; i++) scored[i].score = next[i].score;
        scored.sort((a, c) => c.score - a.score);
        if (this.deadline && now() - t0 > (this.deadline - t0) * 0.5) break;
      }
      return scored;
    }
  }

  Object.assign(S, { Searcher, INF, MATE, MATE_BOUND, isMateScore: isMate, encodeMove: enc });
})(typeof globalThis !== "undefined" ? globalThis.Sokol : self.Sokol);
