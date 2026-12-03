// Sokol chess engine — board (0x88), move generation, make/unmake, FEN, hashing.
// Plain script: attaches everything to the global `Sokol` namespace, so the same file
// works in a page, in a Web Worker, inlined into a single HTML file, and in Node.
(function (S) {
  "use strict";
  const WHITE = 0, BLACK = 1;
  const PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
  const colorOf = p => p >> 3;
  const typeOf = p => p & 7;
  const makePiece = (type, color) => type | (color << 3);

  // 0x88: index = rank*16 + file. a1 = 0, h1 = 7, a8 = 112, h8 = 119.
  const onBoard = sq => (sq & 0x88) === 0;
  const fileOf = sq => sq & 7;
  const rankOf = sq => sq >> 4;
  const sq0x88 = (file, rank) => rank * 16 + file;
  const sqName = sq => "abcdefgh"[fileOf(sq)] + (rankOf(sq) + 1);
  const nameToSq = n => sq0x88(n.charCodeAt(0) - 97, n.charCodeAt(1) - 49);

  const KNIGHT_DIRS = [-33, -31, -18, -14, 14, 18, 31, 33];
  const BISHOP_DIRS = [-17, -15, 15, 17];
  const ROOK_DIRS = [-16, -1, 1, 16];
  const KING_DIRS = [-17, -16, -15, -1, 1, 15, 16, 17];
  const CR_WK = 1, CR_WQ = 2, CR_BK = 4, CR_BQ = 8;
  const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  // Castling rights that survive a move touching a square (king or rook home squares).
  const CASTLE_MASK = new Int8Array(128).fill(15);
  CASTLE_MASK[0] = 15 & ~CR_WQ; CASTLE_MASK[7] = 15 & ~CR_WK; CASTLE_MASK[4] = 15 & ~(CR_WK | CR_WQ);
  CASTLE_MASK[112] = 15 & ~CR_BQ; CASTLE_MASK[119] = 15 & ~CR_BK; CASTLE_MASK[116] = 15 & ~(CR_BK | CR_BQ);
  const PROMO_CHAR = { 2: "n", 3: "b", 4: "r", 5: "q" };
  const CHAR_PROMO = { n: 2, b: 3, r: 4, q: 5 };

  // Zobrist keys: two 32-bit halves (lo picks the TT slot, hi verifies it).
  const Z = (() => {
    let s = 0x9e3779b9 >>> 0;
    const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
    const pLo = new Int32Array(16 * 128), pHi = new Int32Array(16 * 128);
    for (let i = 0; i < pLo.length; i++) { pLo[i] = rnd(); pHi[i] = rnd(); }
    const cLo = new Int32Array(16), cHi = new Int32Array(16);
    for (let i = 0; i < 16; i++) { cLo[i] = rnd(); cHi[i] = rnd(); }
    const eLo = new Int32Array(128), eHi = new Int32Array(128);
    for (let i = 0; i < 128; i++) { eLo[i] = rnd(); eHi[i] = rnd(); }
    return { pLo, pHi, cLo, cHi, eLo, eHi, sLo: rnd() | 0, sHi: rnd() | 0 };
  })();

  const mv = (from, to, promo, cap, ep, castle, dbl) => ({ from, to, promo, cap, ep, castle, dbl });

  class Board {
    constructor(fen) {
      this.sq = new Int8Array(128);
      this.turn = WHITE; this.castling = 0; this.ep = -1;
      this.halfmove = 0; this.fullmove = 1;
      this.kings = [-1, -1];
      this.hashLo = 0; this.hashHi = 0;
      this.history = [];
      this.setFen(fen || START_FEN);
    }
    setStart() { return this.setFen(START_FEN); }

    clone() {
      const b = Object.create(Board.prototype);
      b.sq = this.sq.slice(); b.turn = this.turn; b.castling = this.castling; b.ep = this.ep;
      b.halfmove = this.halfmove; b.fullmove = this.fullmove; b.kings = this.kings.slice();
      b.hashLo = this.hashLo; b.hashHi = this.hashHi;
      b.history = this.history.slice();
      return b;
    }

    // ---- FEN ----
    setFen(fen) {
      this.sq = new Int8Array(128);
      this.kings = [-1, -1];
      const parts = fen.trim().split(/\s+/);
      const rows = parts[0].split("/");
      if (rows.length !== 8) throw new Error("bad FEN");
      for (let r = 0; r < 8; r++) {
        let f = 0;
        for (const ch of rows[7 - r]) {
          if (ch >= "1" && ch <= "8") { f += +ch; continue; }
          const color = ch === ch.toUpperCase() ? WHITE : BLACK;
          const t = { p: PAWN, n: KNIGHT, b: BISHOP, r: ROOK, q: QUEEN, k: KING }[ch.toLowerCase()];
          if (!t || f > 7) throw new Error("bad FEN");
          const s = sq0x88(f, r);
          this.sq[s] = makePiece(t, color);
          if (t === KING) this.kings[color] = s;
          f++;
        }
      }
      if (this.kings[0] < 0 || this.kings[1] < 0) throw new Error("FEN without king");
      this.turn = parts[1] === "b" ? BLACK : WHITE;
      this.castling = 0;
      for (const c of parts[2] || "-") this.castling |= c === "K" ? CR_WK : c === "Q" ? CR_WQ : c === "k" ? CR_BK : c === "q" ? CR_BQ : 0;
      this.ep = parts[3] && parts[3] !== "-" ? nameToSq(parts[3]) : -1;
      this.halfmove = parts[4] ? +parts[4] : 0;
      this.fullmove = parts[5] ? +parts[5] : 1;
      this.history = [];
      this.computeHash();
      return this;
    }

    toFen() {
      const rows = [];
      for (let r = 7; r >= 0; r--) {
        let row = "", empty = 0;
        for (let f = 0; f < 8; f++) {
          const p = this.sq[sq0x88(f, r)];
          if (!p) { empty++; continue; }
          if (empty) { row += empty; empty = 0; }
          const L = " pnbrqk"[typeOf(p)];
          row += colorOf(p) === WHITE ? L.toUpperCase() : L;
        }
        rows.push(row + (empty || ""));
      }
      let cr = "";
      if (this.castling & CR_WK) cr += "K";
      if (this.castling & CR_WQ) cr += "Q";
      if (this.castling & CR_BK) cr += "k";
      if (this.castling & CR_BQ) cr += "q";
      return `${rows.join("/")} ${this.turn ? "b" : "w"} ${cr || "-"} ${this.ep >= 0 ? sqName(this.ep) : "-"} ${this.halfmove} ${this.fullmove}`;
    }

    // ---- hashing ----
    computeHash() {
      let lo = 0, hi = 0;
      for (let s = 0; s < 128; s++) {
        if (s & 0x88) continue;
        const p = this.sq[s];
        if (p) { lo ^= Z.pLo[s * 16 + p]; hi ^= Z.pHi[s * 16 + p]; }
      }
      lo ^= Z.cLo[this.castling]; hi ^= Z.cHi[this.castling];
      if (this.ep >= 0) { lo ^= Z.eLo[this.ep]; hi ^= Z.eHi[this.ep]; }
      if (this.turn === BLACK) { lo ^= Z.sLo; hi ^= Z.sHi; }
      this.hashLo = lo | 0; this.hashHi = hi | 0;
    }
    _xp(s, p) { this.hashLo ^= Z.pLo[s * 16 + p]; this.hashHi ^= Z.pHi[s * 16 + p]; }
    _xc(c) { this.hashLo ^= Z.cLo[c]; this.hashHi ^= Z.cHi[c]; }
    _xe(s) { this.hashLo ^= Z.eLo[s]; this.hashHi ^= Z.eHi[s]; }
    _xs() { this.hashLo ^= Z.sLo; this.hashHi ^= Z.sHi; }
    hashKey() { return (this.hashLo >>> 0).toString(36) + (this.hashHi >>> 0).toString(36); }

    // ---- attacks ----
    isAttacked(sq, by) {
      const s = this.sq;
      if (by === WHITE) {
        if (!((sq - 17) & 0x88) && s[sq - 17] === 1) return true;
        if (!((sq - 15) & 0x88) && s[sq - 15] === 1) return true;
      } else {
        if (!((sq + 17) & 0x88) && s[sq + 17] === 9) return true;
        if (!((sq + 15) & 0x88) && s[sq + 15] === 9) return true;
      }
      const kn = KNIGHT | (by << 3), kg = KING | (by << 3);
      for (let i = 0; i < 8; i++) { const t = sq + KNIGHT_DIRS[i]; if (!(t & 0x88) && s[t] === kn) return true; }
      for (let i = 0; i < 8; i++) { const t = sq + KING_DIRS[i]; if (!(t & 0x88) && s[t] === kg) return true; }
      const bi = BISHOP | (by << 3), qu = QUEEN | (by << 3), ro = ROOK | (by << 3);
      for (let i = 0; i < 4; i++) {
        const d = BISHOP_DIRS[i];
        for (let t = sq + d; !(t & 0x88); t += d) { const p = s[t]; if (p) { if (p === bi || p === qu) return true; break; } }
      }
      for (let i = 0; i < 4; i++) {
        const d = ROOK_DIRS[i];
        for (let t = sq + d; !(t & 0x88); t += d) { const p = s[t]; if (p) { if (p === ro || p === qu) return true; break; } }
      }
      return false;
    }
    inCheck(color = this.turn) { return this.isAttacked(this.kings[color], color ^ 1); }

    // ---- pseudo-legal generation (capturesOnly: captures + promotions, for quiescence) ----
    genPseudo(out = [], capturesOnly = false) {
      const s = this.sq, us = this.turn, them = us ^ 1;
      for (let from = 0; from < 128; from++) {
        if (from & 0x88) { from += 7; continue; }
        const p = s[from];
        if (!p || (p >> 3) !== us) continue;
        const t = p & 7;
        if (t === PAWN) {
          const fwd = us === WHITE ? 16 : -16;
          const promoRank = us === WHITE ? 6 : 1;
          const one = from + fwd;
          if (!(one & 0x88) && !s[one]) {
            if (rankOf(from) === promoRank) this._promos(out, from, one, 0, capturesOnly);
            else if (!capturesOnly) {
              out.push(mv(from, one, 0, 0, false, 0, false));
              const two = one + fwd;
              if (rankOf(from) === (us === WHITE ? 1 : 6) && !s[two]) out.push(mv(from, two, 0, 0, false, 0, true));
            }
          }
          for (let k = 0; k < 2; k++) {
            const to = from + fwd + (k ? 1 : -1);
            if (to & 0x88) continue;
            const tp = s[to];
            if (tp && (tp >> 3) === them) {
              if (rankOf(from) === promoRank) this._promos(out, from, to, tp, false);
              else out.push(mv(from, to, 0, tp, false, 0, false));
            } else if (to === this.ep && !tp) {
              out.push(mv(from, to, 0, PAWN | (them << 3), true, 0, false));
            }
          }
        } else if (t === KNIGHT || t === KING) {
          const dirs = t === KNIGHT ? KNIGHT_DIRS : KING_DIRS;
          for (let i = 0; i < 8; i++) {
            const to = from + dirs[i];
            if (to & 0x88) continue;
            const tp = s[to];
            if (tp) { if ((tp >> 3) === them) out.push(mv(from, to, 0, tp, false, 0, false)); }
            else if (!capturesOnly) out.push(mv(from, to, 0, 0, false, 0, false));
          }
          if (t === KING && !capturesOnly) this._castles(out, us, them);
        } else {
          const dirs = t === BISHOP ? BISHOP_DIRS : t === ROOK ? ROOK_DIRS : KING_DIRS;
          for (let i = 0; i < dirs.length; i++) {
            const d = dirs[i];
            for (let to = from + d; !(to & 0x88); to += d) {
              const tp = s[to];
              if (!tp) { if (!capturesOnly) out.push(mv(from, to, 0, 0, false, 0, false)); continue; }
              if ((tp >> 3) === them) out.push(mv(from, to, 0, tp, false, 0, false));
              break;
            }
          }
        }
      }
      return out;
    }
    _promos(out, from, to, cap, queenOnly) {
      out.push(mv(from, to, QUEEN, cap, false, 0, false));
      if (queenOnly) return;
      out.push(mv(from, to, KNIGHT, cap, false, 0, false));
      out.push(mv(from, to, ROOK, cap, false, 0, false));
      out.push(mv(from, to, BISHOP, cap, false, 0, false));
    }
    _castles(out, us, them) {
      const s = this.sq;
      if (us === WHITE) {
        if ((this.castling & CR_WK) && !s[5] && !s[6] && !this.isAttacked(4, them) && !this.isAttacked(5, them) && !this.isAttacked(6, them))
          out.push(mv(4, 6, 0, 0, false, 1, false));
        if ((this.castling & CR_WQ) && !s[3] && !s[2] && !s[1] && !this.isAttacked(4, them) && !this.isAttacked(3, them) && !this.isAttacked(2, them))
          out.push(mv(4, 2, 0, 0, false, 2, false));
      } else {
        if ((this.castling & CR_BK) && !s[117] && !s[118] && !this.isAttacked(116, them) && !this.isAttacked(117, them) && !this.isAttacked(118, them))
          out.push(mv(116, 118, 0, 0, false, 1, false));
        if ((this.castling & CR_BQ) && !s[115] && !s[114] && !s[113] && !this.isAttacked(116, them) && !this.isAttacked(115, them) && !this.isAttacked(114, them))
          out.push(mv(116, 114, 0, 0, false, 2, false));
      }
    }

    legalMoves() {
      const legal = [];
      for (const m of this.genPseudo()) {
        this.makeMove(m);
        if (!this.isAttacked(this.kings[this.turn ^ 1], this.turn)) legal.push(m);
        this.unmakeMove();
      }
      return legal;
    }
    hasLegalMove() {
      for (const m of this.genPseudo()) {
        this.makeMove(m);
        const ok = !this.isAttacked(this.kings[this.turn ^ 1], this.turn);
        this.unmakeMove();
        if (ok) return true;
      }
      return false;
    }
    findMove(from, to, promo = 0) {
      return this.legalMoves().find(m => m.from === from && m.to === to && m.promo === (promo || 0)) || null;
    }
    isLegal(move) { return !!this.findMove(move.from, move.to, move.promo); }

    // ---- UCI helpers ----
    uci(m) { return sqName(m.from) + sqName(m.to) + (m.promo ? PROMO_CHAR[m.promo] : ""); }
    moveFromUci(u) {
      if (!u || u.length < 4) return null;
      return this.findMove(nameToSq(u.slice(0, 2)), nameToSq(u.slice(2, 4)), u.length > 4 ? CHAR_PROMO[u[4]] || 0 : 0);
    }

    // ---- make / unmake ----
    makeMove(m) {
      const s = this.sq, us = this.turn;
      const h = { m, capSq: m.to, ep: this.ep, castling: this.castling, halfmove: this.halfmove, hashLo: this.hashLo, hashHi: this.hashHi };
      const p = s[m.from], t = p & 7;
      if (this.ep >= 0) this._xe(this.ep);
      if (m.ep) {
        const capSq = m.to + (us === WHITE ? -16 : 16);
        h.capSq = capSq;
        this._xp(capSq, s[capSq]);
        s[capSq] = 0;
      } else if (m.cap) this._xp(m.to, s[m.to]);
      this._xp(m.from, p);
      s[m.from] = 0;
      const placed = m.promo ? (m.promo | (us << 3)) : p;
      s[m.to] = placed;
      this._xp(m.to, placed);
      if (t === KING) this.kings[us] = m.to;
      if (m.castle) {
        const base = us === WHITE ? 0 : 112;
        const rf = base + (m.castle === 1 ? 7 : 0), rt = base + (m.castle === 1 ? 5 : 3);
        const rook = s[rf];
        this._xp(rf, rook); s[rf] = 0; s[rt] = rook; this._xp(rt, rook);
      }
      if (this.castling) {
        const c = this.castling & CASTLE_MASK[m.from] & CASTLE_MASK[m.to];
        if (c !== this.castling) { this._xc(this.castling); this._xc(c); this.castling = c; }
      }
      this.ep = m.dbl ? m.from + (us === WHITE ? 16 : -16) : -1;
      if (this.ep >= 0) this._xe(this.ep);
      this.halfmove = (t === PAWN || m.cap) ? 0 : this.halfmove + 1;
      if (us === BLACK) this.fullmove++;
      this.turn = us ^ 1;
      this._xs();
      this.history.push(h);
    }

    unmakeMove() {
      const h = this.history.pop(), m = h.m;
      const us = this.turn ^ 1, s = this.sq;
      this.turn = us;
      if (us === BLACK) this.fullmove--;
      const original = m.promo ? (PAWN | (us << 3)) : s[m.to];
      s[m.from] = original;
      s[m.to] = 0;
      if ((original & 7) === KING) this.kings[us] = m.from;
      if (m.ep) s[h.capSq] = m.cap;
      else if (m.cap) s[m.to] = m.cap;
      if (m.castle) {
        const base = us === WHITE ? 0 : 112;
        const rf = base + (m.castle === 1 ? 7 : 0), rt = base + (m.castle === 1 ? 5 : 3);
        s[rf] = s[rt]; s[rt] = 0;
      }
      this.ep = h.ep; this.castling = h.castling; this.halfmove = h.halfmove;
      this.hashLo = h.hashLo; this.hashHi = h.hashHi;
    }

    makeNullMove() {
      this.history.push({ m: null, ep: this.ep, halfmove: this.halfmove, hashLo: this.hashLo, hashHi: this.hashHi });
      if (this.ep >= 0) this._xe(this.ep);
      this.ep = -1;
      this.turn ^= 1;
      this._xs();
      this.halfmove++;
    }
    unmakeNullMove() {
      const h = this.history.pop();
      this.turn ^= 1;
      this.ep = h.ep; this.halfmove = h.halfmove;
      this.hashLo = h.hashLo; this.hashHi = h.hashHi;
    }

    // How many times the current position already occurred (same side to move) since the last
    // irreversible move. Search treats >= 1 as a draw; the game uses >= 2 (threefold).
    repetitions() {
      const h = this.history, lim = Math.max(0, h.length - this.halfmove);
      let n = 0;
      for (let i = h.length - 2; i >= lim; i -= 2)
        if (h[i].hashLo === this.hashLo && h[i].hashHi === this.hashHi) n++;
      return n;
    }

    isInsufficientMaterial() {
      let minors = 0, others = 0, bishopColors = 0;
      for (let s = 0; s < 128; s++) {
        if (s & 0x88) { s += 7; continue; }
        const p = this.sq[s]; if (!p) continue;
        const t = p & 7;
        if (t === KING) continue;
        if (t === BISHOP) { minors++; bishopColors |= 1 << ((fileOf(s) + rankOf(s)) & 1); }
        else if (t === KNIGHT) minors++;
        else others++;
      }
      if (others) return false;
      if (minors <= 1) return true;
      // only bishops, all on squares of one color
      let knights = 0;
      for (let s = 0; s < 128; s++) { if (s & 0x88) { s += 7; continue; } if ((this.sq[s] & 7) === KNIGHT) knights++; }
      return knights === 0 && bishopColors !== 3;
    }

    // Game status for the UI: null while the game goes on.
    status() {
      if (!this.hasLegalMove()) return this.inCheck() ? { over: true, result: this.turn === WHITE ? "0-1" : "1-0", reason: "мат" } : { over: true, result: "1/2-1/2", reason: "пат" };
      if (this.halfmove >= 100) return { over: true, result: "1/2-1/2", reason: "правило 50 ходов" };
      if (this.repetitions() >= 2) return { over: true, result: "1/2-1/2", reason: "троекратное повторение" };
      if (this.isInsufficientMaterial()) return { over: true, result: "1/2-1/2", reason: "недостаточно материала" };
      return null;
    }
  }

  Object.assign(S, {
    WHITE, BLACK, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, START_FEN,
    colorOf, typeOf, makePiece, onBoard, fileOf, rankOf, sq0x88, sqName, nameToSq,
    CR_WK, CR_WQ, CR_BK, CR_BQ, Board,
  });
})(typeof globalThis !== "undefined" ? (globalThis.Sokol = globalThis.Sokol || {}) : (self.Sokol = self.Sokol || {}));
