// Chess for four and for three players on four boards: four on a square (cross 14×14) or a circle,
// three on a triangle (three 8×4 half-boards around a centre) or a circle.
// One rules engine serves all of them: a board is a set of cells with orthogonal links, and a line keeps going
// straight from cell to cell (on the triangle a line turns its frame when it crosses into another player's half).
// Kings are never captured. A player who cannot move on their turn (mate or stalemate) or resigns is out:
// their pieces turn grey and stay as obstacles (grey pieces can be taken, a grey king cannot).
// The last player standing wins.
(function (S) {
  "use strict";
  const UI = S.UI, Net = S.Net;
  const h = (...a) => UI.h(...a);
  const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6, P2 = 7; // P2: pawn of the circle board marching the other way
  const VALUE = [0, 100, 300, 320, 500, 900, 0, 100];
  const ATT = [0, 100, 300, 320, 500, 900, 1000, 100];
  const NO = 0, EA = 1, SO = 2, WE = 3;
  const GREY = { fill: "#8e8e8e", line: "#353535" };

  // ---------- geometry ----------
  // step[i*4+d]: neighbour of cell i in direction d (-1 = edge); sdir[i*4+d]: the same physical direction
  // in the neighbour's own frame (differs only where the triangle board joins two halves).
  function geom(n) { return { n, step: new Int16Array(n * 4).fill(-1), sdir: new Int8Array(n * 4), cent: new Float32Array(n) }; }
  function link(g, i, d, j, dj) { g.step[i * 4 + d] = j; g.sdir[i * 4 + d] = dj; }
  function derive(g) {
    const n = g.n;
    const go = (i, d) => { const j = g.step[i * 4 + d]; return j < 0 ? null : [j, (g.sdir[i * 4 + d] - d + 4) % 4]; };
    // diagonal q joins directions q and q+1 (NE, SE, SW, NW). Both ways round the corner normally meet in one
    // cell; at the centre of the triangle (six cells meet there) they part, and the diagonal forks in two.
    g.diag = new Array(n * 4);
    for (let i = 0; i < n; i++) for (let q = 0; q < 4; q++) {
      const out = [];
      for (const [d1, d2] of [[q, (q + 1) % 4], [(q + 1) % 4, q]]) {
        const s1 = go(i, d1); if (!s1) continue;
        const s2 = go(s1[0], (d2 + s1[1]) % 4); if (!s2) continue;
        if (s2[0] !== i && !out.some(o => o[0] === s2[0])) out.push([s2[0], (q + s1[1] + s2[1]) % 4]);
      }
      g.diag[i * 4 + q] = out;
    }
    g.kingN = [];
    for (let i = 0; i < n; i++) {
      const s = new Set();
      for (let d = 0; d < 4; d++) if (g.step[i * 4 + d] >= 0) s.add(g.step[i * 4 + d]);
      for (let q = 0; q < 4; q++) for (const [j] of g.diag[i * 4 + q]) s.add(j);
      g.kingN[i] = [...s];
    }
    // knight: two steps one way and one step sideways, in any order
    g.knight = [];
    for (let i = 0; i < n; i++) {
      const s = new Set();
      for (let a = 0; a < 4; a++) for (const b of [(a + 1) % 4, (a + 3) % 4]) for (const seq of [[a, a, b], [a, b, a], [b, a, a]]) {
        let cur = i, rot = 0;
        for (const d of seq) { const st = go(cur, (d + rot) % 4); if (!st) { cur = -1; break; } cur = st[0]; rot = (rot + st[1]) % 4; }
        if (cur >= 0 && cur !== i && !g.kingN[i].includes(cur)) s.add(cur);
      }
      g.knight[i] = [...s];
    }
    return g;
  }
  function crossGeom() {
    const W = 14, ok = (x, y) => x >= 0 && x < W && y >= 0 && y < W && !((x < 3 || x > 10) && (y < 3 || y > 10));
    const id = new Int16Array(W * W).fill(-1), xy = [];
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) if (ok(x, y)) { id[y * W + x] = xy.length; xy.push([x, y]); }
    const g = geom(xy.length), D = [[0, 1], [1, 0], [0, -1], [-1, 0]];
    xy.forEach(([x, y], i) => {
      D.forEach(([dx, dy], d) => { if (ok(x + dx, y + dy)) link(g, i, d, id[(y + dy) * W + x + dx], d); });
      g.cent[i] = 1 - Math.hypot(x - 6.5, y - 6.5) / 9.2;
    });
    g.kind = "cross"; g.W = W; g.xy = xy; g.at = (x, y) => ok(x, y) ? id[y * W + x] : -1;
    return derive(g);
  }
  function ringGeom(sectors) {
    const H = 4, g = geom(sectors * H), at = (s, r) => r * sectors + ((s % sectors) + sectors) % sectors;
    g.xy = [];
    for (let r = 0; r < H; r++) for (let s = 0; s < sectors; s++) {
      const i = at(s, r);
      g.xy[i] = [s, r];
      if (r < H - 1) link(g, i, NO, at(s, r + 1), NO);
      if (r > 0) link(g, i, SO, at(s, r - 1), SO);
      link(g, i, EA, at(s + 1, r), EA);
      link(g, i, WE, at(s - 1, r), WE);
    }
    g.kind = "ring"; g.W = sectors; g.H = H; g.at = at;
    return derive(g);
  }
  // Triangle: three half-boards (files a–h, ranks 1–4) around a centre; cell = half*32 + rank*8 + file.
  // Files e–h of a half run on into the next half's files d–a, files a–d into the previous half's h–e.
  function hexGeom() {
    const g = geom(96), at = (p, f, r) => (((p % 3) + 3) % 3) * 32 + r * 8 + f;
    g.pfr = [];
    for (let p = 0; p < 3; p++) for (let r = 0; r < 4; r++) for (let f = 0; f < 8; f++) {
      const i = at(p, f, r);
      g.pfr[i] = [p, f, r];
      if (r < 3) link(g, i, NO, at(p, f, r + 1), NO); else link(g, i, NO, at(f >= 4 ? p + 1 : p - 1, 7 - f, 3), SO);
      if (r > 0) link(g, i, SO, at(p, f, r - 1), SO);
      if (f < 7) link(g, i, EA, at(p, f + 1, r), EA);
      if (f > 0) link(g, i, WE, at(p, f - 1, r), WE);
    }
    // drawing: half 0 at the bottom, y up. Corners of the outline are pushed out a little to make it a triangle.
    const rotp = (pt, k) => { const a = k * 2 * Math.PI / 3, c = Math.cos(a), s = Math.sin(a); return [pt[0] * c - pt[1] * s, pt[0] * s + pt[1] * c]; };
    const V0 = [-0.5, -0.866], V1 = [0.5, -0.866], H0 = [0, -0.866], O = [0, 0], SK = 1.32;
    const S0 = [0.75 * SK, -0.433 * SK], S2 = [-0.75 * SK, -0.433 * SK];
    const bil = (c, u, v) => [0, 1].map(k => (1 - u) * (1 - v) * c[0][k] + u * (1 - v) * c[1][k] + u * v * c[2][k] + (1 - u) * v * c[3][k]);
    g.poly = []; g.center = []; g.size = [];
    for (let i = 0; i < 96; i++) {
      const [p, f, r] = g.pfr[i];
      const quad = f < 4 ? [V0, H0, O, S2] : [H0, V1, S0, O], u = (f % 4) / 4, v = r / 4, e = 0.25;
      const pts = [bil(quad, u, v), bil(quad, u + e, v), bil(quad, u + e, v + e), bil(quad, u, v + e)].map(pt => rotp(pt, p));
      g.poly[i] = pts;
      g.center[i] = rotp(bil(quad, u + e / 2, v + e / 2), p);
      let area = 0;
      for (let k = 0; k < 4; k++) { const a = pts[k], b = pts[(k + 1) % 4]; area += a[0] * b[1] - b[0] * a[1]; }
      g.size[i] = Math.sqrt(Math.abs(area) / 2);
      g.cent[i] = 1 - Math.hypot(g.center[i][0], g.center[i][1]);
    }
    g.outline = [];
    for (let p = 0; p < 3; p++) g.outline.push(rotp(V0, p), rotp(V1, p), rotp(S0, p));
    g.homes = [0, 1, 2].map(p => rotp([0, -0.866], p));
    g.kind = "hex"; g.at = at;
    return derive(g);
  }

  // ---------- variants ----------
  const NAMES4 = ["Красные", "Синие", "Жёлтые", "Зелёные"];
  const COLORS4 = [{ fill: "#e0473a", line: "#3a0d08" }, { fill: "#3f7fe0", line: "#0b1d3c" }, { fill: "#f0c330", line: "#3d2c00" }, { fill: "#3fae55", line: "#0a2b12" }];
  const NAMES3 = ["Белые", "Красные", "Синие"];
  const COLORS3 = [{ fill: "#f5efe2", line: "#1d1d1d" }, { fill: "#d9473b", line: "#3a0d08" }, { fill: "#3a78d8", line: "#0b1d3c" }];
  const BACK = [R, N, B, Q, K, B, N, R];
  const SHAPES = {
    four: [{ id: "square", title: "Квадрат", sub: "доска-крест 14×14" }, { id: "circle", title: "Круг", sub: "кольцо из 32 секторов" }],
    three: [{ id: "triangle", title: "Треугольник", sub: "три полудоски 8×4 вокруг центра" }, { id: "circle", title: "Круг", sub: "кольцо из 24 секторов" }],
  };
  // back(p): the 8 cells of player p's first rank, from their left to their right
  function castlesFor(back, players) {
    const out = [];
    for (let p = 0; p < players; p++) {
      const c = back(p);
      out.push({ p, king: c[4], kingTo: c[6], rook: c[7], rookTo: c[5], empty: [c[5], c[6]], pass: [c[4], c[5]] });
      out.push({ p, king: c[4], kingTo: c[2], rook: c[0], rookTo: c[3], empty: [c[1], c[2], c[3]], pass: [c[4], c[3]] });
    }
    return out;
  }
  const COMMON = "Короля никогда не съедают: кто не может сделать ход в свою очередь (мат или пат) или сдался — выбывает, его фигуры сереют и остаются препятствиями (серые фигуры можно бить, серого короля — нет). Побеждает последний оставшийся. 50 ходов каждого без взятий и ходов пешками — ничья.";
  const cache = {};
  function variant(game, shape) {
    const key = game + "-" + shape;
    if (cache[key]) return cache[key];
    let v;
    if (game === "four" && shape === "square") {
      const g = crossGeom(), I = [0, 1, 2, 3, 4, 5, 6, 7];
      const back = p => I.map(i => [g.at(3 + i, 0), g.at(0, 10 - i), g.at(10 - i, 13), g.at(13, 3 + i)][p]);
      const front = p => I.map(i => [g.at(3 + i, 1), g.at(1, 10 - i), g.at(10 - i, 12), g.at(12, 3 + i)][p]);
      v = {
        players: 4, names: NAMES4, colors: COLORS4, geom: g,
        setup() { const o = []; for (let p = 0; p < 4; p++) { back(p).forEach((c, i) => o.push([c, BACK[i], p])); front(p).forEach(c => o.push([c, P, p])); } return o; },
        pawnDir: p => p,
        canDouble: (p, t, i) => { const [x, y] = g.xy[i]; return [y === 1, x === 1, y === 12, x === 12][p]; },
        promotes: (p, t, j) => { const [x, y] = g.xy[j]; return [y === 7, x === 7, y === 6, x === 6][p]; },
        castles: castlesFor(back, 4),
        rules: "Доска-крест 14×14, ходы по кругу: красные → синие → жёлтые → зелёные. Пешки идут к центру (с места — на 2 поля) и становятся ферзём на 8-й горизонтали, в середине доски. Рокировка как в обычных шахматах. " + COMMON,
      };
    } else if (shape === "circle") {
      const np = game === "four" ? 4 : 3, W = 8 * np, g = ringGeom(W);
      v = {
        players: np, names: np === 4 ? NAMES4 : NAMES3, colors: np === 4 ? COLORS4 : COLORS3, geom: g,
        setup() {
          const o = [];
          for (let p = 0; p < np; p++) for (let r = 0; r < 4; r++) {
            const s0 = 8 * p;
            o.push([g.at(s0, r), P2, p], [g.at(s0 + 1, r), [R, N, B, Q][r], p], [g.at(s0 + 2, r), [R, N, B, K][r], p], [g.at(s0 + 3, r), P, p]);
          }
          return o;
        },
        pawnDir: (p, t) => t === P2 ? WE : EA,
        canDouble: () => false,
        promotes: (p, t, j) => g.xy[j][0] === (t === P2 ? (8 * p - 6 + W) % W : (8 * p + 9) % W),
        castles: null,
        rules: `Кольцо из ${W} секторов и 4 дорожек: ладья может обойти весь круг, слон идёт по спирали. Ладьи стоят на внешней дорожке, король и ферзь — на внутренней. У каждого две группы пешек: одна идёт по часовой стрелке, другая против; пешка бьёт по диагонали вперёд и становится ферзём, пройдя 6 секторов. ` + COMMON,
      };
    } else {
      const g = hexGeom(), half = i => g.pfr[i][0];
      v = {
        players: 3, names: NAMES3, colors: COLORS3, geom: g,
        setup() { const o = []; for (let p = 0; p < 3; p++) for (let f = 0; f < 8; f++) o.push([g.at(p, f, 0), BACK[f], p], [g.at(p, f, 1), P, p]); return o; },
        pawnDir: (p, t, i) => half(i) === p ? NO : SO,
        canDouble: (p, t, i) => half(i) === p && g.pfr[i][2] === 1,
        promotes: (p, t, j) => half(j) !== p && g.pfr[j][2] === 0,
        castles: castlesFor(p => [0, 1, 2, 3, 4, 5, 6, 7].map(f => g.at(p, f, 0)), 3),
        rules: "Три полудоски 8×4 сходятся в центре. Вертикали e–h ведут к соседу справа, a–d — к соседу слева; в центре сходятся шесть полей, и диагональ через центр раздваивается. Пешка идёт к чужому краю и становится ферзём на первой горизонтали соперника. Рокировка как в обычных шахматах. " + COMMON,
      };
    }
    v.game = game; v.shape = shape;
    return (cache[key] = v);
  }

  // ---------- rules engine ----------
  class MultiGame {
    constructor(v) {
      this.v = v; this.geo = v.geom; this.n = this.geo.n; this.np = v.players;
      this.board = new Int8Array(this.n);
      for (const [i, t, p] of v.setup()) this.board[i] = t | (p << 3);
      this.alive = new Array(this.np).fill(true);
      this.outWhy = new Array(this.np).fill(null);
      this.castle = v.castles ? v.castles.map(() => true) : [];
      this.turn = 0; this.history = []; this.log = []; this.quiet = 0; this.events = [];
      this.winner = -1; this.drawn = false;
      this.mark = new Int32Array(this.n); this.stamp = 0;
    }
    ray(i, d, fn) { // straight line from i in direction d; fn(cell, distance) returns true to go on
      const g = this.geo;
      let cur = i, dir = d;
      for (let k = 0; k < this.n; k++) {
        const j = g.step[cur * 4 + dir];
        if (j < 0 || j === i) return;
        dir = g.sdir[cur * 4 + dir]; cur = j;
        if (!fn(j, k)) return;
      }
    }
    dray(i, q, fn) { // diagonal line (may fork at the centre of the triangle)
      const g = this.geo, mark = this.mark, st = ++this.stamp;
      const walk = (cur, q, k) => {
        for (const [j, q2] of g.diag[cur * 4 + q]) {
          if (j === i || mark[j] === st) continue;
          mark[j] = st;
          if (fn(j, k)) walk(j, q2, k + 1);
        }
      };
      walk(i, q, 0);
    }
    pawnHits(j, p, t, target) {
      const f = this.v.pawnDir(p, t, j), g = this.geo;
      for (const q of [f, (f + 3) % 4]) for (const [x] of g.diag[j * 4 + q]) if (x === target) return true;
      return false;
    }
    // cheapest piece attacking cell i among the pieces of players for whom who(owner) is true (Infinity: none)
    attackBy(i, who) {
      const b = this.board, g = this.geo;
      let best = Infinity;
      const live = j => b[j] && who(b[j] >> 3);
      for (const j of g.knight[i]) if (live(j) && (b[j] & 7) === N) { best = ATT[N]; break; }
      for (let d = 0; d < 4; d++) this.ray(i, d, (j, k) => {
        if (!b[j]) return true;
        if (live(j)) { const t = b[j] & 7; if (t === R || t === Q || (t === K && k === 0)) best = Math.min(best, ATT[t]); }
        return false;
      });
      for (let q = 0; q < 4; q++) this.dray(i, q, (j, k) => {
        if (!b[j]) return true;
        if (live(j)) {
          const t = b[j] & 7;
          if (t === B || t === Q || (t === K && k === 0)) best = Math.min(best, ATT[t]);
          else if ((t === P || t === P2) && k === 0 && this.pawnHits(j, b[j] >> 3, t, i)) best = Math.min(best, ATT[P]);
        }
        return false;
      });
      return best;
    }
    attacked(i, p) { return this.attackBy(i, o => o !== p && this.alive[o]) < Infinity; }
    kingOf(p) { const k = K | (p << 3); for (let i = 0; i < this.n; i++) if (this.board[i] === k) return i; return -1; }
    inCheck(p) { const k = this.kingOf(p); return k >= 0 && this.attacked(k, p); }
    pseudo(p) {
      const out = [], b = this.board, g = this.geo, v = this.v;
      const add = (from, to, promo = 0) => out.push({ from, to, promo });
      const takeable = j => b[j] && (b[j] >> 3) !== p && (b[j] & 7) !== K;
      for (let i = 0; i < this.n; i++) {
        const c = b[i];
        if (!c || (c >> 3) !== p) continue;
        const t = c & 7;
        if (t === P || t === P2) {
          const f = v.pawnDir(p, t, i), j = g.step[i * 4 + f];
          if (j >= 0 && !b[j]) {
            add(i, j, v.promotes(p, t, j) ? Q : 0);
            if (v.canDouble(p, t, i)) { const j2 = g.step[j * 4 + g.sdir[i * 4 + f]]; if (j2 >= 0 && !b[j2]) add(i, j2, v.promotes(p, t, j2) ? Q : 0); }
          }
          for (const q of [f, (f + 3) % 4]) for (const [j2] of g.diag[i * 4 + q]) if (takeable(j2)) add(i, j2, v.promotes(p, t, j2) ? Q : 0);
        } else if (t === N || t === K) {
          for (const j of t === N ? g.knight[i] : g.kingN[i]) if (!b[j] || takeable(j)) add(i, j);
        } else {
          const visit = j => { if (!b[j]) { add(i, j); return true; } if (takeable(j)) add(i, j); return false; };
          if (t !== B) for (let d = 0; d < 4; d++) this.ray(i, d, visit);
          if (t !== R) for (let q = 0; q < 4; q++) this.dray(i, q, visit);
        }
      }
      if (v.castles) v.castles.forEach((c, k) => {
        if (c.p !== p || !this.castle[k] || b[c.king] !== (K | (p << 3)) || b[c.rook] !== (R | (p << 3))) return;
        if (c.empty.some(j => b[j]) || c.pass.some(j => this.attacked(j, p))) return;
        out.push({ from: c.king, to: c.kingTo, promo: 0, castle: k });
      });
      return out;
    }
    make(m) {
      const b = this.board, cap = b[m.to], moved = b[m.from];
      const rec = { m, cap, moved, castle: this.castle.slice(), quiet: this.quiet, rook: null };
      b[m.to] = m.promo ? (m.promo | (moved & 24)) : moved;
      b[m.from] = 0;
      if (m.castle != null) { const c = this.v.castles[m.castle]; rec.rook = [c.rook, c.rookTo, b[c.rook]]; b[c.rookTo] = b[c.rook]; b[c.rook] = 0; }
      if (this.v.castles) this.v.castles.forEach((c, k) => { if (this.castle[k] && [c.king, c.rook].some(x => x === m.from || x === m.to)) this.castle[k] = false; });
      const mt = moved & 7;
      this.quiet = cap || mt === P || mt === P2 ? 0 : this.quiet + 1;
      this.history.push(rec);
    }
    unmake() {
      const r = this.history.pop(), b = this.board;
      if (r.rook) { b[r.rook[0]] = r.rook[2]; b[r.rook[1]] = 0; }
      b[r.m.from] = r.moved; b[r.m.to] = r.cap;
      this.castle = r.castle; this.quiet = r.quiet;
    }
    legal(p = this.turn) {
      const out = [];
      for (const m of this.pseudo(p)) {
        this.make(m);
        const k = this.kingOf(p);
        if (k < 0 || !this.attacked(k, p)) out.push(m);
        this.unmake();
      }
      return out;
    }
    aliveCount() { return this.alive.filter(Boolean).length; }
    over() { return this.winner >= 0 || this.drawn; }
    find(from, to) { return this.legal().find(m => m.from === from && m.to === to) || null; }
    play(m) {
      const mover = this.turn;
      this.events = [];
      this.make(m);
      this.log.push({ m: [m.from, m.to, m.promo], player: mover });
      this.advance();
    }
    eliminate(p, why) { this.alive[p] = false; this.outWhy[p] = why; this.events.push([p, why]); }
    advance() {
      if (this.quiet >= 50 * this.aliveCount()) { this.drawn = true; return; }
      for (let k = 0; k < this.np; k++) {
        if (this.aliveCount() <= 1) break;
        this.turn = (this.turn + 1) % this.np;
        if (!this.alive[this.turn]) continue;
        if (this.legal(this.turn).length) break;
        this.eliminate(this.turn, this.inCheck(this.turn) ? "мат" : "пат");
      }
      if (this.aliveCount() <= 1) this.winner = this.alive.indexOf(true);
    }
    resign(p) {
      if (!this.alive[p] || this.over()) return;
      this.events = [];
      this.log.push({ m: null, player: p });
      this.eliminate(p, "сдались");
      if (this.turn === p) this.advance();
      if (this.aliveCount() <= 1) this.winner = this.alive.indexOf(true);
    }
  }

  // ---------- bot: one move deep, looks at what the others can take back ----------
  function botMove(game, rnd = Math.random) {
    const p = game.turn, moves = game.legal(p), b = game.board, g = game.geo;
    if (!moves.length) return null;
    const foe = o => o !== p && game.alive[o];
    let best = null, bestScore = -Infinity;
    for (const m of moves) {
      const cap = b[m.to], moved = b[m.from], mt = moved & 7;
      let s = 0;
      if (cap) s += game.alive[cap >> 3] ? VALUE[cap & 7] : VALUE[cap & 7] * 0.3;
      if (m.promo) s += 800;
      if (m.castle != null) s += 45;
      game.make(m);
      for (let o = 0; o < game.np; o++) {
        if (!foe(o)) continue;
        if (game.inCheck(o)) { s += 30; if (!game.legal(o).length) s += 3000; }
      }
      let worst = 0;
      for (let i = 0; i < game.n; i++) {
        const c = b[i];
        if (!c || (c >> 3) !== p || (c & 7) === K) continue;
        const att = game.attackBy(i, foe);
        if (att === Infinity) continue;
        const val = VALUE[c & 7], defended = game.attackBy(i, o => o === p) < Infinity;
        const loss = defended ? Math.max(0, val - att) : val;
        if (loss > worst) worst = loss;
      }
      s -= worst * 0.9;
      const dc = g.cent[m.to] - g.cent[m.from];
      if (mt === K) s += m.castle != null ? 0 : -dc * 40 - 12;
      else s += dc * (mt === Q ? 12 : 30);
      if (mt === P || mt === P2) s += 6;
      game.unmake();
      s += rnd() * 10;
      if (s > bestScore) { bestScore = s; best = m; }
    }
    return best;
  }

  // ---------- board views ----------
  const LIGHT = "#e9dcc4", DARK = "#a68d72";
  function cellFill(i, base, st) {
    if (st.checks.includes(i)) return "#ff6a5a";
    if (st.sel === i) return "#f6c84c";
    if (st.last && (st.last.from === i || st.last.to === i)) return base === LIGHT ? "#f3e58f" : "#cbbb5a";
    return base;
  }
  function pieceColors(game, c) { return game.alive[c >> 3] ? game.v.colors[c >> 3] : GREY; }
  function svgPiece(svg, game, c, x, y, fs) {
    const col = pieceColors(game, c), t = (c & 7) === P2 ? P : c & 7;
    for (const [filled, color] of [[true, col.fill], [false, col.line]])
      svg.append(UI.svg("text", { x, y: y + fs * 0.05, "font-size": fs, "text-anchor": "middle", "dominant-baseline": "middle", fill: color, "pointer-events": "none", class: "svgpc" }, UI.glyph(t, filled)));
  }
  function svgTarget(svg, x, y, r, capture) {
    svg.append(UI.svg("circle", capture
      ? { cx: x, cy: y, r: r * 0.9, fill: "none", stroke: "rgba(20,30,20,.5)", "stroke-width": r * 0.22, "pointer-events": "none" }
      : { cx: x, cy: y, r: r * 0.33, fill: "rgba(20,30,20,.42)", "pointer-events": "none" }));
  }
  function gridView(scr) { // square (cross) board, turned so that the viewer sits at the bottom
    const g = scr.v.geom, W = g.W, el = h("div", { class: "mgrid", style: { gridTemplateColumns: `repeat(${W}, 1fr)` } });
    const cells = [];
    for (let k = 0; k < W * W; k++) { const c = h("div", { class: "mcell" }); cells.push(c); el.append(c); }
    const toBoard = (col, row) => { let x = col, y = W - 1 - row; for (let r = 0; r < scr.viewer; r++) [x, y] = [y, W - 1 - x]; return [x, y]; };
    el.addEventListener("click", e => {
      const r = el.getBoundingClientRect();
      const [x, y] = toBoard(Math.floor((e.clientX - r.left) / r.width * W), Math.floor((e.clientY - r.top) / r.height * W));
      const i = g.at(x, y);
      if (i >= 0) scr.clickCell(i);
    });
    return {
      el,
      render(st) {
        const game = scr.g;
        for (let row = 0; row < W; row++) for (let col = 0; col < W; col++) {
          const [x, y] = toBoard(col, row), cell = cells[row * W + col], i = g.at(x, y);
          UI.clear(cell);
          if (i < 0) { cell.className = "mcell void"; cell.style.background = ""; continue; }
          cell.className = "mcell";
          cell.style.background = cellFill(i, (x + y) & 1 ? LIGHT : DARK, st);
          const c = game.board[i];
          if (c) cell.append(UI.piece((c & 7) === P2 ? P : c & 7, pieceColors(game, c)));
          if (st.targets.has(i)) cell.append(h("span", { class: st.targets.get(i) ? "ring" : "dot" }));
        }
      },
    };
  }
  function ringView(scr) { // circle board, turned so that the viewer's home is at the bottom
    const g = scr.v.geom, W = g.W, H = g.H, svg = UI.svg("svg", { viewBox: "-1.08 -1.08 2.16 2.16" });
    const el = h("div", { class: "mboard" }, svg);
    const R0 = 1, RING = 0.14;
    const ang = s => ((s + 0.5) - (8 * scr.viewer + 2)) * (Math.PI * 2 / W) + Math.PI / 2;
    const pt = (a, r) => [Math.cos(a) * r, Math.sin(a) * r];
    const sector = (s, y) => {
      const a0 = ang(s - 0.5), a1 = ang(s + 0.5), ro = R0 - y * RING, ri = ro - RING;
      const [x0, y0] = pt(a0, ro), [x1, y1] = pt(a1, ro), [x2, y2] = pt(a1, ri), [x3, y3] = pt(a0, ri);
      return `M${x0},${y0} A${ro},${ro} 0 0 1 ${x1},${y1} L${x2},${y2} A${ri},${ri} 0 0 0 ${x3},${y3} Z`;
    };
    svg.addEventListener("click", e => { const t = e.target.closest("[data-i]"); if (t) scr.clickCell(+t.getAttribute("data-i")); });
    return {
      el,
      render(st) {
        const game = scr.g;
        UI.clear(svg);
        svg.append(UI.svg("circle", { cx: 0, cy: 0, r: R0 + 0.04, fill: "#3b2a1e" }));
        svg.append(UI.svg("circle", { cx: 0, cy: 0, r: R0 - H * RING, fill: "#171a26", stroke: "#3b2a1e", "stroke-width": 0.02 }));
        for (let p = 0; p < game.np; p++) {
          const [lx, ly] = pt(ang(8 * p + 1.5), (R0 - H * RING) * 0.62);
          svg.append(UI.svg("text", { x: lx, y: ly, "font-size": 0.058, "text-anchor": "middle", "dominant-baseline": "middle", fill: game.alive[p] ? game.v.colors[p].fill : "#666" }, game.v.names[p]));
        }
        const later = [];
        for (let s = 0; s < W; s++) for (let y = 0; y < H; y++) {
          const i = g.at(s, y);
          svg.append(UI.svg("path", { d: sector(s, y), fill: cellFill(i, (s + y) & 1 ? LIGHT : DARK, st), stroke: "#5a4632", "stroke-width": 0.004, "data-i": i, style: "cursor:pointer" }));
          const [cx, cy] = pt(ang(s), R0 - (y + 0.5) * RING), size = Math.min(RING, (R0 - (y + 0.5) * RING) * 2 * Math.PI / W);
          later.push([i, cx, cy, size]);
        }
        for (const [i, cx, cy, size] of later) {
          if (game.board[i]) svgPiece(svg, game, game.board[i], cx, cy, size * 0.95);
          if (st.targets.has(i)) svgTarget(svg, cx, cy, size * 0.45, st.targets.get(i));
        }
      },
    };
  }
  function hexView(scr) { // triangle board, turned so that the viewer's half is at the bottom
    const g = scr.v.geom, svg = UI.svg("svg", { viewBox: "-1.2 -1.12 2.4 2.3" });
    const el = h("div", { class: "mboard" }, svg);
    const a = -scr.viewer * 2 * Math.PI / 3, ca = Math.cos(a), sa = Math.sin(a);
    const tf = pt => [pt[0] * ca - pt[1] * sa, -(pt[0] * sa + pt[1] * ca) + 0.12];
    const path = pts => "M" + pts.map(q => q[0].toFixed(4) + "," + q[1].toFixed(4)).join("L") + "Z";
    svg.addEventListener("click", e => { const t = e.target.closest("[data-i]"); if (t) scr.clickCell(+t.getAttribute("data-i")); });
    return {
      el,
      render(st) {
        const game = scr.g;
        UI.clear(svg);
        const frame = g.outline.map(pt => tf([pt[0] * 1.045, pt[1] * 1.045]));
        svg.append(UI.svg("path", { d: path(frame), fill: "#3b2a1e", stroke: "#2a1d14", "stroke-width": 0.02, "stroke-linejoin": "round" }));
        for (let i = 0; i < 96; i++) {
          const [, f, r] = g.pfr[i];
          svg.append(UI.svg("path", { d: path(g.poly[i].map(tf)), fill: cellFill(i, (f + r) & 1 ? LIGHT : DARK, st), stroke: "#5a4632", "stroke-width": 0.003, "data-i": i, style: "cursor:pointer" }));
        }
        for (let p = 0; p < 3; p++) {
          const [lx, ly] = tf([g.homes[p][0] * 1.13, g.homes[p][1] * 1.13]);
          svg.append(UI.svg("text", { x: lx, y: ly, "font-size": 0.065, "text-anchor": "middle", "dominant-baseline": "middle", fill: game.alive[p] ? game.v.colors[p].fill : "#666" }, game.v.names[p]));
        }
        for (let i = 0; i < 96; i++) {
          const [cx, cy] = tf(g.center[i]), size = g.size[i];
          if (game.board[i]) svgPiece(svg, game, game.board[i], cx, cy, size * 0.92);
          if (st.targets.has(i)) svgTarget(svg, cx, cy, size * 0.42, st.targets.get(i));
        }
      },
    };
  }

  // ---------- screen ----------
  const PLAYERS = { four: 4, three: 3 };
  class MultiScreen {
    // opts: { variant: "four" | "three", mode: "local" | "online" }
    constructor(root, opts) {
      this.root = root; this.game = opts.variant; this.mode = opts.mode; this.np = PLAYERS[this.game];
      const cfg = UI.store.get("multi." + this.game, null) || {};
      this.shape = SHAPES[this.game].some(s => s.id === cfg.shape) ? cfg.shape : SHAPES[this.game][0].id;
      this.kinds = Array.isArray(cfg.kinds) && cfg.kinds.length === this.np ? cfg.kinds : Array.from({ length: this.np }, (_, i) => (i ? "bot" : "human"));
      this.gen = 0;
      this.build();
      if (this.mode === "online") this.attachNet();
      else if (!this.restore()) { this.newGame(); if (!cfg.shape) this.setupDialog(); }
    }
    build() {
      const Rt = UI.clear(this.root);
      this.boardHost = h("div", { class: "board-host" });
      this.status = h("div", { class: "status" });
      this.seatsEl = h("div", { class: "seats" });
      this.info = h("div", { class: "muted" });
      this.rulesText = h("p");
      this.netPanel = h("div", { class: "net-panel hidden" });
      Rt.append(h("div", { class: "game" },
        h("div", { class: "board-col" }, this.boardHost),
        h("div", { class: "side-col" }, this.status, this.seatsEl,
          h("div", { class: "btnrow" },
            h("button", { class: "btn small", onclick: () => this.setupDialog() }, this.mode === "online" ? "Реванш" : "Новая игра"),
            this.mode === "online" ? null : h("button", { class: "btn small", onclick: () => this.undo() }, "↶ Ход назад"),
            h("button", { class: "btn small danger", onclick: () => this.resign() }, "Сдаться")),
          this.info,
          h("details", { class: "rules" }, h("summary", null, "Правила"), this.rulesText),
          this.netPanel)));
    }
    newGame(moves) {
      this.gen++; this.busy = false;
      this.v = variant(this.game, this.shape);
      this.g = new MultiGame(this.v);
      for (const mv of moves || []) {
        if (mv[0] === "R") { this.g.resign(mv[1]); continue; }
        const m = this.g.over() ? null : this.g.find(mv[0], mv[1]);
        if (!m) break;
        this.g.play(m);
      }
      this.sel = null; this.targets = new Map();
      this.viewer = this.mode === "online" ? Math.max(0, Net.seat) : Math.max(0, this.kinds.indexOf("human"));
      const kind = this.v.geom.kind;
      this.view = kind === "cross" ? gridView(this) : kind === "ring" ? ringView(this) : hexView(this);
      UI.clear(this.boardHost).append(this.view.el);
      this.rulesText.textContent = this.v.rules;
      this.save();
      this.render();
      this.maybeBot();
    }
    destroy() { this.gen++; if (this.unsub) this.unsub(); }
    // a local game survives a page reload
    save() {
      if (this.mode === "online") return;
      UI.store.set("multi." + this.game + ".game", this.g.over() || !this.g.log.length ? null : { shape: this.shape, kinds: this.kinds, moves: this.g.log.map(e => e.m || ["R", e.player]) });
    }
    restore() {
      const s = UI.store.get("multi." + this.game + ".game", null);
      if (!s || !Array.isArray(s.moves) || !s.moves.length || !SHAPES[this.game].some(x => x.id === s.shape)) return false;
      this.shape = s.shape;
      if (Array.isArray(s.kinds) && s.kinds.length === this.np) this.kinds = s.kinds;
      this.newGame(s.moves);
      return true;
    }
    isHuman(p) { return this.mode === "online" ? p === Net.seat : this.kinds[p] === "human"; }
    isBotSeat(p) {
      if (this.mode === "online") { const r = Net.room; return !!(r && r.players[p] && r.players[p].bot && Net.isHost()); }
      return this.kinds[p] === "bot";
    }
    allSeated() {
      if (this.mode !== "online") return true;
      const r = Net.room;
      for (let p = 0; p < this.np; p++) if (!r || !r.players[p]) return false;
      return true;
    }
    canAct() { return !this.g.over() && this.isHuman(this.g.turn) && this.allSeated() && !this.busy; }
    clickCell(i) {
      if (!this.canAct()) return;
      const g = this.g, c = g.board[i];
      if (this.sel != null && this.targets.has(i)) {
        const m = g.find(this.sel, i);
        this.sel = null; this.targets = new Map();
        if (m) this.doMove(m); else this.render();
        return;
      }
      if (c && (c >> 3) === g.turn && this.sel !== i) {
        this.sel = i; this.targets = new Map();
        for (const m of g.legal()) if (m.from === i) this.targets.set(m.to, !!g.board[m.to]);
      } else { this.sel = null; this.targets = new Map(); }
      this.render();
    }
    doMove(m, bySeat) {
      if (this.mode === "online") { Net.act({ type: "move", m: [m.from, m.to, m.promo] }, bySeat); return; }
      this.apply(m);
    }
    apply(m) {
      const g = this.g, cap = g.board[m.to];
      g.play(m);
      this.announce();
      let check = false;
      for (let o = 0; o < g.np; o++) if (g.alive[o] && g.inCheck(o)) check = true;
      UI.sound.play(g.events.length || check ? "check" : cap ? "capture" : "move");
      this.save(); this.render(); this.maybeBot();
    }
    announce() {
      const g = this.g;
      for (const [p, why] of g.events) UI.toast(`${this.v.names[p]} выбывают: ${why}`, 3500);
      if (g.over()) { UI.sound.play("end"); UI.toast(this.resultText(), 6000); }
    }
    resultText() {
      const g = this.g;
      return g.winner >= 0 ? `Победили ${this.v.names[g.winner]}!` : g.drawn ? "Ничья: 50 ходов без взятий и ходов пешками" : "Игра окончена";
    }
    maybeBot() {
      const g = this.g, gen = this.gen;
      if (g.over() || !this.isBotSeat(g.turn) || !this.allSeated() || this.busy) return;
      this.busy = true;
      setTimeout(() => {
        this.busy = false;
        if (gen !== this.gen || g !== this.g || g.over() || !this.isBotSeat(g.turn)) return;
        const m = botMove(g);
        if (m) this.doMove(m, g.turn);
      }, this.mode === "online" ? 450 : 350);
    }
    undo() {
      if (this.mode === "online" || !this.g.log.length) return;
      const log = this.g.log;
      let n = log.length - 1;
      while (n > 0 && !this.isHuman(log[n].player)) n--;
      if (!this.isHuman(log[n].player)) return;
      this.newGame(log.slice(0, n).map(e => e.m || ["R", e.player]));
    }
    resign() {
      const g = this.g;
      if (g.over()) return;
      if (this.mode === "online") {
        if (Net.seat < 0 || !g.alive[Net.seat]) return;
        UI.modal("Сдаться?", null, [{ text: "Нет", value: false }, { text: "Сдаться", value: true, cls: "danger" }]).then(ok => { if (ok) Net.act({ type: "resign" }); });
        return;
      }
      const p = g.turn;
      if (!this.isHuman(p)) return;
      g.resign(p);
      this.announce();
      this.save(); this.render(); this.maybeBot();
    }
    async setupDialog() {
      if (this.mode === "online") {
        const ok = await UI.modal("Реванш", h("p", null, "Начать новую игру в этой комнате?"), [{ text: "Отмена", value: false }, { text: "Начать", value: true, cls: "primary" }]);
        if (ok) Net.restart(false);
        return;
      }
      let shape = this.shape;
      const kinds = this.kinds.slice(), v = () => variant(this.game, shape);
      const shapeSeg = h("div", { class: "seg" }), rows = h("div", { class: "seats" });
      const draw = () => {
        UI.clear(shapeSeg).append(...SHAPES[this.game].map(s => h("button", { class: "seg-btn" + (s.id === shape ? " on" : ""), onclick: () => { shape = s.id; draw(); } },
          h("b", null, s.title), h("div", { class: "small" }, s.sub))));
        UI.clear(rows);
        kinds.forEach((k, p) => rows.append(h("div", { class: "seat" },
          h("span", { class: "sw", style: { background: v().colors[p].fill } }), h("span", { class: "grow" }, v().names[p]),
          h("div", { class: "seg" }, ["human", "bot"].map(x => h("button", { class: "seg-btn" + (k === x ? " on" : ""), onclick: () => { kinds[p] = x; draw(); } }, x === "human" ? "Человек" : "Бот"))))));
      };
      draw();
      const ok = await UI.modal("Новая игра", h("div", { class: "setup" },
        h("label", { class: "lbl" }, "Доска"), shapeSeg,
        h("label", { class: "lbl" }, "Кто играет (люди ходят по очереди на этом устройстве)"), rows,
        h("p", { class: "muted small" }, "С друзьями по сети — «Игра по сети» на главном экране.")),
      [{ text: "Отмена", value: false }, { text: "Начать", value: true, cls: "primary" }]);
      if (!ok) return;
      this.shape = shape; this.kinds = kinds;
      UI.store.set("multi." + this.game, { shape, kinds });
      this.newGame();
    }

    // ----- online -----
    attachNet() {
      this.netPanel.classList.remove("hidden");
      this.chatLog = h("div", { class: "chat-log" });
      const input = h("input", { class: "inp", placeholder: "Сообщение…", maxlength: 300, onkeydown: e => { if (e.key === "Enter" && input.value.trim()) { Net.chat(input.value.trim()); input.value = ""; } } });
      this.roomInfo = h("div", { class: "room-info" });
      this.netPanel.append(this.roomInfo, this.chatLog, input);
      this.unsub = Net.on(m => {
        if (m.t === "room") this.syncFromNet();
        else if (m.t === "act") this.onAct(m);
        else if (m.t === "chat") { this.chatLog.append(h("div", { class: "chat-msg" }, h("b", null, m.name + ": "), m.text)); this.chatLog.scrollTop = 1e9; UI.sound.play("notify"); }
      });
      this.syncFromNet();
    }
    syncFromNet() {
      const r = Net.room;
      if (!r) return;
      const shape = r.opts && SHAPES[this.game].some(s => s.id === r.opts.shape) ? r.opts.shape : SHAPES[this.game][0].id;
      if (this.round !== r.round || !this.g || shape !== this.shape || Net.log.length < (this.applied || 0) || this.viewer !== Math.max(0, Net.seat)) {
        this.round = r.round; this.shape = shape; this.applied = 0;
        this.newGame();
      }
      for (let k = this.applied; k < Net.log.length; k++) this.applyNet(Net.log[k], true);
      this.applied = Net.log.length;
      this.render(); this.maybeBot();
    }
    onAct(m) {
      if (this.applied !== m.n) { this.syncFromNet(); return; }
      this.applied = m.n + 1;
      this.applyNet({ a: m.a, seat: m.seat }, false);
    }
    applyNet(e, silent) {
      const a = e.a || {}, g = this.g;
      if (a.type === "move" && Array.isArray(a.m) && e.seat === g.turn && !g.over()) {
        const m = g.find(a.m[0], a.m[1]);
        if (!m) return;
        this.sel = null; this.targets = new Map();
        if (silent) g.play(m); else this.apply(m);
      } else if (a.type === "resign" && g.alive[e.seat] && !g.over()) {
        g.resign(e.seat);
        if (!silent) { this.announce(); this.render(); this.maybeBot(); }
      }
    }

    render() {
      const g = this.g, last = g.log.length ? g.log[g.log.length - 1].m : null;
      const checks = [];
      for (let p = 0; p < g.np; p++) if (g.alive[p] && g.inCheck(p)) checks.push(g.kingOf(p));
      this.view.render({ sel: this.sel, targets: this.targets, last: last && { from: last[0], to: last[1] }, checks });
      const r = this.mode === "online" ? Net.room : null;
      UI.clear(this.seatsEl);
      for (let p = 0; p < g.np; p++) {
        let who;
        if (this.mode === "online") who = r && r.players[p] ? r.players[p].name + (r.players[p].bot || r.players[p].online ? "" : " (не в сети)") : "свободно";
        else who = this.kinds[p] === "bot" ? "Бот" : "Человек";
        if (this.mode === "online" && p === Net.seat) who += " (вы)";
        const canBot = this.mode === "online" && Net.isHost() && !g.log.length && r && (!r.players[p] || r.players[p].bot) && p !== Net.seat;
        this.seatsEl.append(h("div", { class: "seat" + (g.turn === p && !g.over() ? " turn" : "") + (g.alive[p] ? "" : " out") },
          h("span", { class: "sw", style: { background: this.v.colors[p].fill } }),
          h("span", { class: "grow" }, h("b", null, this.v.names[p]), " · ", who, g.outWhy[p] ? ` (${g.outWhy[p]})` : ""),
          canBot ? h("button", { class: "btn small", onclick: () => Net.toggleBot(p) }, r.players[p] ? "Убрать бота" : "+ Бот") : null));
      }
      let s;
      if (g.over()) s = this.resultText();
      else if (!this.allSeated()) s = "Ждём игроков… Хозяин комнаты может посадить ботов на свободные места.";
      else s = `Ходят ${this.v.names[g.turn]}` + (g.inCheck(g.turn) ? " — шах!" : "") + (this.isHuman(g.turn) ? "" : "…");
      this.status.textContent = s;
      const sh = SHAPES[this.game].find(x => x.id === this.shape);
      this.info.textContent = `Доска: ${sh.title.toLowerCase()} (${sh.sub}) · ходов: ${g.log.filter(e => e.m).length}`;
      if (this.roomInfo && r) UI.clear(this.roomInfo).append(h("div", null, "Комната ", h("b", { class: "code" }, r.code), " — друзья входят по этому коду"));
    }
  }

  S.MultiGame = MultiGame;
  S.multiVariant = variant;
  S.multiBotMove = botMove;
  S.MULTI_SHAPES = SHAPES;
  S.FourGame = class extends MultiScreen { constructor(root, opts) { super(root, Object.assign({}, opts, { variant: "four" })); } };
  S.ThreeGame = class extends MultiScreen { constructor(root, opts) { super(root, Object.assign({}, opts, { variant: "three" })); } };
})(globalThis.Sokol);
