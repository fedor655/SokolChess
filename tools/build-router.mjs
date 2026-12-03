// Compact build for the D-Link DIR-300 router (LEDE 17.01, about 0.5 MB of free flash, uhttpd):
//   router/chess.html — one small file in the style of the router's /games pages: the full Sokol engine
//   (opening book included) runs in a Web Worker of the browser that opened the page. The router only
//   stores and serves the file, so the bot plays at full strength (up to 3500) on any phone or PC.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const rd = p => fs.readFileSync(path.join(root, p), "utf8");
// light minification that cannot change the meaning: whole-line comments, indentation and empty lines go
const slim = js => js.split("\n").map(l => l.trim()).filter(l => l && !l.startsWith("//")).join("\n");
const safe = js => js.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
const ENGINE = [["e-board", "engine/board.js"], ["e-eval", "engine/eval.js"], ["e-search", "engine/search.js"],
  ["e-notation", "engine/notation.js"], ["e-book", "engine/book-data.js"], ["e-bot", "engine/bot.js"], ["e-worker", "engine/worker.js"]];

const CSS = `
body{margin:0;font-family:system-ui,Segoe UI,sans-serif;background:#12141c;color:#e8e6e0;display:flex;flex-direction:column;align-items:center;min-height:100vh}
a.back{align-self:flex-start;margin:12px 16px 0;color:#8b8fa3;text-decoration:none;font-size:.9rem}
h1{font-size:1.2rem;margin:6px 0 4px}
p.sub{margin:0 0 14px;color:#8b8fa3;font-size:.85rem;text-align:center;padding:0 12px}
#wrap{display:flex;flex-wrap:wrap;gap:16px;justify-content:center;align-items:flex-start;padding:0 8px 16px}
#bd{--z:min(94vw,480px);width:var(--z);height:var(--z);display:grid;grid-template-columns:repeat(8,minmax(0,1fr));grid-template-rows:repeat(8,minmax(0,1fr));border-radius:8px;overflow:hidden;box-shadow:0 6px 24px rgba(0,0,0,.45);user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent}
.s{position:relative;display:flex;align-items:center;justify-content:center;cursor:pointer;min-width:0;min-height:0;overflow:hidden}
.l{background:#eed7b0}.d{background:#b07d55}
.la::before,.se::before,.ck::before{content:"";position:absolute;inset:0}
.la::before{background:rgba(255,220,90,.38)}.se::before{background:rgba(255,214,70,.6)}
.ck::before{background:radial-gradient(circle,rgba(255,40,30,.9),rgba(255,40,30,.4) 50%,transparent 75%)}
.pc{position:relative;display:grid;place-items:center;font-size:calc(var(--z)/8*.8);line-height:1;pointer-events:none}
.pc i{grid-area:1/1;font-style:normal}
.pc .pf{text-shadow:0 0 1px rgba(0,0,0,.6)}
.cr,.cf{position:absolute;font-size:calc(var(--z)/8*.17);opacity:.75;pointer-events:none;line-height:1}
.cr{top:4%;left:5%}.cf{bottom:4%;right:6%}
.l .cr,.l .cf{color:#b07d55}.d .cr,.d .cf{color:#eed7b0}
.dot{position:absolute;width:28%;height:28%;border-radius:50%;background:rgba(20,90,40,.55);pointer-events:none}
.ring{position:absolute;inset:5%;border-radius:50%;border:calc(var(--z)/8*.08) solid rgba(20,90,40,.55);pointer-events:none}
#side{width:min(94vw,300px);box-sizing:border-box;background:#1d2030;border:1px solid #2e3350;border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:10px}
#st{font-size:1.05rem;font-weight:600;min-height:1.4em}
#inf{color:#8b8fa3;font-size:.8rem;min-height:1em;margin-top:-6px}
label{display:flex;justify-content:space-between;align-items:center;gap:8px;color:#8b8fa3;font-size:.85rem}
select{background:#12141c;color:#e8e6e0;border:1px solid #2e3350;border-radius:8px;padding:6px 8px;font-size:.9rem;max-width:180px}
.row{display:flex;gap:8px;flex-wrap:wrap}
button{background:#3b6ea5;color:#fff;border:0;border-radius:8px;padding:9px 14px;font-size:.92rem;cursor:pointer}
button:hover{background:#4a80ba}
button.g2{background:#2a2f45}button.g2:hover{background:#343a55}
#mv{max-height:220px;overflow:auto;font-size:.88rem;line-height:1.6;color:#cfd3e2}
#mv em{color:#6a6f85;font-style:normal}
#pr{position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;gap:10px}
#pr[hidden]{display:none}
#pr button{width:76px;height:76px;padding:0;background:#eed7b0}
#pr .pc{font-size:58px}
footer{color:#6a6f85;font-size:.72rem;margin:4px 0 16px;text-align:center;max-width:360px;padding:0 12px}
`;

