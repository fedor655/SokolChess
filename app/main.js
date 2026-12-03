// App shell: home screen with all modes, game setup, network lobby, settings, PWA install.
(function (S) {
  "use strict";
  const { UI, Net } = S;
  const h = UI.h;
  let engine = null, analyzer = null, current = null, installEvt = null;

  const GAMES = {
    classic: { title: "Классика", sub: "Бот Sokol (ELO 200–3500), вдвоём на одном устройстве или по сети", icon: "♞", players: 2 },
    four: { title: "На четверых", sub: "Квадрат-крест 14×14 или круг; каждый сам за себя, боты или люди", icon: "✚", players: 4 },
    three: { title: "На троих", sub: "Треугольник из трёх полудосок или круг; боты или люди", icon: "◬", players: 3 },
    raum: { title: "3D-шахматы", sub: "Объёмное поле 5×5×5: фигуры ходят вперёд-назад, вбок и вверх-вниз по 5 уровням", icon: "▦", players: 2 },
    hyper: { title: "4D-шахматы", sub: "Поле 4×4×4×4: к трём осям добавлена четвёртая; оси раскладываются в объём или на плоскость", icon: "⧈", players: 2 },
  };

  S.app = {
    GAMES,
    engine: () => engine || (engine = new S.EngineClient(20)),
    analyzer: () => analyzer || (analyzer = new S.EngineClient(19)),
    classicSetup,
    go: hash => { if (location.hash === hash) route(); else location.hash = hash; },
    current: () => current, // the open screen (handy for debugging from the console)
  };

  // ---------- routing ----------
  function screen(build) {
    if (current && current.destroy) current.destroy();
    current = null;
    const main = UI.clear(document.getElementById("main"));
    current = build(main) || null;
    window.scrollTo(0, 0);
  }
  function header(title, back = "#/") {
    const bar = document.getElementById("topbar");
    UI.clear(bar).append(
      back ? h("a", { class: "back", href: back, title: "Назад" }, "←") : h("span", { class: "logo" }, h("img", { src: S.ICON_URL || "", alt: "" })),
      h("span", { class: "title" }, title),
      h("span", { class: "spacer" }),
      h("span", { class: "net-dot " + Net.status, title: "Связь с сервером" }),
      h("button", { class: "icon-btn", title: "Настройки", onclick: settings }, "⚙"));
  }
  function route() {
    const hash = location.hash || "#/";
    const [, name, arg] = hash.split("/");
    if (!name) return home();
    if (name === "classic") return startClassic(arg);
    if (name === "lobby") return lobby(arg);
    if (name === "room") return room();
    if (GAMES[name]) return startOther(name, arg);
    home();
  }
  window.addEventListener("hashchange", route);

  // ---------- home ----------
  function home() {
    header("Sokol Chess", null);
    screen(main => {
      main.append(h("div", { class: "home" },
        h("div", { class: "hero" },
          h("img", { class: "hero-icon", src: S.ICON_URL || "", alt: "" }),
          h("div", null, h("h1", null, "Sokol Chess"), h("p", null, "Шахматы против движка Sokol, по сети и в новых измерениях"))),
        h("div", { class: "cards" },
          Object.entries(GAMES).map(([id, g]) => h("a", { class: "card", href: "#/" + id },
            h("span", { class: "card-icon" }, g.icon), h("b", null, g.title), h("span", null, g.sub))),
          h("a", { class: "card net", href: "#/lobby" }, h("span", { class: "card-icon" }, "🌐"), h("b", null, "Игра по сети"),
            h("span", null, Net.available() ? "Комнаты на этом сервере: локальная сеть или интернет" : "Нужен сервер: запустите start.bat на компьютере"))),
        installEvt ? h("button", { class: "btn primary install", onclick: install }, "⬇ Установить как приложение") : null,
        h("p", { class: "foot" }, "Работает без интернета. Бот считает прямо на вашем устройстве.")));
    });
  }
  async function install() {
    if (!installEvt) return;
    installEvt.prompt();
    await installEvt.userChoice.catch(() => null);
    installEvt = null;
    route();
  }
  window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; if (!location.hash || location.hash === "#/") home(); });

  // ---------- classic ----------
  function eloLabel(elo) {
    return elo < 600 ? "новичок" : elo < 1000 ? "начинающий" : elo < 1400 ? "любитель" : elo < 1800 ? "клубный игрок" :
      elo < 2200 ? "кандидат в мастера" : elo < 2600 ? "мастер" : elo < 3000 ? "гроссмейстер" : "максимум";
  }
  function classicSetup(prev = {}) {
    let mode = prev.mode === "online" ? "bot" : prev.mode || "bot", color = prev.color == null ? 0 : prev.color, elo = prev.elo || UI.store.get("elo", 1200);
    const eloVal = h("b", null), eloSub = h("span", { class: "muted" });
    const slider = h("input", { type: "range", min: 200, max: 3500, step: 50, value: elo, class: "range", oninput: e => { elo = +e.target.value; upd(); } });
    const seg = (items, get, set) => h("div", { class: "seg" }, items.map(([v, t]) => {
      const b = h("button", { class: "seg-btn", onclick: () => { set(v); upd(); } }, t);
      b.dataset.v = v;
      return b;
    }));
    const modeSeg = seg([["bot", "С ботом"], ["local", "Вдвоём"], ["online", "По сети"]], () => mode, v => { mode = v; });
    const colorSeg = seg([[0, "Белыми"], [1, "Чёрными"], [2, "Случайно"]], () => color, v => { color = +v; });
    const presets = h("div", { class: "presets" }, [[400, "Новичок"], [1000, "Любитель"], [1600, "Клубный"], [2200, "Мастер"], [2800, "Гроссмейстер"], [3500, "Максимум"]]
      .map(([v, t]) => h("button", { class: "chip", onclick: () => { elo = v; slider.value = v; upd(); } }, t)));
    const botBox = h("div", null, h("label", { class: "lbl" }, "Цвет"), colorSeg,
      h("label", { class: "lbl" }, "Сила бота: ", eloVal, " ", eloSub), slider, presets);
    function upd() {
      for (const b of modeSeg.children) b.classList.toggle("on", b.dataset.v === mode);
      for (const b of colorSeg.children) b.classList.toggle("on", +b.dataset.v === color);
      eloVal.textContent = elo; eloSub.textContent = "· " + eloLabel(elo);
      botBox.style.display = mode === "bot" ? "" : "none";
    }
    upd();
    return UI.modal("Новая партия", h("div", { class: "setup" }, modeSeg, botBox), [
      { text: "Отмена", value: null }, { text: "Играть", cls: "primary", onClick: () => ({ mode, color, elo }) }]).then(o => {
      if (o && o.mode === "online") { S.app.go("#/lobby/classic"); return null; }
      return o;
    });
  }
  async function startClassic(arg) {
    header("Классические шахматы");
    let opts = UI.store.get("classicOpts", null), fresh = false;
    if (!opts || arg === "new") {
      opts = await classicSetup(opts || {});
      if (!opts) { if (location.hash.startsWith("#/classic")) S.app.go("#/"); return; }
      UI.store.set("classicOpts", opts);
      fresh = true;
      if (arg === "new") { history.replaceState(null, "", "#/classic"); }
    }
    screen(main => new S.ClassicGame(main, Object.assign({}, opts, { view3d: UI.store.get("view3d", false), fresh })));
  }

  // ---------- other variants ----------
  const CTORS = { four: () => S.FourGame, three: () => S.ThreeGame, raum: () => S.NDGame, hyper: () => S.NDGame };
  function startOther(name) {
    const G = GAMES[name], Ctor = CTORS[name] && CTORS[name]();
    header(G.title);
    if (!Ctor) { screen(main => { main.append(h("p", { class: "empty" }, "Этот режим ещё не собран.")); }); return; }
    screen(main => new Ctor(main, { variant: name, mode: "local" }));
  }

  // ---------- lobby ----------
  function lobby(preselect) {
    header("Игра по сети");
    screen(main => {
      const wrap = h("div", { class: "lobby" });
      main.append(wrap);
      const nameInp = h("input", { class: "inp", value: UI.playerName(), maxlength: 24, onchange: e => Net.rename(e.target.value.trim() || UI.playerName()) });
      const serverInp = h("input", { class: "inp", value: UI.store.get("server", ""), placeholder: location.host || "192.168.0.10:8080" });
      const roomList = h("div", { class: "rooms" });
      const statusEl = h("div", { class: "net-status" });
      const codeInp = h("input", { class: "inp code-inp", placeholder: "КОД", maxlength: 4, onkeydown: e => { if (e.key === "Enter") joinCode(); } });
      const joinCode = () => { const c = codeInp.value.trim().toUpperCase(); if (c.length === 4) Net.join(c); };
      const createBtns = h("div", { class: "create-grid" }, Object.entries(GAMES).map(([id, g]) =>
        h("button", { class: "btn" + (id === preselect ? " primary" : ""), onclick: () => createRoom(id) }, g.icon + " " + g.title)));
      function draw() {
        const st = Net.status;
        UI.clear(statusEl).append(h("span", null,
          h("span", { class: "net-dot " + st }), " ",
          st === "online" ? "Подключено к серверу" : st === "connecting" ? "Подключаюсь…" : st === "nourl" ? "Адрес сервера не задан" : "Нет связи с сервером",
          Net.lan.length ? h("div", { class: "muted" }, "Адрес для друзей в вашей сети: ", h("b", { class: "lan" }, Net.lan[0]),
            Net.lan.length > 1 ? h("div", { class: "small" }, "другие адреса этого компьютера: " + Net.lan.slice(1).join(", ")) : null) : null));
        UI.clear(roomList);
        const rooms = Net.rooms.filter(r => r.players.some(p => p && !p.bot && p.online) || r.moves === 0);
        if (!rooms.length) roomList.append(h("p", { class: "muted" }, "Открытых комнат пока нет — создайте свою."));
        for (const r of rooms) {
          const free = r.players.filter(p => !p).length;
          roomList.append(h("div", { class: "room-row" },
            h("span", { class: "card-icon" }, GAMES[r.game] ? GAMES[r.game].icon : "?"),
            h("div", { class: "grow" }, h("b", null, (GAMES[r.game] || {}).title || r.game, shapeName(r), " · ", r.code),
              h("div", { class: "muted" }, r.players.map(p => p ? p.name + (p.bot ? "" : p.online ? "" : " (офлайн)") : "свободно").join(" · "),
                r.moves ? ` · ходов: ${r.moves}` : "")),
            h("button", { class: "btn small" + (free ? " primary" : ""), onclick: () => Net.join(r.code, undefined, !free) }, free ? "Войти" : "Смотреть")));
        }
      }
      wrap.append(
        h("section", null, h("h2", null, "Подключение"), statusEl,
          h("div", { class: "form-row" }, h("label", null, "Ваше имя"), nameInp),
          h("details", { class: "adv", open: !Net.available() ? true : null },
            h("summary", null, "Адрес сервера"),
            h("p", { class: "muted" }, "Если страница открыта не с сервера (файлом или с роутера), укажите адрес компьютера, где запущен start.bat, например 192.168.0.10:8080."),
            h("div", { class: "form-row" }, serverInp, h("button", { class: "btn small", onclick: () => {
              UI.store.set("server", serverInp.value.trim()); Net.disconnect(); Net.connect();
            } }, "Подключиться")))),
        h("section", null, h("h2", null, "Создать комнату"), createBtns),
        h("section", null, h("h2", null, "Войти по коду"), h("div", { class: "form-row" }, codeInp, h("button", { class: "btn primary", onclick: joinCode }, "Войти"))),
        h("section", null, h("h2", null, "Открытые комнаты"), roomList));
      const off = Net.on(m => {
        if (m.t === "room") { S.app.go("#/room"); return; }
        if (m.t === "error") UI.toast(m.msg);
        draw();
      });
      Net.connect();
      if (Net.status === "online") Net.send({ t: "list" });
      draw();
      return { destroy: off };
    });
  }
  async function createRoom(game) {
    let opts = {};
    if (game === "classic") {
      const color = await UI.choose("Ваш цвет", [{ text: "Белые", value: "w" }, { text: "Чёрные", value: "b" }, { text: "Случайно", value: "r" }]);
      if (!color) return;
      const seat = color === "w" ? 0 : color === "b" ? 1 : Math.round(Math.random());
      Net.create(game, { seat });
      return;
    }
    if (S.MULTI_SHAPES && S.MULTI_SHAPES[game]) {
      const shape = await UI.choose("Доска", S.MULTI_SHAPES[game].map(x => ({ text: x.title + " — " + x.sub, value: x.id })));
      if (!shape) return;
      opts = { opts: { shape } };
    }
    Net.create(game, opts);
  }
  function shapeName(r) {
    const list = S.MULTI_SHAPES && S.MULTI_SHAPES[r.game], sh = list && list.find(x => x.id === (r.opts && r.opts.shape));
    return sh ? " (" + sh.title.toLowerCase() + ")" : "";
  }
  function room() {
    if (!Net.room) { S.app.go("#/lobby"); return; }
    const game = Net.room.game, G = GAMES[game] || GAMES.classic;
    header(G.title + " · комната " + Net.room.code, "#/lobby");
    screen(main => {
      let g;
      if (game === "classic") g = new S.ClassicGame(main, { mode: "online", view3d: UI.store.get("view3d", false) });
      else {
        const Ctor = CTORS[game] && CTORS[game]();
        g = Ctor ? new Ctor(main, { variant: game, mode: "online" }) : null;
      }
      const off = Net.on(m => {
        if (m.t === "room" && Net.room && Net.room.game !== game) route();
      });
      return { game: g, destroy() { off(); if (g && g.destroy) g.destroy(); } };
    });
    // leaving the room screen by the back arrow leaves the room
    const onHash = () => { if (!location.hash.startsWith("#/room")) { Net.leave(); window.removeEventListener("hashchange", onHash); } };
    window.addEventListener("hashchange", onHash);
  }

  // ---------- settings ----------
  function settings() {
    const name = h("input", { class: "inp", value: UI.playerName(), maxlength: 24 });
    const notation = h("select", { class: "sel" }, S.STYLE_NAMES.map((n, i) => h("option", { value: i }, n)));
    notation.value = UI.store.get("notation", 0);
    const sound = h("input", { type: "checkbox", checked: UI.store.get("sound", true) ? true : null });
    const evalbar = h("input", { type: "checkbox", checked: UI.store.get("evalbar", true) ? true : null });
    const server = h("input", { class: "inp", value: UI.store.get("server", ""), placeholder: "автоматически" });
    UI.modal("Настройки", h("div", { class: "settings" },
      h("div", { class: "form-row" }, h("label", null, "Имя"), name),
      h("div", { class: "form-row" }, h("label", null, "Нотация"), notation),
      h("label", { class: "chk" }, sound, " Звук"),
      h("label", { class: "chk" }, evalbar, " Шкала оценки, линия движка и оценка ходов"),
      h("div", { class: "form-row" }, h("label", null, "Сервер"), server),
      h("p", { class: "muted" }, "Sokol Chess · движок Sokol · работает офлайн")), [
      { text: "Отмена", value: null },
      { text: "Сохранить", cls: "primary", onClick: () => {
        Net.rename(name.value.trim() || UI.playerName());
        UI.store.set("notation", +notation.value); UI.store.set("sound", sound.checked); UI.store.set("evalbar", evalbar.checked);
        const prevServer = UI.store.get("server", "");
        UI.store.set("server", server.value.trim());
        if (prevServer !== server.value.trim() && Net.wanted) { Net.disconnect(); Net.connect(); }
        route();
      } }]);
  }

  // ---------- boot ----------
  Net.on(m => {
    if (m.t === "status") { const d = document.querySelector("#topbar .net-dot"); if (d) d.className = "net-dot " + m.status; }
    // a room arrived while we were elsewhere (e.g. reconnect after reload): open it
    if (m.t === "room" && Net.room && !location.hash.startsWith("#/room") && !location.hash.startsWith("#/lobby")) S.app.go("#/room");
  });
  function boot() {
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1"))
      navigator.serviceWorker.register("sw.js").catch(() => { /* offline cache unavailable */ });
    if (Net.available() && UI.store.get("autoConnect", true)) Net.connect();
    route();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})(globalThis.Sokol);
