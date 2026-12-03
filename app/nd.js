// Chess in more dimensions: "3D" is Raumschach on a 5×5×5 cube, "4D" a 4×4×4×4 tesseract.
// The board is drawn in 2D (boards inside boards) or in 3D (levels stacked in space, a fourth axis as a row of
// cubes); any game axis can be put on any screen axis and mirrored.
// The rules part (NDBoard, think) has no DOM code: it also runs inside a Web Worker for the bot.
(function (S) {
  "use strict";
  const UI = S.UI, Net = S.Net;
  const h = (...a) => UI.h(...a);
  const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6, U = 7, DR = 8;
  const VAL = [0, 100, 290, 330, 480, 1050, 0, 300, 290];
  const CENW = [0, 0, 30, 18, 8, 10, 0, 18, 18];
  const LETTER = ["", "", "К", "С", "Л", "Ф", "Кр", "Е", "Д"];
  const PNAME = ["", "пешка", "конь", "слон", "ладья", "ферзь", "король", "единорог", "дракон"];
  const GLYPH = [0, 1, 2, 3, 4, 5, 6, 3, 3], BADGE = ["", "", "", "", "", "", "", "3", "4"];
  const MATE = 100000;

  const SPECS = {
    raum: {
      id: "raum", D: 3, S: 5, pawnAxes: [1, 2],
      axes: [{ key: "X", name: "вертикали", one: "вертикаль", vals: "abcde" }, { key: "Y", name: "горизонтали", one: "горизонталь", vals: "12345" }, { key: "Z", name: "уровни", one: "уровень", vals: "ABCDE" }],
      setup() {
        const o = [], row = (z, y, list, col) => list.forEach((t, x) => o.push([[x, y, z], t, col]));
        row(0, 0, [R, N, K, N, R], 0); row(0, 1, [P, P, P, P, P], 0); row(1, 0, [B, U, Q, B, U], 0); row(1, 1, [P, P, P, P, P], 0);
        row(4, 4, [R, N, K, N, R], 1); row(4, 3, [P, P, P, P, P], 1); row(3, 4, [B, U, Q, B, U], 1); row(3, 3, [P, P, P, P, P], 1);
        return o;
      },
      rules: "Раумшах (1907): куб 5×5×5 из пяти досок-уровней A–E. Ладья ходит вдоль одной оси, слон — по диагонали в плоскости (меняются 2 координаты), единорог — по диагонали куба (меняются все 3), ферзь — любой из этих линий, король — на одно поле в любую из 26 сторон, конь — на 2 поля по одной оси и на 1 по другой. Пешка ходит на одно поле вперёд или вверх (чёрные — вниз), бьёт вперёд или вверх со сдвигом вбок, а также вперёд-вверх; становится ферзём на последней горизонтали последнего уровня. Короля не съедают: мат — победа, пат — ничья.",
    },
    hyper: {
      id: "hyper", D: 4, S: 4, pawnAxes: [1, 2, 3],
      axes: [{ key: "X", name: "вертикали", one: "вертикаль", vals: "abcd" }, { key: "Y", name: "горизонтали", one: "горизонталь", vals: "1234" }, { key: "Z", name: "уровни", one: "уровень", vals: "ABCD" }, { key: "W", name: "миры", one: "мир", vals: "αβγδ" }],
      setup() {
        const o = [], blocks = [[0, 0, [R, N, N, R]], [0, 1, [B, K, Q, B]], [1, 0, [U, N, N, U]], [1, 1, [R, DR, DR, R]]];
        for (const [z, w, list] of blocks) list.forEach((t, x) => {
          o.push([[x, 0, z, w], t, 0], [[x, 1, z, w], P, 0]);
          o.push([[x, 3, 3 - z, 3 - w], t, 1], [[x, 2, 3 - z, 3 - w], P, 1]);
        });
        return o;
      },
      rules: "Тессеракт 4×4×4×4: 256 полей и четыре оси X, Y, Z, W. Ладья ходит вдоль одной оси, слон меняет 2 координаты сразу, единорог — 3, дракон — все 4, ферзь — любой такой линией, король — на одно поле в любую из 80 сторон, конь — на 2 по одной оси и на 1 по другой. Пешка ходит на одно поле вперёд по Y, Z или W, бьёт вперёд со сдвигом вбок или по двум «передним» осям сразу и становится ферзём в дальнем углу (Y, Z и W на краю). Короля не съедают: мат — победа, пат — ничья.",
    },
  };

  // ---------- geometry ----------
  const geoCache = {};
  function geoFor(spec) {
    if (geoCache[spec.id]) return geoCache[spec.id];
    const D = spec.D, Sz = spec.S, n = Sz ** D, stride = [];
    for (let k = 0; k < D; k++) stride.push(Sz ** k);
    const coord = new Int8Array(n * D);
    for (let i = 0; i < n; i++) for (let k = 0, t = i; k < D; k++, t = Math.floor(t / Sz)) coord[i * D + k] = t % Sz;
    const idx = c => c.reduce((s, x, k) => s + x * stride[k], 0);
    const inside = c => c.every(x => x >= 0 && x < Sz);
    const at = i => Array.from(coord.subarray(i * D, i * D + D));
    const dirs = [];
    (function rec(v, k) { if (k === D) { if (v.some(x => x)) dirs.push(v.slice()); return; } for (const x of [-1, 0, 1]) { v[k] = x; rec(v, k + 1); } })(new Array(D).fill(0), 0);
    const nd = dirs.length, kind = dirs.map(v => v.filter(x => x).length);
    const rays = new Array(n * nd);
    for (let i = 0; i < n; i++) for (let d = 0; d < nd; d++) {
      const c = at(i), out = [];
      for (;;) { for (let k = 0; k < D; k++) c[k] += dirs[d][k]; if (!inside(c)) break; out.push(idx(c)); }
      rays[i * nd + d] = Int16Array.from(out);
    }
    const dirOf = v => dirs.findIndex(w => w.every((x, k) => x === v[k]));
    const opp = dirs.map(v => dirOf(v.map(x => -x)));
    const knight = [];
    for (let i = 0; i < n; i++) {
      const out = [];
      for (let a = 0; a < D; a++) for (let b = 0; b < D; b++) if (a !== b) for (const sa of [-2, 2]) for (const sb of [-1, 1]) {
        const c = at(i); c[a] += sa; c[b] += sb;
        if (inside(c)) out.push(idx(c));
      }
      knight.push(Int16Array.from(out));
    }
    // which directions each piece slides along (by the number of axes that change)
    const dirsFor = [];
    for (let t = 0; t <= 8; t++) dirsFor[t] = [];
    for (let d = 0; d < nd; d++) {
      const k = kind[d];
      dirsFor[Q].push(d); dirsFor[K].push(d);
      if (k === 1) dirsFor[R].push(d); else if (k === 2) dirsFor[B].push(d); else if (k === 3) dirsFor[U].push(d); else dirsFor[DR].push(d);
    }
    const slider = [];
    for (let d = 0; d < nd; d++) { slider[d] = []; for (const t of [R, B, U, DR]) if (dirsFor[t].includes(d)) slider[d].push(t); }
    const push = [[], []], cap = [[], []], capSet = [new Uint8Array(nd), new Uint8Array(nd)];
    for (const col of [0, 1]) {
      const sg = col ? -1 : 1;
      for (const a of spec.pawnAxes) {
        const v = new Array(D).fill(0); v[a] = sg;
        push[col].push(dirOf(v));
        for (const sx of [-1, 1]) { const w = v.slice(); w[0] = sx; cap[col].push(dirOf(w)); }
        for (const b of spec.pawnAxes) if (b > a) { const w = v.slice(); w[b] = sg; cap[col].push(dirOf(w)); }
      }
      for (const d of cap[col]) capSet[col][d] = 1;
    }
    const mid = (Sz - 1) / 2, cen = new Float32Array(n), adv = [new Float32Array(n), new Float32Array(n)], promo = [new Uint8Array(n), new Uint8Array(n)];
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let k = 0; k < D; k++) s += Math.abs(coord[i * D + k] - mid);
      cen[i] = 1 - s / (mid * D);
      let a0 = 0, a1 = 0, p0 = 1, p1 = 1;
      for (const a of spec.pawnAxes) { const x = coord[i * D + a]; a0 += x; a1 += Sz - 1 - x; if (x !== Sz - 1) p0 = 0; if (x !== 0) p1 = 0; }
      adv[0][i] = a0; adv[1][i] = a1; promo[0][i] = p0; promo[1][i] = p1;
    }
    return (geoCache[spec.id] = { n, D, Sz, coord, idx, at, dirs, nd, kind, rays, opp, knight, dirsFor, push, cap, capSet, cen, adv, promo });
  }

  // ---------- rules ----------
  class NDBoard {
    constructor(spec) {
      this.spec = spec; this.geo = geoFor(spec);
      this.board = new Int8Array(this.geo.n);
      for (const [c, t, col] of spec.setup()) this.board[this.geo.idx(c)] = t | (col << 4);
      this.turn = 0; this.hist = []; this.quiet = 0; this.king = [-1, -1];
      this.findKings();
    }
    findKings() { for (let i = 0; i < this.geo.n; i++) { const c = this.board[i]; if ((c & 15) === K) this.king[c >> 4] = i; } }
    load(board, turn, quiet) { this.board.set(board); this.turn = turn; this.quiet = quiet || 0; this.hist = []; this.findKings(); }
    attacked(i, by) {
      if (i < 0) return false;
      const b = this.board, g = this.geo, nd = g.nd;
      for (const j of g.knight[i]) { const x = b[j]; if (x && (x >> 4) === by && (x & 15) === N) return true; }
      for (let d = 0; d < nd; d++) {
        const r = g.rays[i * nd + d];
        for (let s = 0; s < r.length; s++) {
          const x = b[r[s]];
          if (!x) continue;
          if ((x >> 4) === by) {
            const t = x & 15, k = g.kind[d];
            if (t === Q || (t === R && k === 1) || (t === B && k === 2) || (t === U && k === 3) || (t === DR && k === 4)) return true;
            if (s === 0 && (t === K || (t === P && g.capSet[by][g.opp[d]]))) return true;
          }
          break;
        }
      }
      return false;
    }
    inCheck(col = this.turn) { return this.attacked(this.king[col], col ^ 1); }
    gen(col, capsOnly = false) {
      const b = this.board, g = this.geo, nd = g.nd, out = [];
      const foe = x => x && (x >> 4) !== col && (x & 15) !== K; // a king is never captured
      for (let i = 0; i < g.n; i++) {
        const c = b[i];
        if (!c || (c >> 4) !== col) continue;
        const t = c & 15;
        if (t === P) {
          for (const d of g.push[col]) {
            const r = g.rays[i * nd + d];
            if (r.length && !b[r[0]] && (!capsOnly || g.promo[col][r[0]])) out.push({ from: i, to: r[0], promo: g.promo[col][r[0]] ? Q : 0 });
          }
          for (const d of g.cap[col]) { const r = g.rays[i * nd + d]; if (r.length && foe(b[r[0]])) out.push({ from: i, to: r[0], promo: g.promo[col][r[0]] ? Q : 0 }); }
        } else if (t === N) {
          for (const j of g.knight[i]) { const x = b[j]; if (x ? foe(x) : !capsOnly) out.push({ from: i, to: j, promo: 0 }); }
        } else {
          for (const d of g.dirsFor[t]) {
            const r = g.rays[i * nd + d], len = t === K ? Math.min(1, r.length) : r.length;
            for (let s = 0; s < len; s++) {
              const x = b[r[s]];
              if (!x) { if (!capsOnly) out.push({ from: i, to: r[s], promo: 0 }); continue; }
              if (foe(x)) out.push({ from: i, to: r[s], promo: 0 });
              break;
            }
          }
        }
      }
      return out;
    }
    make(m) {
      const b = this.board, moved = b[m.from], cap = b[m.to];
      this.hist.push([m.from, m.to, moved, cap, this.quiet]);
      b[m.to] = m.promo ? (m.promo | (moved & 16)) : moved;
      b[m.from] = 0;
      if ((moved & 15) === K) this.king[moved >> 4] = m.to;
      this.quiet = cap || (moved & 15) === P ? 0 : this.quiet + 1;
      this.turn ^= 1;
    }
    unmake() {
      const [f, t, moved, cap, q] = this.hist.pop(), b = this.board;
      b[f] = moved; b[t] = cap; this.quiet = q; this.turn ^= 1;
      if ((moved & 15) === K) this.king[moved >> 4] = f;
    }
    makeLegal(m) {
      const col = this.turn;
      this.make(m);
      if (this.attacked(this.king[col], col ^ 1)) { this.unmake(); return false; }
      return true;
    }
    legal() {
      const out = [];
      for (const m of this.gen(this.turn)) if (this.makeLegal(m)) { out.push(m); this.unmake(); }
      return out;
    }
    status() {
      if (!this.legal().length) return this.inCheck() ? { result: this.turn ? "1-0" : "0-1", reason: "мат" } : { result: "1/2-1/2", reason: "пат" };
      if (this.quiet >= 100) return { result: "1/2-1/2", reason: "50 ходов без взятий и ходов пешками" };
      if (!this.board.some(c => c && (c & 15) !== K)) return { result: "1/2-1/2", reason: "остались одни короли" };
      return null;
    }
    evaluate() { // from the side to move
      const b = this.board, g = this.geo;
      let s = 0;
      for (let i = 0; i < g.n; i++) {
        const c = b[i];
        if (!c) continue;
        const t = c & 15, col = c >> 4;
        let v = VAL[t];
        if (t === P) v += g.adv[col][i] * 9; else if (t !== K) v += g.cen[i] * CENW[t];
        s += col ? -v : v;
      }
      return this.turn ? -s : s;
    }
  }

  // ---------- bot: iterative deepening alpha-beta with captures-only quiescence ----------
  function think(req) {
    const spec = SPECS[req.spec], g = new NDBoard(spec);
    g.load(req.board, req.turn, req.quiet);
    // noise: random spread (centipawns) for weaker levels. The root window is widened by it, so every move that can
    // win the draw gets an exact score; a refuted move only gets an upper bound and can never be picked by chance.
    const deadline = Date.now() + (req.timeMs || 600), noise = req.noise || 0;
    let nodes = 0, stop = false;
    const order = moves => {
      for (const m of moves) { const v = g.board[m.to]; m.o = (v ? VAL[v & 15] * 16 - VAL[g.board[m.from] & 15] / 8 : 0) + (m.promo ? 5000 : 0); }
      moves.sort((a, b) => b.o - a.o);
      return moves;
    };
    function qs(alpha, beta, depth) {
      nodes++;
      const stand = g.evaluate();
      if (stand >= beta) return stand;
      if (stand > alpha) alpha = stand;
      if (depth <= 0) return alpha;
      for (const m of order(g.gen(g.turn, true))) {
        if (!g.makeLegal(m)) continue;
        const s = -qs(-beta, -alpha, depth - 1);
        g.unmake();
        if (s >= beta) return s;
        if (s > alpha) alpha = s;
      }
      return alpha;
    }
    function ab(depth, alpha, beta, ply) {
      if ((++nodes & 1023) === 0 && Date.now() > deadline) stop = true;
      if (stop) return 0;
      if (depth <= 0) return qs(alpha, beta, 4);
      let legal = 0, best = -Infinity;
      for (const m of order(g.gen(g.turn))) {
        if (!g.makeLegal(m)) continue;
        legal++;
        const s = -ab(depth - 1, -beta, -alpha, ply + 1);
        g.unmake();
        if (stop) return 0;
        if (s > best) best = s;
        if (s > alpha) alpha = s;
        if (alpha >= beta) break;
      }
      if (!legal) return g.inCheck() ? -MATE + ply : 0;
      return best;
    }
    const root = order(g.legal());
    if (!root.length) return { id: req.id, move: null };
    let best = root[0], bestScore = 0, depthDone = 0;
    for (const m of root) m.score = 0;
    for (let d = 1; d <= 8 && !stop; d++) {
      let alpha = -Infinity, cur = null, curScore = -Infinity;
      for (const m of root) {
        g.make(m);
        let s = -ab(d - 1, -Infinity, -(alpha - noise), 1);
        g.unmake();
        if (stop) break;
        if (noise) s += Math.round((Math.random() - 0.5) * noise);
        m.score = s;
        if (req.trace) req.trace(d, m, s);
        if (s > curScore) { curScore = s; cur = m; }
        if (s > alpha) alpha = s;
      }
      if (cur && (!stop || curScore >= bestScore)) { best = cur; bestScore = curScore; depthDone = stop ? depthDone : d; }
      if (stop) break;
      root.sort((a, b) => b.score - a.score);
      if (Math.abs(bestScore) > MATE - 200) break;
    }
    return { id: req.id, move: { from: best.from, to: best.to, promo: best.promo }, score: bestScore, depth: depthDone, nodes };
  }

  // ---------- naming ----------
  function cellName(spec, i) {
    const g = geoFor(spec), c = g.at(i), ax = spec.axes;
    return spec.D === 3 ? ax[2].vals[c[2]] + ax[0].vals[c[0]] + ax[1].vals[c[1]] : ax[2].vals[c[2]] + ax[3].vals[c[3]] + ax[0].vals[c[0]] + ax[1].vals[c[1]];
  }
  function moveText(spec, b, m) { // before the move is made
    const t = b.board[m.from] & 15, cap = b.board[m.to];
    return (LETTER[t] ? LETTER[t] + " " : "") + cellName(spec, m.from) + (cap ? "×" : "–") + cellName(spec, m.to) + (m.promo ? "=Ф" : "");
  }

  // ---------- views ----------
  const SLOTS2D = ["→ внутри доски", "↑ внутри доски", "→ доски в ряд", "↑ доски столбиком"];
  const SLOTS3D = ["→ ширина", "↑ высота (этажи)", "↗ глубина", "⧉ отдельные кубы"];
  const WHITE_PC = { fill: "#fbf8f1", line: "#1d1d1d" }, BLACK_PC = { fill: "#262626", line: "#0b0b0b" };
  const LIGHT = "#e9dcc4", DARK = "#a68d72";
  function slotsOf(map, D) { const axisOf = [-1, -1, -1, -1]; for (let a = 0; a < D; a++) axisOf[map[a]] = a; return axisOf; }

  function view2d(scr) {
    const el = h("div", { class: "ndboard" });
    let cells = null, key = "";
    const layout = () => {
      const g = scr.b.geo, Sz = g.Sz, D = g.D, ax = scr.spec.axes, mir = scr.axes.mirror;
      const axisOf = slotsOf(scr.axes.map2d, D);
      const val = (i, a) => { const x = g.coord[i * D + a]; return mir[a] ? Sz - 1 - x : x; };
      const nOX = axisOf[2] >= 0 ? Sz : 1, nOY = axisOf[3] >= 0 ? Sz : 1;
      let cols = nOX, rows = nOY, wrap = null;
      if ((nOX === 1) !== (nOY === 1)) { const n = nOX * nOY; cols = Math.ceil(Math.sqrt(n)); rows = Math.ceil(n / cols); wrap = nOX > 1 ? "x" : "y"; }
      const iw = axisOf[0] >= 0 ? Sz : 1, ih = axisOf[1] >= 0 ? Sz : 1, GAP = 0.55, LAB = 0.8;
      const W = cols * iw + (cols - 1) * GAP, H = rows * (ih + LAB) + (rows - 1) * GAP;
      UI.clear(el);
      el.style.aspectRatio = W + " / " + H;
      el.style.width = W >= H ? "100%" : (100 * W / H) + "%";
      const pct = (v, tot) => (100 * v / tot) + "%";
      const boardPos = i => {
        const ox = axisOf[2] >= 0 ? val(i, axisOf[2]) : 0, oy = axisOf[3] >= 0 ? val(i, axisOf[3]) : 0;
        if (!wrap) return [ox, rows - 1 - oy];
        const k = wrap === "x" ? ox : oy;
        return wrap === "x" ? [k % cols, Math.floor(k / cols)] : [k % cols, rows - 1 - Math.floor(k / cols)];
      };
      const frames = new Map();
      cells = new Array(g.n);
      for (let i = 0; i < g.n; i++) {
        const [bc, br] = boardPos(i), fk = bc + "," + br;
        const ix = axisOf[0] >= 0 ? val(i, axisOf[0]) : 0, iy = axisOf[1] >= 0 ? val(i, axisOf[1]) : 0;
        const x0 = bc * (iw + GAP), y0 = br * (ih + LAB + GAP) + LAB;
        if (!frames.has(fk)) {
          const parts = [];
          for (const s of [2, 3]) if (axisOf[s] >= 0) { const a = axisOf[s]; parts.push(ax[a].one + " " + ax[a].vals[g.coord[i * D + a]]); }
          frames.set(fk, true);
          el.append(h("div", { class: "ndframe", style: { left: pct(x0 - 0.08, W), top: pct(y0 - 0.08, H), width: pct(iw + 0.16, W), height: pct(ih + 0.16, H) } }));
          el.append(h("div", { class: "ndlabel", style: { left: pct(x0, W), top: pct(y0 - LAB, H), width: pct(iw, W), height: pct(LAB * 0.92, H) } }, parts.join(" · ")));
        }
        const cell = h("div", { class: "ndcell", style: { left: pct(x0 + ix, W), top: pct(y0 + (ih - 1 - iy), H), width: pct(1, W), height: pct(1, H) } });
        cell.dataset.i = i;
        cells[i] = cell;
        el.append(cell);
      }
    };
    el.addEventListener("click", e => { const c = e.target.closest(".ndcell"); if (c) scr.clickCell(+c.dataset.i); });
    return {
      el,
      render(st) {
        const k = scr.axes.map2d.join() + "|" + scr.axes.mirror.join() + "|" + scr.spec.id;
        if (k !== key || !cells) { key = k; layout(); }
        const g = scr.b.geo, D = g.D, b = scr.b.board;
        for (let i = 0; i < g.n; i++) {
          const cell = cells[i];
          let par = 0;
          for (let a = 0; a < D; a++) par += g.coord[i * D + a];
          let bg = par & 1 ? LIGHT : DARK;
          if (st.last && (st.last.from === i || st.last.to === i)) bg = par & 1 ? "#f3e58f" : "#cbbb5a";
          if (st.sel === i) bg = "#f6c84c";
          if (st.check === i) bg = "#ff6a5a";
          cell.style.background = bg;
          UI.clear(cell);
          const c = b[i];
          if (c) cell.append(UI.piece(GLYPH[c & 15], (c >> 4) ? BLACK_PC : WHITE_PC, BADGE[c & 15]));
          if (st.targets.has(i)) cell.append(h("span", { class: st.targets.get(i) ? "ring" : "dot" }));
        }
      },
      destroy() {},
    };
  }

  function view3d(scr) {
    const v3 = new S.View3D({ onPick: i => scr.clickCell(i) });
    let started = false, home = null;
    return {
      el: v3.el,
      render(st) {
        const g = scr.b.geo, Sz = g.Sz, D = g.D, mir = scr.axes.mirror, b = scr.b.board, M = S.View3D, hex = M.hex;
        const axisOf = slotsOf(scr.axes.map3d, D);
        const LEVEL = 1.45, CGAP = 2.4, nC = axisOf[3] >= 0 ? Sz : 1, nL = axisOf[1] >= 0 ? Sz : 1, ax = scr.spec.axes;
        const val = (i, a) => { const x = g.coord[i * D + a]; return mir[a] ? Sz - 1 - x : x; };
        const vOf = (i, s) => axisOf[s] >= 0 ? val(i, axisOf[s]) : 0;
        // separate cubes stand in a grid, first row in front: α β / γ δ for the tesseract
        const cols = Math.ceil(Math.sqrt(nC)), rows = Math.ceil(nC / cols), STEP = Sz + CGAP;
        const cx = k => (k % cols - (cols - 1) / 2) * STEP, cz = k => ((rows - 1) / 2 - Math.floor(k / cols)) * STEP;
        const pos = i => { const k = vOf(i, 3); return [vOf(i, 0) - (Sz - 1) / 2 + cx(k), vOf(i, 1) * LEVEL, (Sz - 1) / 2 - vOf(i, 2) + cz(k)]; };
        const valName = (a, v) => ax[a].one + " " + ax[a].vals[mir[a] ? Sz - 1 - v : v];
        const items = [], plates = new Set();
        const LT = hex("#eed7b0", 0.62), DK = hex("#a8754e", 0.62);
        const tint = (c, d, k, a) => [c[0] * (1 - k) + d[0] * k, c[1] * (1 - k) + d[1] * k, c[2] * (1 - k) + d[2] * k, a];
        for (let i = 0; i < g.n; i++) {
          const [x, y, z] = pos(i), pk = vOf(i, 1) + "," + vOf(i, 3);
          if (!plates.has(pk)) {
            plates.add(pk);
            items.push(M.box(cx(vOf(i, 3)), y - 0.1, cz(vOf(i, 3)), Sz + 0.35, 0.04, Sz + 0.35, hex("#3b2a1e", 0.35)));
          }
          let par = 0;
          for (let a = 0; a < D; a++) par += g.coord[i * D + a];
          let col = par & 1 ? LT : DK;
          if (st.last && (st.last.from === i || st.last.to === i)) col = tint(col, [1, 0.86, 0.3], 0.5, 0.8);
          if (st.sel === i) col = tint(col, [1, 0.8, 0.1], 0.7, 0.95);
          if (st.check === i) col = tint(col, [1, 0.15, 0.1], 0.75, 0.95);
          items.push(M.box(x, y - 0.04, z, 0.94, 0.06, 0.94, col, i + 1));
          if (st.targets.has(i)) items.push(Object.assign(M.disc(x, y + 0.006, z, st.targets.get(i) ? 0.44 : 0.3, [0.1, 0.6, 0.25, 0.85], st.targets.get(i) ? "ring" : "disc"), { id: i + 1, pri: 2 }));
          const c = b[i];
          if (c) {
            const white = !(c >> 4), t = c & 15;
            items.push(Object.assign(M.piece(t, x, y, z, 0.62, white ? hex("#f1e9d8") : hex("#2b2522"), i + 1, t === N ? (white ? -0.6 : Math.PI - 0.6) : 0), { pri: 1 }));
          }
        }
        const halfX = (cols * Sz + (cols - 1) * CGAP) / 2, halfZ = (rows * Sz + (rows - 1) * CGAP) / 2, top = (nL - 1) * LEVEL;
        // labels: each cube above its top, each level once at the left edge of the first cube
        const labels = [];
        if (nC > 1) for (let k = 0; k < nC; k++) labels.push({ p: [cx(k), top + 0.5, cz(k) - Sz / 2 - 0.3], text: valName(axisOf[3], k) });
        if (nL > 1) for (let l = 0; l < nL; l++) labels.push({ p: [cx(0) - Sz / 2 - 0.45, l * LEVEL, cz(0) + Sz / 2], text: valName(axisOf[1], l) });
        v3.setLabels(labels);
        // room on the left for the level labels
        v3.setScene(items, [-halfX - 0.2 - (nL > 1 ? 1.6 : 0), -0.3, -halfZ - 0.2, halfX + 0.2, top + 0.95 + (nC > 1 ? 0.5 : 0), halfZ + 0.2]);
        // several cubes are seen more from above, so the back row is not hidden behind the front one
        const want = nC > 1 ? "0.42,0.82" : "0.5,0.62";
        if (want !== home) { home = want; v3.resetView(...want.split(",").map(Number)); }
        if (!started) { started = true; v3.start(); }
      },
      v3,
      resetCamera() { v3.resetView(...home.split(",").map(Number)); },
      destroy() { v3.destroy(); },
    };
  }

  // worker for the bot (built from this very script, so the app stays one file)
  let workerUrl = null;
  function makeWorker() {
    try {
      const src = typeof document !== "undefined" && document.getElementById("app-nd");
      if (!src || typeof Worker === "undefined") return null;
      if (!workerUrl) workerUrl = URL.createObjectURL(new Blob(["self.Sokol = self.Sokol || {};\n", src.textContent,
        "\nself.onmessage = e => self.postMessage(self.Sokol.ndThink(e.data));"], { type: "text/javascript" }));
      return new Worker(workerUrl);
    } catch (e) { return null; }
  }

  // ---------- screen ----------
  const LEVELS = [{ name: "Лёгкий", ms: 250, noise: 160 }, { name: "Средний", ms: 800, noise: 30 }, { name: "Сильный", ms: 2500, noise: 0 }];
  class NDScreen {
    // opts: { variant: "raum" | "hyper", mode: "local" | "online" }
    constructor(root, opts) {
      this.root = root; this.spec = SPECS[opts.variant]; this.mode = opts.mode;
      const saved = UI.store.get("nd." + this.spec.id, null);
      this.cfg = Object.assign({ opp: "bot", color: 0, level: 1, view: "2d" }, saved || {});
      this.axes = this.loadAxes();
      this.gen = 0;
      this.build();
      if (this.mode === "online") this.attachNet();
      else if (!this.restore()) { this.newGame(); if (!saved) this.setupDialog(); }
    }
    defaultAxes(black) {
      const D = this.spec.D;
      return { map2d: [0, 1, 2, 3].slice(0, D), map3d: [0, 2, 1, 3].slice(0, D), mirror: new Array(D).fill(false).map((_, a) => !!black && a < 2) };
    }
    loadAxes() {
      const a = UI.store.get("nd." + this.spec.id + ".axes", null), D = this.spec.D;
      const ok = m => Array.isArray(m) && m.length === D && new Set(m).size === D && m.every(x => x >= 0 && x < 4);
      return a && ok(a.map2d) && ok(a.map3d) && Array.isArray(a.mirror) && a.mirror.length === D ? a : this.defaultAxes();
    }
    saveAxes() { UI.store.set("nd." + this.spec.id + ".axes", this.axes); }

    build() {
      const Rt = UI.clear(this.root);
      this.boardHost = h("div", { class: "board-host nd-host" });
      this.status = h("div", { class: "status" });
      this.players = h("div", { class: "muted" });
      this.axisPanel = h("div", { class: "axis-box" });
      this.moveList = h("div", { class: "nd-moves" });
      this.netPanel = h("div", { class: "net-panel hidden" });
      this.viewBtn = h("button", { class: "btn small", title: "Переключить 2D / 3D", onclick: () => this.setView(this.cfg.view === "2d" ? "3d" : "2d") });
      const legend = h("div", { class: "legend" }, [["♜", "ладья · 1 ось"], ["♝", "слон · 2 оси"], ["♝³", "единорог · 3 оси"], this.spec.D === 4 ? ["♝⁴", "дракон · 4 оси"] : null,
        ["♛", "ферзь · любые"], ["♞", "конь · 2+1"]].filter(Boolean).map(([g, t]) => h("span", null, h("b", null, g), " " + t)));
      Rt.append(h("div", { class: "game" },
        h("div", { class: "board-col" }, this.boardHost),
        h("div", { class: "side-col" }, this.status, this.players,
          h("div", { class: "btnrow" },
            h("button", { class: "btn small", onclick: () => this.setupDialog() }, this.mode === "online" ? "Реванш" : "Новая"),
            this.mode === "online" ? null : h("button", { class: "btn small", onclick: () => this.undo() }, "↶ Ход назад"),
            this.viewBtn,
            h("button", { class: "btn small danger", onclick: () => this.resign() }, "Сдаться")),
          this.axisPanel, legend, this.moveList,
          h("details", { class: "rules" }, h("summary", null, "Правила"), h("p", null, this.spec.rules)),
          this.netPanel)));
    }
    setView(v) {
      if (v === "3d" && !S.View3D) v = "2d";
      this.cfg.view = v;
      if (this.mode !== "online") UI.store.set("nd." + this.spec.id, this.cfg);
      this.mountView();
      this.render();
    }
    mountView() {
      if (this.view && this.view.destroy) this.view.destroy();
      this.view = null;
      if (this.cfg.view === "3d") {
        try { this.view = view3d(this); } catch (e) { UI.toast("3D недоступно: " + e.message); this.cfg.view = "2d"; }
      }
      if (!this.view) this.view = view2d(this);
      UI.clear(this.boardHost).append(this.view.el);
      this.viewBtn.textContent = this.cfg.view === "3d" ? "2D" : "3D";
      this.drawAxes();
    }
    drawAxes() {
      const D = this.spec.D, is3 = this.cfg.view === "3d", map = is3 ? this.axes.map3d : this.axes.map2d, names = is3 ? SLOTS3D : SLOTS2D;
      const rows = this.spec.axes.map((ax, a) => {
        const sel = h("select", { class: "sel", onchange: e => this.assign(a, +e.target.value) }, names.map((n, s) => h("option", { value: s }, n)));
        sel.value = map[a];
        return h("div", { class: "axis-row" },
          h("span", null, h("b", null, ax.key), " ", ax.name, " ", h("span", { class: "muted" }, ax.vals[0] + "–" + ax.vals[ax.vals.length - 1])),
          sel,
          h("button", { class: "btn small mirror" + (this.axes.mirror[a] ? " on" : ""), title: "Отразить ось", onclick: () => { this.axes.mirror[a] = !this.axes.mirror[a]; this.saveAxes(); this.drawAxes(); this.render(); } }, "⇄"));
      });
      UI.clear(this.axisPanel).append(
        h("div", { class: "axis-head" }, h("b", null, is3 ? "Оси в 3D" : "Оси на плоскости"),
          h("button", { class: "btn small", title: "Сдвинуть все оси по кругу", onclick: () => this.rotateAxes() }, "↻ Повернуть"),
          h("button", { class: "btn small", onclick: () => { this.axes = this.defaultAxes(this.myColor === 1); this.saveAxes(); this.drawAxes(); if (this.view.resetCamera) this.view.resetCamera(); this.render(); } }, "Сброс")),
        ...rows);
    }
    assign(a, slot) {
      const key = this.cfg.view === "3d" ? "map3d" : "map2d", map = this.axes[key];
      const other = map.indexOf(slot);
      if (other >= 0 && other !== a) map[other] = map[a];
      map[a] = slot;
      this.saveAxes(); this.drawAxes(); this.render();
    }
    rotateAxes() {
      const key = this.cfg.view === "3d" ? "map3d" : "map2d", map = this.axes[key], D = this.spec.D;
      const used = map.slice(), next = used.map((_, a) => used[(a + D - 1) % D]);
      this.axes[key] = next;
      this.saveAxes(); this.drawAxes(); this.render();
    }

    // ----- game -----
    newGame(moves, keepColor) {
      this.gen++;
      if (this.worker) { this.worker.terminate(); this.worker = null; }
      this.thinking = false;
      this.b = new NDBoard(this.spec);
      this.moves = []; this.result = null; this.sel = null; this.targets = new Map(); this.reps = new Map();
      if (this.mode === "online") this.myColor = Net.seat === 0 || Net.seat === 1 ? Net.seat : null;
      else if (this.cfg.opp === "bot") this.myColor = keepColor === 0 || keepColor === 1 ? keepColor : this.cfg.color === 2 ? (Math.random() < 0.5 ? 0 : 1) : this.cfg.color;
      else this.myColor = null;
      if (!UI.store.get("nd." + this.spec.id + ".axes", null)) this.axes = this.defaultAxes(this.myColor === 1);
      for (const mv of moves || []) {
        const m = this.b.legal().find(x => x.from === mv[0] && x.to === mv[1]);
        if (!m || this.result) break;
        this.applyMove(m, true);
      }
      if (!this.view) this.mountView(); else this.drawAxes();
      this.save();
      this.render();
      this.maybeBot();
    }
    destroy() { this.gen++; if (this.worker) this.worker.terminate(); if (this.unsub) this.unsub(); if (this.view && this.view.destroy) this.view.destroy(); }
    save() {
      if (this.mode === "online") return;
      UI.store.set("nd." + this.spec.id + ".game", this.result || !this.moves.length ? null : { cfg: this.cfg, myColor: this.myColor, moves: this.moves.map(m => [m.from, m.to, m.promo]) });
    }
    restore() {
      const s = UI.store.get("nd." + this.spec.id + ".game", null);
      if (!s || !Array.isArray(s.moves) || !s.moves.length) return false;
      this.cfg = Object.assign(this.cfg, s.cfg || {});
      this.newGame(s.moves, s.myColor === 1 ? 1 : 0);
      return true;
    }
    isHumanTurn() {
      if (this.result) return false;
      if (this.mode === "online") return this.myColor === this.b.turn && this.bothSeated();
      return this.cfg.opp === "local" || this.b.turn === this.myColor;
    }
    bothSeated() { const r = Net.room; return !!(r && r.players[0] && r.players[1]); }
    botToMove() {
      if (this.result) return false;
      if (this.mode === "online") { const r = Net.room, p = r && r.players[this.b.turn]; return !!(p && p.bot && Net.isHost()); }
      return this.cfg.opp === "bot" && this.b.turn !== this.myColor;
    }
    clickCell(i) {
      if (i < 0) { this.sel = null; this.targets = new Map(); this.render(); return; }
      if (!this.isHumanTurn() || this.thinking) return;
      const b = this.b, c = b.board[i];
      if (this.sel != null && this.targets.has(i)) {
        const m = b.legal().find(x => x.from === this.sel && x.to === i);
        this.sel = null; this.targets = new Map();
        if (m) this.doMove(m); else this.render();
        return;
      }
      if (c && (c >> 4) === b.turn && this.sel !== i) {
        this.sel = i; this.targets = new Map();
        for (const m of b.legal()) if (m.from === i) this.targets.set(m.to, !!b.board[m.to]);
        if (!this.targets.size) UI.toast(`У фигуры «${PNAME[c & 15]}» нет ходов`, 1500);
      } else { this.sel = null; this.targets = new Map(); }
      this.render();
    }
    doMove(m, bySeat) {
      if (this.mode === "online") { Net.act({ type: "move", m: [m.from, m.to, m.promo] }, bySeat); return; }
      this.applyMove(m);
    }
    applyMove(m, silent) {
      const b = this.b, cap = b.board[m.to], text = moveText(this.spec, b, m);
      b.make(m);
      const check = b.inCheck();
      let st = b.status();
      const key = b.board.join(",") + b.turn, n = (this.reps.get(key) || 0) + 1;
      this.reps.set(key, n);
      if (!st && n >= 3) st = { result: "1/2-1/2", reason: "троекратное повторение" };
      this.moves.push({ from: m.from, to: m.to, promo: m.promo, text: text + (st && st.reason === "мат" ? "#" : check ? "+" : "") });
      this.sel = null; this.targets = new Map();
      if (st) this.result = st;
      if (!silent) {
        UI.sound.play(st ? "end" : check ? "check" : cap ? "capture" : "move");
        if (st) UI.toast(this.resultText(), 6000);
        this.save(); this.render(); this.maybeBot();
      }
    }
    resultText() {
      const r = this.result;
      if (!r) return "";
      return (r.result === "1-0" ? "Белые победили" : r.result === "0-1" ? "Чёрные победили" : "Ничья") + " — " + r.reason;
    }
    maybeBot() {
      if (!this.botToMove() || this.thinking) return;
      const gen = this.gen, lvl = LEVELS[this.mode === "online" ? 1 : this.cfg.level] || LEVELS[1];
      this.thinking = true;
      this.render();
      const req = { id: gen, spec: this.spec.id, board: Array.from(this.b.board), turn: this.b.turn, quiet: this.b.quiet, timeMs: lvl.ms, noise: lvl.noise };
      const done = res => {
        if (gen !== this.gen) return;
        this.thinking = false;
        if (!res || !res.move) { this.render(); return; }
        const m = this.b.legal().find(x => x.from === res.move.from && x.to === res.move.to);
        if (m) this.doMove(m, this.b.turn); else this.render();
      };
      if (!this.worker) this.worker = makeWorker();
      if (this.worker) {
        this.worker.onmessage = e => done(e.data);
        this.worker.onerror = () => { this.worker = null; setTimeout(() => done(think(req)), 30); };
        this.worker.postMessage(req);
      } else setTimeout(() => done(think(req)), 30);
    }
    undo() {
      if (this.mode === "online" || !this.moves.length) return;
      let n = this.moves.length - 1;
      if (this.cfg.opp === "bot") { while (n > 0 && (n % 2) !== this.myColor) n--; if ((n % 2) !== this.myColor) return; }
      this.newGame(this.moves.slice(0, n).map(m => [m.from, m.to, m.promo]), this.myColor);
    }
    resign() {
      if (this.result) return;
      if (this.mode === "online") {
        if (this.myColor == null) return;
        UI.modal("Сдаться?", null, [{ text: "Нет", value: false }, { text: "Сдаться", value: true, cls: "danger" }]).then(ok => { if (ok) Net.act({ type: "resign" }); });
        return;
      }
      const loser = this.cfg.opp === "bot" ? this.myColor : this.b.turn;
      this.result = { result: loser ? "1-0" : "0-1", reason: (loser ? "чёрные" : "белые") + " сдались" };
      this.gen++; this.thinking = false;
      UI.sound.play("end"); UI.toast(this.resultText(), 5000);
      this.save(); this.render();
    }
    async setupDialog() {
      if (this.mode === "online") {
        const ok = await UI.modal("Реванш", h("p", null, "Начать новую партию в этой комнате? Цвета поменяются."), [{ text: "Отмена", value: false }, { text: "Начать", value: true, cls: "primary" }]);
        if (ok) Net.restart(true);
        return;
      }
      const c = Object.assign({}, this.cfg);
      const seg = (items, get, set) => {
        const el = h("div", { class: "seg" });
        const draw = () => UI.clear(el).append(...items.map(([v, t]) => h("button", { class: "seg-btn" + (get() === v ? " on" : ""), onclick: () => { set(v); draw(); upd(); } }, t)));
        draw();
        return el;
      };
      const botBox = h("div");
      const upd = () => { botBox.style.display = c.opp === "bot" ? "" : "none"; };
      botBox.append(h("label", { class: "lbl" }, "Цвет"), seg([[0, "Белыми"], [1, "Чёрными"], [2, "Случайно"]], () => c.color, v => { c.color = v; }),
        h("label", { class: "lbl" }, "Сила бота"), seg(LEVELS.map((l, i) => [i, l.name]), () => c.level, v => { c.level = v; }));
      const body = h("div", { class: "setup" }, seg([["bot", "С ботом"], ["local", "Вдвоём"]], () => c.opp, v => { c.opp = v; }), botBox,
        h("p", { class: "muted small" }, "С другом по сети — «Игра по сети» на главном экране."));
      upd();
      const ok = await UI.modal("Новая партия · " + (this.spec.D === 3 ? "3D" : "4D"), body, [{ text: "Отмена", value: false }, { text: "Играть", value: true, cls: "primary" }]);
      if (!ok) return;
      this.cfg = c;
      UI.store.set("nd." + this.spec.id, c);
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
      if (this.round !== r.round || !this.b || Net.log.length < (this.applied || 0) || this.seat !== Net.seat) {
        this.round = r.round; this.seat = Net.seat; this.applied = 0;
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
      const a = e.a || {};
      if (this.result) return;
      if (a.type === "move" && Array.isArray(a.m) && e.seat === this.b.turn) {
        const m = this.b.legal().find(x => x.from === a.m[0] && x.to === a.m[1]);
        if (m) { this.applyMove(m, silent); if (silent) this.save(); }
      } else if (a.type === "resign" && (e.seat === 0 || e.seat === 1)) {
        this.result = { result: e.seat ? "1-0" : "0-1", reason: (e.seat ? "чёрные" : "белые") + " сдались" };
        if (!silent) { UI.sound.play("end"); UI.toast(this.resultText(), 5000); this.render(); }
      }
    }

    render() {
      if (!this.view) return;
      const b = this.b, last = this.moves[this.moves.length - 1];
      const check = !this.result && b.inCheck() ? b.king[b.turn] : -1;
      this.view.render({ sel: this.sel, targets: this.targets, last, check });
      let s;
      if (this.result) s = this.resultText();
      else if (this.mode === "online" && !this.bothSeated()) s = "Ждём соперника… Хозяин комнаты может посадить бота.";
      else s = (b.turn ? "Ход чёрных" : "Ход белых") + (check >= 0 ? " — шах!" : "") + (this.thinking ? " · бот думает…" : "");
      this.status.textContent = s;
      const r = this.mode === "online" ? Net.room : null;
      const who = col => {
        if (r) { const p = r.players[col]; return (p ? p.name : "свободно") + (Net.seat === col ? " (вы)" : ""); }
        if (this.cfg.opp === "local") return "человек";
        return col === this.myColor ? "вы" : "бот · " + LEVELS[this.cfg.level].name.toLowerCase();
      };
      UI.clear(this.players).append(h("span", null, "Белые: ", h("b", null, who(0)), " · Чёрные: ", h("b", null, who(1))),
        r && Net.isHost() && !this.moves.length ? h("div", null, [0, 1].filter(col => col !== Net.seat).map(col =>
          h("button", { class: "btn small", onclick: () => Net.toggleBot(col) }, r.players[col] && r.players[col].bot ? "Убрать бота" : "+ Бот соперником"))) : "");
      UI.clear(this.moveList);
      const list = this.moves.slice(-16), base = this.moves.length - list.length;
      list.forEach((m, k) => this.moveList.append(h("div", { class: "nd-move" }, h("span", { class: "muted" }, `${Math.floor((base + k) / 2) + 1}.${(base + k) % 2 ? "…" : ""}`), " ", m.text)));
      this.moveList.scrollTop = 1e9;
      if (this.roomInfo && r) UI.clear(this.roomInfo).append(h("div", null, "Комната ", h("b", { class: "code" }, r.code), " — друг входит по этому коду"));
    }
  }

  S.ND_SPECS = SPECS;
  S.NDBoard = NDBoard;
  S.ndThink = think;
  S.ndCellName = cellName;
  if (UI) S.NDGame = NDScreen;
})(globalThis.Sokol);
