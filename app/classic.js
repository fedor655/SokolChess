// Classic chess screen: 2D board (DOM, drag & drop) or 3D view (WebGL), against the Sokol bot,
// two players on one device, or online/LAN through the room server. Every move is rated like on
// chess.com (best, excellent, ... blunder) by a second engine running in the background.
(function (S) {
  "use strict";
  const { UI, Board, START_FEN, WHITE, BLACK, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, Book, Net } = S;
  const h = UI.h;
  const VALUE = [0, 100, 300, 300, 500, 900, 0];

  // ---------- move rating ----------
  const CLS = {
    brilliant: { name: "Блестящий ход", sym: "!!", color: "#1baca6" },
    great: { name: "Сильный ход", sym: "!", color: "#5c8bb0" },
    best: { name: "Лучший ход", sym: "★", color: "#81b64c" },
    excellent: { name: "Отличный ход", sym: "✓", color: "#96bc4b" },
    good: { name: "Хороший ход", sym: "✓", color: "#95b776" },
    book: { name: "Теория", sym: "Т", color: "#a88865" },
    inaccuracy: { name: "Неточность", sym: "?!", color: "#e8b923" },
    mistake: { name: "Ошибка", sym: "?", color: "#ff9a4a" },
    miss: { name: "Промах", sym: "✗", color: "#ff7769" },
    blunder: { name: "Зевок", sym: "??", color: "#fa412d" },
    forced: { name: "Вынужденный ход", sym: "□", color: "#97af8b" },
  };
  const clampCp = s => (s > S.MATE_BOUND ? 1500 : s < -S.MATE_BOUND ? -1500 : Math.max(-1500, Math.min(1500, s)));
  const winPct = cp => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clampCp(cp))) - 1);
  const moveAccuracy = (before, after) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * Math.max(0, winPct(before) - winPct(after))) - 3.1669));
  function classify(c) {
    if (c.book) return "book";
    if (c.forced) return "forced";
    const wb = winPct(c.best), wa = winPct(c.after), loss = wb - wa;
    if (c.uci === c.bestUci || loss <= 0.6) {
      if (c.sac && wa > 40 && wb < 97) return "brilliant";
      if (c.second != null && wb - winPct(c.second) >= 18 && wa > 35 && wb < 97) return "great";
      return "best";
    }
    if (loss < 2) return "excellent";
    if (loss < 5) return "good";
    if (loss >= 10 && wb >= 70 && wa < 62 && wa > 32) return "miss";
    if (loss < 10) return "inaccuracy";
    if (loss < 20) return "mistake";
    return "blunder";
  }
  // Is move m a piece sacrifice (the moved piece can be taken cheaply right after)?
  function isSacrifice(b, m) {
    const movedType = m.promo || (b.sq[m.from] & 7);
    if (movedType < KNIGHT || movedType > QUEEN) return false;
    const gain = m.cap ? VALUE[m.cap & 7] : 0;
    if (VALUE[movedType] - gain < 200) return false;
    const mover = b.turn;
    b.makeMove(m);
    let minAtt = 99999;
    for (const x of b.genPseudo([], true)) if (x.to === m.to) minAtt = Math.min(minAtt, VALUE[b.sq[x.from] & 7] || 1000);
    const defended = b.isAttacked(m.to, mover);
    b.unmakeMove();
    return minAtt < 99999 && (minAtt < VALUE[movedType] || !defended);
  }

  // ---------- 2D board view ----------
  class Board2D {
    constructor(game) {
      this.game = game;
      this.el = h("div", { class: "board2d" });
      this.cells = [];
      for (let i = 0; i < 64; i++) { const c = h("div", { class: "sq" }); this.cells.push(c); this.el.append(c); }
      this.svg = UI.svg("svg", { class: "arrows", viewBox: "0 0 8 8", preserveAspectRatio: "none" });
      this.el.append(this.svg);
      this.drag = null;
      this.el.addEventListener("pointerdown", e => this.down(e));
      this.el.addEventListener("pointermove", e => this.move(e));
      this.el.addEventListener("pointerup", e => this.up(e));
      this.el.addEventListener("pointercancel", () => this.cancelDrag());
      this.el.addEventListener("contextmenu", e => e.preventDefault());
    }
    sqAt(x, y) {
      const r = this.el.getBoundingClientRect();
      const col = Math.floor((x - r.left) / r.width * 8), row = Math.floor((y - r.top) / r.height * 8);
      if (col < 0 || col > 7 || row < 0 || row > 7) return -1;
      const f = this.flipped ? 7 - col : col, rk = this.flipped ? row : 7 - row;
      return rk * 16 + f;
    }
    down(e) {
      if (e.button > 0) return;
      const sq = this.sqAt(e.clientX, e.clientY);
      if (sq < 0) return;
      const g = this.game;
      if (g.sel != null && g.targets.has(sq) && g.sel !== sq) { g.tryMove(g.sel, sq); return; }
      if (!g.canPick(sq)) { g.deselect(); return; }
      const wasSel = g.sel === sq;
      g.select(sq);
      this.drag = { from: sq, x: e.clientX, y: e.clientY, moved: false, wasSel, id: e.pointerId };
      try { this.el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      e.preventDefault();
    }
    move(e) {
      const d = this.drag;
      if (!d) return;
      if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
      if (!d.moved) {
        d.moved = true;
        const cell = this.cellOf(d.from), pc = cell && cell.querySelector(".pc");
        if (pc) {
          const size = this.el.getBoundingClientRect().width / 8;
          d.ghost = pc.cloneNode(true);
          d.ghost.classList.add("ghost");
          Object.assign(d.ghost.style, { width: size + "px", height: size + "px", fontSize: size * 0.82 + "px" });
          document.body.append(d.ghost);
          pc.style.opacity = "0.25";
          d.size = size;
        }
      }
      if (d.ghost) d.ghost.style.transform = `translate(${e.clientX - d.size / 2}px, ${e.clientY - d.size * 0.62}px)`;
    }
    up(e) {
      const d = this.drag;
      if (!d) return;
      this.drag = null;
      if (d.ghost) d.ghost.remove();
      const g = this.game;
      if (!d.moved) { if (d.wasSel) g.deselect(); return; }
      const to = this.sqAt(e.clientX, e.clientY);
      if (to >= 0 && to !== d.from && g.targets.has(to)) g.tryMove(d.from, to);
      else g.render();
    }
    cancelDrag() { if (this.drag && this.drag.ghost) this.drag.ghost.remove(); this.drag = null; this.game.render(); }
    cellOf(sq) {
      const f = sq & 7, rk = sq >> 4;
      const col = this.flipped ? 7 - f : f, row = this.flipped ? rk : 7 - rk;
      return this.cells[row * 8 + col];
    }
    render(st) {
      this.flipped = st.flipped;
      const b = st.board;
      for (let i = 0; i < 64; i++) {
        const row = i >> 3, col = i & 7;
        const f = st.flipped ? 7 - col : col, rk = st.flipped ? row : 7 - row, sq = rk * 16 + f;
        const c = this.cells[i];
        let cls = "sq " + ((f + rk) & 1 ? "light" : "dark");
        if (st.last && (st.last.from === sq || st.last.to === sq)) cls += " last";
        if (st.sel === sq) cls += " sel";
        if (st.check === sq) cls += " check";
        c.className = cls;
        UI.clear(c);
        if (col === 0) c.append(h("span", { class: "co rank" }, rk + 1));
        if (row === 7) c.append(h("span", { class: "co file" }, "abcdefgh"[f]));
        const p = b.sq[sq];
        if (p) c.append(UI.piece(p & 7, UI.PIECE_COLORS[p >> 3]));
        if (st.targets && st.targets.has(sq)) c.append(h("span", { class: st.targets.get(sq) ? "ring" : "dot" }));
        if (st.badge && st.badge.sq === sq) {
          const k = CLS[st.badge.cls];
          c.append(h("span", { class: "badge", style: { background: k.color }, title: k.name }, k.sym));
        }
      }
      UI.clear(this.svg);
      const defs = UI.svg("defs", null);
      this.svg.append(defs);
      (st.arrows || []).forEach((a, n) => {
        const id = "ah" + n + Math.random().toString(36).slice(2, 6);
        defs.append(UI.svg("marker", { id, markerWidth: 3, markerHeight: 3, refX: 1.6, refY: 1.5, orient: "auto", markerUnits: "strokeWidth" },
          UI.svg("path", { d: "M0,0 L3,1.5 L0,3 z", fill: a.color })));
        const pt = sq => {
          const f = sq & 7, rk = sq >> 4;
          return [(st.flipped ? 7 - f : f) + 0.5, (st.flipped ? rk : 7 - rk) + 0.5];
        };
        const [x1, y1] = pt(a.from), [x2, y2] = pt(a.to);
        const len = Math.hypot(x2 - x1, y2 - y1), k = (len - 0.32) / len;
        this.svg.append(UI.svg("line", { x1, y1, x2: x1 + (x2 - x1) * k, y2: y1 + (y2 - y1) * k, stroke: a.color, "stroke-width": 0.16, "stroke-linecap": "round", "marker-end": `url(#${id})`, opacity: 0.85 }));
      });
    }
    destroy() { this.cancelDrag(); }
  }

  // ---------- game controller ----------
  class ClassicGame {
    // opts: { mode: "bot" | "local" | "online", elo, color: 0 | 1 | 2 (random), view3d }
    constructor(root, opts) {
      this.root = root;
      this.opts = Object.assign({ mode: "bot", elo: UI.store.get("elo", 1200), color: 0 }, opts);
      this.mode = this.opts.mode;
      this.style = UI.store.get("notation", 0);
      this.engine = S.app.engine();
      this.analyzer = S.app.analyzer();
      this.gen = 0;
      this.board = new Board();
      this.moves = []; this.analysis = []; this.targets = new Map();
      this.view3d = !!this.opts.view3d;
      this.build();
      if (this.mode === "online") this.attachNet();
      else if (this.opts.fresh || !this.restore()) this.newGame();
      this.onKey = e => this.key(e);
      document.addEventListener("keydown", this.onKey);
    }

    // ----- layout -----
    build() {
      const R = UI.clear(this.root);
      this.view2d = new Board2D(this);
      this.boardHost = h("div", { class: "board-host" });
      this.evalFill = h("div", { class: "eval-fill" });
      this.evalText = h("div", { class: "eval-text" });
      this.evalBar = h("div", { class: "evalbar", title: "Оценка позиции" }, this.evalFill, this.evalText);
      this.topBar = h("div", { class: "pbar" });
      this.botBar = h("div", { class: "pbar" });
      this.status = h("div", { class: "status" });
      this.opening = h("div", { class: "opening" });
      this.rating = h("div", { class: "rating-card hidden" });
      this.moveList = h("div", { class: "movelist" });
      this.lineEl = h("div", { class: "engine-line" });
      this.netPanel = h("div", { class: "net-panel hidden" });
      const btn = (text, title, fn, cls = "") => h("button", { class: "btn small " + cls, title, onclick: fn }, text);
      this.btns = {
        newg: btn("Новая", "Новая партия", () => this.newGameDialog()),
        undo: btn("↶ Ход назад", "Отменить ход (Ctrl+Z)", () => this.undo()),
        hint: btn("💡 Подсказка", "Подсказка (H)", () => this.showHint()),
        flip: btn("⇅", "Перевернуть доску (F)", () => { this.flipped = !this.flipped; this.render(); }),
        view: btn("3D", "Переключить 2D / 3D", () => this.toggle3d()),
        resign: btn("Сдаться", "Сдаться", () => this.resign(), "danger"),
        draw: btn("½ Ничья", "Предложить ничью", () => this.offerDraw()),
        pgn: btn("PGN", "Скопировать партию в формате PGN", () => this.copyPgn()),
      };
      const nav = h("div", { class: "nav" },
        btn("⏮", "В начало", () => this.go(0)), btn("◀", "Назад (←)", () => this.go(this.viewIndex() - 1)),
        btn("▶", "Вперёд (→)", () => this.go(this.viewIndex() + 1)), btn("⏭", "К текущей позиции", () => this.go(this.moves.length)));
      const notation = h("select", { class: "sel", title: "Нотация", onchange: e => { this.style = +e.target.value; UI.store.set("notation", this.style); this.render(); } },
        S.STYLE_NAMES.map((n, i) => h("option", { value: i }, n)));
      notation.value = this.style;
      const evalToggle = h("label", { class: "chk" }, h("input", {
        type: "checkbox", checked: UI.store.get("evalbar", true) ? true : null,
        onchange: e => { UI.store.set("evalbar", e.target.checked); this.render(); },
      }), " шкала и линия движка");
      R.append(h("div", { class: "game classic" },
        h("div", { class: "board-col" },
          this.topBar,
          h("div", { class: "board-row" }, this.evalBar, this.boardHost),
          this.botBar),
        h("div", { class: "side-col" },
          this.status, this.rating,
          h("div", { class: "btnrow" }, this.btns.newg, this.btns.undo, this.btns.hint, this.btns.flip, this.btns.view),
          h("div", { class: "btnrow" }, this.btns.resign, this.btns.draw, this.btns.pgn),
          this.opening, this.moveList, nav, this.lineEl,
          h("div", { class: "row-opts" }, notation, evalToggle),
          this.netPanel)));
      this.mountView();
    }
    mountView() {
      UI.clear(this.boardHost);
      if (this.view3d && S.View3D) {
        try {
          this.v3 = this.v3 || new S.View3D({ kind: "classic", onPick: sq => this.click3d(sq) });
          this.boardHost.append(this.v3.el);
          this.v3.start();
          this.btns.view.textContent = "2D";
          return;
        } catch (e) { UI.toast("3D недоступно: " + e.message); this.view3d = false; }
      }
      if (this.v3) this.v3.stop();
      this.boardHost.append(this.view2d.el);
      this.btns.view.textContent = "3D";
    }
    toggle3d() { this.view3d = !this.view3d; UI.store.set("view3d", this.view3d); this.mountView(); this.render(); }
    click3d(sq) {
      if (sq < 0) { this.deselect(); return; }
      if (this.sel != null && this.targets.has(sq) && this.sel !== sq) this.tryMove(this.sel, sq);
      else if (this.canPick(sq)) { if (this.sel === sq) this.deselect(); else this.select(sq); }
      else this.deselect();
    }

    // ----- game lifecycle -----
    async newGameDialog() {
      if (this.mode === "online") {
        if (!Net.room) return;
        const ok = await UI.modal("Реванш", h("p", null, "Начать новую партию в этой комнате? Цвета поменяются."), [
          { text: "Отмена", value: false }, { text: "Начать", value: true, cls: "primary" }]);
        if (ok) Net.restart(true);
        return;
      }
      const o = await S.app.classicSetup(this.opts);
      if (o) { this.opts = Object.assign(this.opts, o); this.mode = o.mode; UI.store.set("classicOpts", o); this.newGame(); }
    }
    // the unfinished game against the bot / on one device survives a page reload
    save() {
      if (this.mode === "online") return;
      UI.store.set("classicGame", this.result || !this.moves.length ? null :
        { mode: this.mode, elo: this.opts.elo, myColor: this.myColor, moves: this.moves });
    }
    restore() {
      const s = UI.store.get("classicGame", null);
      if (!s || s.mode !== this.mode || !Array.isArray(s.moves) || !s.moves.length || (this.mode === "bot" && s.elo !== this.opts.elo)) return false;
      this.gen++;
      this.engine.newGame();
      this.startFen = START_FEN; this.analysis = []; this.result = null; this.viewPly = null;
      this.sel = null; this.targets = new Map(); this.hint = null; this.thinking = false; this.drawOffer = null;
      this.myColor = this.mode === "bot" ? s.myColor : null;
      this.moves = s.moves;
      this.rebuild(s.moves.map(m => m.uci));
      if (!this.moves.length) return false;
      this.flipped = this.myColor === BLACK;
      this.result = this.board.status();
      this.render(); this.analyse(); this.maybeBot();
      return true;
    }
    newGame() {
      this.gen++;
      this.engine.cancel(); this.analyzer.cancel(); this.engine.newGame();
      this.board = new Board(START_FEN);
      this.startFen = START_FEN;
      this.moves = []; this.analysis = []; this.result = null; this.viewPly = null;
      this.sel = null; this.targets = new Map(); this.hint = null; this.thinking = false; this.drawOffer = null;
      if (this.mode === "bot") {
        this.myColor = this.opts.color === 2 ? (Math.random() < 0.5 ? WHITE : BLACK) : this.opts.color;
        UI.store.set("elo", this.opts.elo);
      } else if (this.mode === "local") this.myColor = null;
      this.flipped = this.myColor === BLACK;
      this.save();
      this.render();
      this.analyse();
      this.maybeBot();
    }
    destroy() {
      this.gen++;
      document.removeEventListener("keydown", this.onKey);
      if (this.unsub) this.unsub();
      this.engine.cancel(); this.analyzer.cancel();
      this.view2d.destroy();
      if (this.v3) this.v3.destroy();
    }

    // whose moves can the local user make right now
    canMoveNow() {
      if (this.result || this.viewPly != null || this.thinking) return false;
      if (this.mode === "local") return true;
      return this.board.turn === this.myColor;
    }
    canPick(sq) {
      const p = this.board.sq[sq];
      return this.canMoveNow() && p && (p >> 3) === this.board.turn;
    }
    select(sq) {
      this.sel = sq;
      this.targets = new Map();
      for (const m of this.board.legalMoves()) if (m.from === sq) this.targets.set(m.to, !!m.cap);
      this.render();
    }
    deselect() { if (this.sel == null) return; this.sel = null; this.targets = new Map(); this.render(); }

    async tryMove(from, to) {
      const options = this.board.legalMoves().filter(m => m.from === from && m.to === to);
      if (!options.length) { UI.sound.play("illegal"); this.deselect(); return; }
      let m = options[0];
      if (options.length > 1) { // promotion
        const color = UI.PIECE_COLORS[this.board.turn];
        const t = await UI.choose("Превращение пешки", [QUEEN, ROOK, BISHOP, KNIGHT].map(type => ({
          text: h("span", { class: "promo-pick" }, UI.piece(type, color), " " + S.PIECE_NAME[type]), value: type })));
        if (!t) { this.deselect(); return; }
        m = options.find(x => x.promo === t);
      }
      this.sel = null; this.targets = new Map();
      if (this.mode === "online") {
        if (!Net.act({ type: "move", uci: this.board.uci(m) })) UI.toast("Нет связи с сервером");
        this.render();
        return;
      }
      this.applyMove(m);
    }

    applyMove(m) {
      const b = this.board;
      const entry = {
        uci: b.uci(m), sans: [0, 1, 2].map(st => S.toSan(b, m, st)),
        book: Book.isBookMove(b, m), forced: b.legalMoves().length === 1, sac: isSacrifice(b, m),
        from: m.from, to: m.to,
      };
      b.makeMove(m);
      this.moves.push(entry);
      this.hint = null; this.sel = null; this.targets = new Map(); this.viewPly = null; this.drawOffer = null;
      UI.sound.play(b.inCheck() ? "check" : m.cap ? "capture" : "move");
      const st = b.status();
      if (st) this.finish(st);
      this.save();
      this.render();
      this.analyse();
      this.maybeBot();
    }

    rebuild(ucis) {
      this.board = new Board(this.startFen);
      const keep = this.moves.slice(0, ucis.length);
      this.moves = [];
      for (let i = 0; i < ucis.length; i++) {
        const m = this.board.moveFromUci(ucis[i]);
        if (!m) break;
        const b = this.board;
        this.moves.push(keep[i] && keep[i].uci === ucis[i] ? keep[i] : {
          uci: ucis[i], sans: [0, 1, 2].map(st => S.toSan(b, m, st)), book: Book.isBookMove(b, m),
          forced: b.legalMoves().length === 1, sac: isSacrifice(b, m), from: m.from, to: m.to,
        });
        b.makeMove(m);
      }
      this.analysis.length = Math.min(this.analysis.length, this.moves.length + 1);
    }

    finish(st) {
      this.result = st;
      this.save();
      this.thinking = false;
      UI.sound.play("end");
      setTimeout(() => this.showResult(), 350);
    }
    resultText() {
      const r = this.result;
      if (!r) return "";
      const who = r.result === "1-0" ? "Белые победили" : r.result === "0-1" ? "Чёрные победили" : "Ничья";
      return `${who} — ${r.reason}`;
    }
    accuracy(color) {
      const xs = this.moves.filter((m, i) => (i % 2 === 0 ? WHITE : BLACK) === color && m.acc != null).map(m => m.acc);
      return xs.length ? xs.reduce((a, c) => a + c, 0) / xs.length : null;
    }
    showResult() {
      if (!this.result) return;
      const accW = this.accuracy(WHITE), accB = this.accuracy(BLACK);
      const counts = {};
      for (const m of this.moves) if (m.cls) counts[m.cls] = (counts[m.cls] || 0) + 1;
      const body = h("div", { class: "result-body" },
        h("p", { class: "big" }, this.resultText()),
        accW != null ? h("p", null, `Точность: белые ${accW.toFixed(1)}% · чёрные ${accB != null ? accB.toFixed(1) : "—"}%`) : null,
        h("div", { class: "cls-summary" }, Object.keys(CLS).filter(k => counts[k]).map(k =>
          h("span", { class: "cls-chip" }, h("b", { style: { background: CLS[k].color } }, CLS[k].sym), ` ${CLS[k].name}: ${counts[k]}`))));
      UI.modal("Партия окончена", body, [
        { text: "Разбор партии", value: "review" },
        { text: this.mode === "online" ? "Реванш" : "Новая партия", value: "new", cls: "primary" }]).then(v => {
        if (v === "new") { if (this.mode === "online") Net.restart(true); else this.newGame(); }
        else if (v === "review") this.go(0);
      });
    }
    resign() {
      if (this.result) return;
      if (this.mode === "online") {
        if (this.myColor == null) return;
        UI.modal("Сдаться?", null, [{ text: "Нет", value: false }, { text: "Сдаться", value: true, cls: "danger" }]).then(ok => { if (ok) Net.act({ type: "resign" }); });
        return;
      }
      const loser = this.mode === "bot" ? this.myColor : this.board.turn;
      this.finish({ over: true, result: loser === WHITE ? "0-1" : "1-0", reason: (loser === WHITE ? "белые" : "чёрные") + " сдались" });
      this.render();
    }
    offerDraw() {
      if (this.result) return;
      if (this.mode === "online") {
        if (this.myColor == null) return;
        Net.act({ type: this.drawOffer === (this.myColor ^ 1) ? "draw-accept" : "draw-offer" });
        UI.toast(this.drawOffer === (this.myColor ^ 1) ? "Ничья принята" : "Ничья предложена");
        return;
      }
      if (this.mode === "local") { this.finish({ over: true, result: "1/2-1/2", reason: "по соглашению" }); this.render(); return; }
      // bot accepts a draw when it is not better
      const a = this.analysis[this.moves.length];
      const botScore = a ? (this.myColor === WHITE ? -a.score : a.score) : 0;
      if (botScore <= 30 && this.moves.length >= 20) { this.finish({ over: true, result: "1/2-1/2", reason: "по соглашению" }); this.render(); }
      else UI.toast(this.moves.length < 20 ? "Бот: рано соглашаться на ничью" : "Бот отказывается от ничьей");
    }

    undo() {
      if (this.mode === "online" || !this.moves.length) return;
      this.gen++;
      this.engine.cancel(); this.analyzer.cancel();
      this.thinking = false;
      let n = 1;
      if (this.mode === "bot" && this.moves.length >= 2 && this.board.turn === this.myColor) n = 2;
      if (this.mode === "bot" && this.result && this.board.turn !== this.myColor) n = 1;
      this.rebuild(this.moves.slice(0, this.moves.length - n).map(m => m.uci));
      this.result = null; this.viewPly = null; this.sel = null; this.targets = new Map(); this.hint = null;
      this.save();
      this.render();
      this.analyse();
      this.maybeBot();
    }

    // ----- bot -----
    botSeatToMove() {
      if (this.result) return false;
      if (this.mode === "bot") return this.board.turn !== this.myColor;
      if (this.mode === "online" && Net.room && Net.isHost()) {
        const p = Net.room.players[this.board.turn];
        return !!(p && p.bot);
      }
      return false;
    }
    async maybeBot() {
      if (!this.botSeatToMove() || this.thinking) return;
      const gen = this.gen, plies = this.moves.length;
      this.thinking = true;
      this.render();
      const t0 = Date.now();
      try {
        const elo = this.mode === "online" ? (Net.room.opts.elo || 1500) : this.opts.elo;
        const r = await this.engine.bot(this.startFen, this.moves.map(m => m.uci), elo);
        const wait = Math.max(0, 350 - (Date.now() - t0)); // tiny pause so instant moves are visible
        await new Promise(res => setTimeout(res, wait));
        if (gen !== this.gen || plies !== this.moves.length) return;
        this.thinking = false;
        const m = r.move && this.board.moveFromUci(r.move);
        if (!m) return;
        if (this.mode === "online") Net.act({ type: "move", uci: r.move }, this.board.turn);
        else this.applyMove(m);
      } catch (e) {
        if (gen === this.gen) { this.thinking = false; if (!/cancel/.test(e.message)) UI.toast("Ошибка движка: " + e.message); }
      } finally {
        if (gen === this.gen) { this.thinking = false; this.render(); }
      }
    }

    // ----- background analysis (eval bar, move ratings, hints) -----
    async analyse() {
      const ply = this.moves.length, gen = this.gen;
      if (this.analysis[ply] || this.analysing === ply) return;
      if (this.result && this.result.reason !== "мат" && this.result.reason !== "пат") { /* still rate the last move */ }
      this.analysing = ply;
      try {
        let entry;
        const st = this.board.status();
        if (st && (st.reason === "мат" || st.reason === "пат")) {
          const mated = st.reason === "мат";
          entry = { score: mated ? (this.board.turn === WHITE ? -S.MATE : S.MATE) : 0, best: null, pv: [], second: null, turn: this.board.turn, depth: 0 };
        } else {
          const r = await this.analyzer.analyse(this.startFen, this.moves.map(m => m.uci), 700, 2);
          if (gen !== this.gen) return;
          const sign = r.turn === WHITE ? 1 : -1, l0 = r.lines[0], l1 = r.lines[1];
          entry = { score: l0 ? l0.score * sign : 0, best: l0 && l0.uci, pv: l0 ? l0.pv : [], second: l1 ? l1.score * sign : null, turn: r.turn, depth: r.depth };
        }
        if (gen !== this.gen) return;
        this.analysis[ply] = entry;
        this.rate(ply - 1);
        this.render();
      } catch (e) { /* cancelled */ } finally {
        if (this.analysing === ply) this.analysing = null;
      }
      if (gen === this.gen && this.moves.length !== ply) this.analyse();
    }
    rate(i) {
      if (i < 0) return;
      const A = this.analysis[i], B = this.analysis[i + 1], mv = this.moves[i];
      if (!A || !B || !mv || mv.cls) return;
      const sg = A.turn === WHITE ? 1 : -1;
      const best = A.score * sg, after = B.score * sg;
      mv.cls = classify({ book: mv.book, forced: mv.forced, uci: mv.uci, bestUci: A.best, best, after, second: A.second == null ? null : A.second * sg, sac: mv.sac });
      mv.acc = mv.book || mv.forced ? 100 : moveAccuracy(best, after);
      mv.bestUci = A.best; mv.bestScore = A.score;
    }
    async showHint() {
      if (!this.canMoveNow()) return;
      let a = this.analysis[this.moves.length];
      if (!a) {
        UI.toast("Думаю над подсказкой…", 1200);
        try {
          const r = await this.analyzer.analyse(this.startFen, this.moves.map(m => m.uci), 1200, 1);
          a = { best: r.lines[0] && r.lines[0].uci };
        } catch (e) { return; }
      }
      if (!a || !a.best) return;
      const m = this.board.moveFromUci(a.best);
      if (!m) return;
      this.hint = { from: m.from, to: m.to };
      this.render();
    }

    // ----- online -----
    attachNet() {
      this.netPanel.classList.remove("hidden");
      this.chatLog = h("div", { class: "chat-log" });
      const input = h("input", { class: "inp", placeholder: "Сообщение…", maxlength: 300, onkeydown: e => {
        if (e.key === "Enter" && input.value.trim()) { Net.chat(input.value.trim()); input.value = ""; }
      } });
      this.roomInfo = h("div", { class: "room-info" });
      UI.clear(this.netPanel).append(this.roomInfo, this.chatLog, input);
      this.unsub = Net.on(m => {
        if (m.t === "room") this.syncFromNet();
        else if (m.t === "act") this.onNetAct(m);
        else if (m.t === "chat") this.addChat(m.name, m.text);
        else if (m.t === "status") this.render();
      });
      this.syncFromNet();
    }
    addChat(name, text) {
      this.chatLog.append(h("div", { class: "chat-msg" }, h("b", null, name + ": "), text));
      this.chatLog.scrollTop = 1e9;
      UI.sound.play("notify");
    }
    syncFromNet() {
      const r = Net.room;
      if (!r) return;
      this.myColor = Net.seat === 0 ? WHITE : Net.seat === 1 ? BLACK : null;
      if (this.round !== r.round) {
        this.round = r.round; this.gen++;
        this.engine.cancel(); this.analyzer.cancel();
        this.startFen = START_FEN; this.moves = []; this.analysis = []; this.result = null;
        this.flipped = this.myColor === BLACK;
      }
      // replay the server log
      const ucis = [];
      let res = null, drawOffer = null;
      for (const e of Net.log) {
        if (!e.a) continue;
        if (e.a.type === "move" && !res) { ucis.push(e.a.uci); drawOffer = null; }
        else if (e.a.type === "resign" && !res) res = { over: true, result: e.seat === 0 ? "0-1" : "1-0", reason: (e.seat === 0 ? "белые" : "чёрные") + " сдались" };
        else if (e.a.type === "draw-offer") drawOffer = e.seat;
        else if (e.a.type === "draw-accept" && drawOffer != null && drawOffer !== e.seat && !res) res = { over: true, result: "1/2-1/2", reason: "по соглашению" };
      }
      const same = ucis.length === this.moves.length && ucis.every((u, i) => this.moves[i].uci === u);
      if (!same) this.rebuild(ucis);
      this.drawOffer = drawOffer;
      if (!this.result) this.result = res || this.board.status();
      this.thinking = false;
      this.render();
      this.analyse();
      this.maybeBot();
    }
    onNetAct(m) {
      const a = m.a || {};
      if (a.type === "move") {
        const mv = this.board.moveFromUci(a.uci);
        if (!mv || this.result) { this.syncFromNet(); return; }
        this.applyMove(mv);
      } else if (a.type === "resign" || a.type === "draw-accept") {
        this.syncFromNet();
        if (this.result) this.finish(this.result);
      } else if (a.type === "draw-offer") {
        this.drawOffer = m.seat;
        if (m.seat !== Net.seat && this.myColor != null) {
          UI.sound.play("notify");
          UI.modal("Предложение ничьей", h("p", null, "Соперник предлагает ничью."), [
            { text: "Отклонить", value: false }, { text: "Принять", value: true, cls: "primary" }]).then(ok => {
            if (ok && !this.result) Net.act({ type: "draw-accept" });
          });
        }
        this.render();
      }
    }

    // ----- navigation -----
    viewIndex() { return this.viewPly == null ? this.moves.length : this.viewPly; }
    go(ply) {
      ply = Math.max(0, Math.min(this.moves.length, ply));
      this.viewPly = ply === this.moves.length ? null : ply;
      this.sel = null; this.targets = new Map();
      this.render();
    }
    boardAt(ply) {
      const b = new Board(this.startFen);
      for (let i = 0; i < ply; i++) b.makeMove(b.moveFromUci(this.moves[i].uci));
      return b;
    }
    key(e) {
      if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.key === "ArrowLeft") { this.go(this.viewIndex() - 1); e.preventDefault(); }
      else if (e.key === "ArrowRight") { this.go(this.viewIndex() + 1); e.preventDefault(); }
      else if (e.key === "Home") this.go(0);
      else if (e.key === "End") this.go(this.moves.length);
      else if (e.key === "f" || e.key === "а") { this.flipped = !this.flipped; this.render(); }
      else if (e.key === "h" || e.key === "р") this.showHint();
      else if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "я")) { this.undo(); e.preventDefault(); }
    }

    copyPgn() {
      const d = new Date();
      const white = this.playerName(WHITE), black = this.playerName(BLACK);
      let pgn = `[Event "Sokol Chess"]\n[Date "${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}"]\n[White "${white}"]\n[Black "${black}"]\n[Result "${this.result ? this.result.result : "*"}"]\n\n`;
      this.moves.forEach((m, i) => { pgn += (i % 2 === 0 ? (i / 2 + 1) + ". " : "") + m.sans[1] + " "; });
      pgn += this.result ? this.result.result : "*";
      const done = () => UI.toast("PGN скопирован в буфер обмена");
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(pgn).then(done, () => this.pgnDialog(pgn));
      else this.pgnDialog(pgn);
    }
    pgnDialog(pgn) { UI.modal("PGN", h("textarea", { class: "pgn", readonly: true }, pgn)); }

    playerName(color) {
      if (this.mode === "online" && Net.room) {
        const p = Net.room.players[color];
        return p ? p.name + (p.bot ? "" : p.online ? "" : " (не в сети)") : "ждём игрока…";
      }
      if (this.mode === "bot") return color === this.myColor ? UI.playerName() : `Бот Sokol · ${this.opts.elo}`;
      return color === WHITE ? "Белые" : "Чёрные";
    }

    // ----- rendering -----
    render() {
      const viewing = this.viewPly != null;
      const ply = this.viewIndex();
      const b = viewing ? this.boardAt(ply) : this.board;
      const last = ply > 0 ? this.moves[ply - 1] : null;
      const showEngine = UI.store.get("evalbar", true) && (this.mode !== "online" || this.result);
      const a = this.analysis[ply];
      const arrows = [];
      if (this.hint && !viewing) arrows.push({ from: this.hint.from, to: this.hint.to, color: "#2e9fe6" });
      if (showEngine && last && last.cls && ["inaccuracy", "mistake", "blunder", "miss"].includes(last.cls) && last.bestUci) {
        const pb = this.boardAt(ply - 1), bm = pb.moveFromUci(last.bestUci);
        if (bm) arrows.push({ from: bm.from, to: bm.to, color: "#5fb33a" });
      }
      const st = {
        board: b, flipped: this.flipped, sel: viewing ? null : this.sel, targets: viewing ? new Map() : this.targets,
        last: last ? { from: last.from, to: last.to } : null,
        check: b.inCheck() ? b.kings[b.turn] : null, arrows,
        badge: last && last.cls && showEngine ? { sq: last.to, cls: last.cls } : null,
      };
      if (this.view3d && this.v3) this.v3.renderClassic(st); else this.view2d.render(st);

      // eval bar
      this.evalBar.classList.toggle("hidden", !showEngine);
      this.evalBar.classList.toggle("flipped", !!this.flipped);
      if (a) {
        const pct = winPct(a.score);
        this.evalFill.style.height = pct + "%";
        this.evalText.textContent = S.scoreText(a.score).replace(".00", ".0");
      }
      // players
      const bar = (color, el) => {
        UI.clear(el);
        const toMove = !this.result && this.board.turn === color && !viewing;
        el.className = "pbar" + (toMove ? " to-move" : "");
        el.append(h("span", { class: "pdot", style: { background: color === WHITE ? "#f3f0e8" : "#222" } }),
          h("span", { class: "pname" }, this.playerName(color)),
          h("span", { class: "thinking" + (toMove && this.thinking ? "" : " hidden") }, "думает…"),
          h("span", { class: "captured" }, this.capturedBy(color, b)));
      };
      bar(this.flipped ? WHITE : BLACK, this.topBar);
      bar(this.flipped ? BLACK : WHITE, this.botBar);
      // status
      let s;
      if (this.result) s = this.resultText();
      else if (viewing) s = `Просмотр: ход ${Math.ceil(ply / 2)} из ${Math.ceil(this.moves.length / 2)}`;
      else {
        s = (this.board.turn === WHITE ? "Ход белых" : "Ход чёрных") + (this.board.inCheck() ? " — шах!" : "");
        if (this.mode === "online" && this.myColor == null) s += " · вы зритель";
        if (this.mode === "online" && Net.status !== "online") s += " · нет связи с сервером";
        if (this.drawOffer != null && this.drawOffer !== this.myColor && this.mode === "online") s += " · предложена ничья";
      }
      this.status.textContent = s;
      this.status.className = "status" + (this.result ? " over" : "");
      // opening
      const name = Book.gameName(b);
      this.opening.textContent = name ? "📖 " + name : "";
      // rating card for the last move
      UI.clear(this.rating);
      this.rating.classList.toggle("hidden", !(showEngine && last && last.cls));
      if (showEngine && last && last.cls) {
        const k = CLS[last.cls];
        const pb = this.boardAt(ply - 1);
        let tip = "";
        if (last.bestUci && last.bestUci !== last.uci && !["best", "book", "forced", "brilliant", "great"].includes(last.cls)) {
          const bm = pb.moveFromUci(last.bestUci);
          if (bm) tip = `Лучше: ${S.toSan(pb, bm, this.style)} (${S.scoreText(last.bestScore)})`;
        }
        this.rating.append(h("span", { class: "badge big", style: { background: k.color } }, k.sym),
          h("div", null, h("b", null, `${last.sans[this.style]} — ${k.name}`), tip ? h("div", { class: "tip" }, tip) : null));
      }
      // move list
      UI.clear(this.moveList);
      for (let i = 0; i < this.moves.length; i += 2) {
        const row = h("div", { class: "mrow" }, h("span", { class: "mnum" }, i / 2 + 1 + "."));
        for (const j of [i, i + 1]) {
          const m = this.moves[j];
          if (!m) break;
          const k = m.cls && showEngine && ["brilliant", "great", "inaccuracy", "mistake", "miss", "blunder"].includes(m.cls) ? CLS[m.cls] : null;
          row.append(h("span", { class: "mv" + (j + 1 === ply ? " cur" : ""), onclick: () => this.go(j + 1) },
            m.sans[this.style], k ? h("i", { style: { color: k.color } }, " " + k.sym) : null));
        }
        this.moveList.append(row);
      }
      const cur = this.moveList.querySelector(".cur");
      if (cur && !viewing) this.moveList.scrollTop = this.moveList.scrollHeight;
      else if (cur) cur.scrollIntoView({ block: "nearest" });
      // engine line
      this.lineEl.classList.toggle("hidden", !showEngine || !a || !a.pv || !a.pv.length);
      if (showEngine && a && a.pv && a.pv.length) this.lineEl.textContent = `${S.scoreText(a.score)} · глубина ${a.depth} · ${S.formatLine(b, a.pv, this.style, 8)}`;
      // buttons
      const online = this.mode === "online";
      this.btns.undo.disabled = online || !this.moves.length;
      this.btns.hint.disabled = online || !this.canMoveNow();
      this.btns.resign.disabled = !!this.result || (online && this.myColor == null) || this.mode === "local" && !this.moves.length;
      this.btns.draw.disabled = !!this.result || (online && this.myColor == null);
      this.btns.newg.textContent = online ? "Реванш" : "Новая";
      if (online) this.renderRoom();
    }
    renderRoom() {
      const r = Net.room;
      if (!r || !this.roomInfo) return;
      UI.clear(this.roomInfo).append(
        h("div", null, "Комната ", h("b", { class: "code" }, r.code), r.watchers ? ` · зрителей: ${r.watchers}` : ""),
        h("div", { class: "muted" }, "Друг подключается: Игра по сети → код ", h("b", null, r.code)));
    }
    capturedBy(color, b) {
      // pieces of the opponent missing from the board, plus material difference
      const start = [0, 8, 2, 2, 2, 1, 1], cnt = [[0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0]];
      let mat = 0;
      for (let sq = 0; sq < 120; sq++) {
        if (sq & 0x88) { sq += 7; continue; }
        const p = b.sq[sq];
        if (!p) continue;
        cnt[p >> 3][p & 7]++;
        mat += (p >> 3 === color ? 1 : -1) * VALUE[p & 7];
      }
      const opp = color ^ 1;
      let s = "";
      for (const t of [QUEEN, ROOK, BISHOP, KNIGHT, PAWN]) for (let k = cnt[opp][t]; k < start[t]; k++) s += UI.glyph(t, opp === BLACK);
      return s + (mat > 0 ? ` +${Math.round(mat / 100)}` : "");
    }
  }

  S.ClassicGame = ClassicGame;
  S.MOVE_CLASSES = CLS;
})(globalThis.Sokol);