const BODY = `<a class="back" href="index.html">← все игры</a>
<h1>♞ Шахматы</h1>
<p class="sub">робот Sokol — от новичка до 3500 · думает в твоём браузере, роутер только раздаёт страницу</p>
<div id="wrap"><div id="bd"></div>
<div id="side"><div id="st"></div><div id="inf"></div>
<label>Сила робота <select id="lvl"></select></label>
<label>Играю за <select id="col"><option value="0">белых</option><option value="1">чёрных</option><option value="2">случайно</option></select></label>
<div class="row"><button id="new">Новая партия</button><button id="undo" class="g2" title="Ход назад">↶ Назад</button><button id="flip" class="g2" title="Перевернуть доску">⇅</button></div>
<div id="mv"></div></div></div>
<div id="pr" hidden></div>
<footer>Работает прямо на роутере: страница лежит во флеше, сервер — uhttpd. Партия сохраняется в браузере.</footer>`;

const APP = `(function () {
  "use strict";
  var S = window.Sokol, $ = function (i) { return document.getElementById(i); };
  var LV = [[400, "новичок"], [800, "любитель"], [1200, "середнячок"], [1600, "клубный"], [2000, "кандидат"], [2400, "мастер"], [2800, "гроссмейстер"], [3500, "максимум"]];
  var FIL = ["", "\\u265F", "\\u265E", "\\u265D", "\\u265C", "\\u265B", "\\u265A"], OUT = ["", "\\u2659", "\\u2658", "\\u2657", "\\u2656", "\\u2655", "\\u2654"], VS = "\\uFE0E";
  var COL = [["#fbf8f1", "#1d1d1d"], ["#262626", "#0b0b0b"]], KEY = "sokol.router", IDS = ${JSON.stringify(ENGINE.map(e => e[0]))};
  var b, list = [], sel = -1, busy = false, over = null, seq = 0, w = null, info = "", mstate = { ttBits: 18 };
  var sv = load() || {};
  var lvl = sv.lvl >= 0 && sv.lvl < LV.length ? sv.lvl : 3, col = sv.col >= 0 && sv.col <= 2 ? sv.col : 0, me = sv.me === 1 ? 1 : 0, flip = !!sv.flip;

  function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify({ lvl: lvl, col: col, me: me, flip: flip, moves: over ? [] : list.map(function (x) { return x.u; }) })); } catch (e) { } }
  function piece(p) { var t = p & 7, c = COL[p >> 3]; return '<i class="pf" style="color:' + c[0] + '">' + FIL[t] + VS + '</i><i class="po" style="color:' + c[1] + '">' + OUT[t] + VS + "</i>"; }

  function rebuild(moves) {
    b = new S.Board(S.START_FEN); list = []; over = null; sel = -1; info = "";
    for (var i = 0; i < moves.length && !over; i++) { var m = b.moveFromUci(moves[i]); if (!m) break; push(m); }
  }
  function push(m) { var san = S.toSan(b, m, S.STYLE_RU); b.makeMove(m); list.push({ u: b.uci(m), san: san }); over = b.status(); }

  // ----- robot: the engine scripts of this page, run in a background worker -----
  function worker() {
    if (w !== null) return w;
    try {
      var code = IDS.map(function (i) { return $(i).textContent; }).join("\\n;\\n");
      w = new Worker(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
      w.onmessage = function (e) { reply(e.data); };
      w.onerror = function () { w = false; if (busy) { busy = false; think(); } };
      w.postMessage({ cmd: "init", ttBits: 19 });
    } catch (e) { w = false; }
    return w;
  }
  function cancel() { if (busy && w) { w.terminate(); w = null; } busy = false; seq++; }
  function think() {
    if (over || busy || b.turn === me) return;
    busy = true;
    var msg = { id: ++seq, cmd: "bot", fen: S.START_FEN, moves: list.map(function (x) { return x.u; }), elo: LV[lvl][0] }, x = worker();
    if (x) x.postMessage(msg); else setTimeout(function () { S.engineHandle(mstate, msg, reply); }, 30);
    draw();
  }
  function reply(r) {
    if (!r || r.id !== seq || !busy) return;
    busy = false;
    var m = r.move && b.moveFromUci(r.move);
    if (m) { push(m); info = "робот: " + (r.book ? "дебютная книга" : r.depth ? "глубина " + r.depth : "ход сделан"); }
    save(); draw();
  }

  // ----- your moves -----
  function click(s) {
    if (over || busy || b.turn !== me) return;
    if (sel >= 0) {
      var ms = b.legalMoves().filter(function (m) { return m.from === sel && m.to === s; });
      if (ms.length) { sel = -1; if (ms.length > 1) promo(ms); else { push(ms[0]); after(); } return; }
    }
    var p = b.sq[s];
    sel = p && (p >> 3) === b.turn && sel !== s ? s : -1;
    draw();
  }
  function after() { info = ""; save(); draw(); setTimeout(think, 80); }
  function promo(ms) {
    var box = $("pr"); box.innerHTML = "";
    [5, 4, 3, 2].forEach(function (t) {
      var m = ms.filter(function (x) { return x.promo === t; })[0];
      if (!m) return;
      var bt = document.createElement("button");
      bt.innerHTML = '<div class="pc">' + piece(t | (me << 3)) + "</div>";
      bt.onclick = function (e) { e.stopPropagation(); box.hidden = true; push(m); after(); };
      box.appendChild(bt);
    });
    box.onclick = function () { box.hidden = true; draw(); };
    box.hidden = false;
  }

  function result() {
    var r = over.result, win = r === "1-0" ? 0 : r === "0-1" ? 1 : -1;
    return win < 0 ? "Ничья — " + over.reason : win === me ? "Победа! " + over.reason[0].toUpperCase() + over.reason.slice(1) : "Робот победил: " + over.reason;
  }
  function draw() {
    var lf = -1, lt = -1, tg = {}, ck = !over && b.inCheck() ? b.kings[b.turn] : -1, h = "";
    if (list.length) { var u = list[list.length - 1].u; lf = S.nameToSq(u.slice(0, 2)); lt = S.nameToSq(u.slice(2, 4)); }
    if (sel >= 0) b.legalMoves().forEach(function (m) { if (m.from === sel) tg[m.to] = b.sq[m.to] || m.ep ? 2 : 1; });
    for (var r = 0; r < 8; r++) for (var c = 0; c < 8; c++) {
      var rank = flip ? r : 7 - r, file = flip ? 7 - c : c, s = rank * 16 + file, p = b.sq[s];
      var cls = "s " + ((rank + file) & 1 ? "l" : "d") + (s === lf || s === lt ? " la" : "") + (s === sel ? " se" : "") + (s === ck ? " ck" : "");
      h += '<div class="' + cls + '" data-s="' + s + '">' + (c === 0 ? '<b class="cr">' + (rank + 1) + "</b>" : "") + (r === 7 ? '<b class="cf">' + "abcdefgh"[file] + "</b>" : "") +
        (p ? '<div class="pc">' + piece(p) + "</div>" : "") + (tg[s] === 1 ? '<i class="dot"></i>' : tg[s] === 2 ? '<i class="ring"></i>' : "") + "</div>";
    }
    $("bd").innerHTML = h;
    $("st").textContent = over ? result() : busy ? "Робот думает…" : b.turn === me ? (ck >= 0 ? "Шах! Ваш ход" : "Ваш ход") : "";
    $("inf").textContent = info;
    var mh = "";
    for (var i = 0; i < list.length; i += 2) mh += "<span><em>" + (i / 2 + 1) + ".</em> " + list[i].san + (list[i + 1] ? " " + list[i + 1].san : "") + "</span> ";
    $("mv").innerHTML = mh; $("mv").scrollTop = 1e9;
  }

  function newGame() {
    cancel();
    col = +$("col").value; me = col === 2 ? (Math.random() < 0.5 ? 0 : 1) : col; flip = me === 1;
    if (w) w.postMessage({ cmd: "new" });
    rebuild([]); save(); draw(); think();
  }
  function undo() {
    cancel();
    var mv = list.map(function (x) { return x.u; });
    if (!mv.length) return;
    mv.pop();
    while (mv.length && mv.length % 2 !== me) mv.pop();
    rebuild(mv); save(); draw(); think();
  }

  $("lvl").innerHTML = LV.map(function (x, i) { return '<option value="' + i + '">' + x[0] + " · " + x[1] + "</option>"; }).join("");
  $("lvl").value = lvl; $("col").value = col;
  $("lvl").onchange = function () { lvl = +this.value; save(); };
  $("col").onchange = function () { col = +this.value; save(); };
  $("new").onclick = newGame;
  $("undo").onclick = undo;
  $("flip").onclick = function () { flip = !flip; save(); draw(); };
  $("bd").onclick = function (e) { var t = e.target.closest(".s"); if (t) click(+t.getAttribute("data-s")); };
  rebuild(Array.isArray(sv.moves) ? sv.moves : []);
  draw(); think();
})();`;

const engine = ENGINE.map(([id, f]) => `<script id="${id}">${safe(slim(rd(f)))}</script>`).join("\n");
const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Шахматы · DIR-300</title>
<style>${CSS.trim()}</style></head><body>
${BODY}
${engine}
<script>${safe(slim(APP))}</script>
</body></html>
`;
fs.mkdirSync(path.join(root, "router"), { recursive: true });
fs.writeFileSync(path.join(root, "router/chess.html"), html);
console.log(`router/chess.html ${(Buffer.byteLength(html) / 1024).toFixed(1)} КБ`);
