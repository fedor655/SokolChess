#!/usr/bin/env node
// Sokol Chess server: serves the app (../dist) and hosts game rooms over WebSocket, for playing
// over the local network or, behind a public address / tunnel, online. No dependencies.
//   node server/server.js [port]          (default port 8080, or env PORT; env HOST=127.0.0.1 behind nginx)
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");

const PORT = +(process.env.PORT || process.argv[2] || 8080);
// HOST=127.0.0.1 keeps the server reachable only through a reverse proxy (nginx on a VPS)
const HOST = process.env.HOST || "";
const LOCAL_ONLY = !!HOST && HOST !== "0.0.0.0" && HOST !== "::";
const ROOT = path.resolve(__dirname, "..", "dist");
const GAMES = { classic: [2], four: [4], three: [3], raum: [2], hyper: [2] };
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml",
  ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8",
};

// addresses friends can open, most likely first: Wi-Fi, then Ethernet, then virtual LANs (Radmin VPN,
// ZeroTier…); adapters of virtual machines and link-local addresses are useless to them and left out
function lanAddresses() {
  const out = [];
  if (LOCAL_ONLY) return out;
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (/vmware|virtualbox|vbox|hyper-v|vethernet|wsl|docker|loopback/i.test(name)) continue;
    for (const a of list || []) {
      if (a.family !== "IPv4" || a.internal || a.address.startsWith("169.254.")) continue;
      const rank = /wi-?fi|wlan|wireless|беспровод/i.test(name) ? 0
        : /radmin|zerotier|hamachi|tailscale/i.test(name) ? 2
        : /ethernet|^eth|^en|^lan|локальн/i.test(name) && !a.address.startsWith("192.168.56.") ? 1 : 3;
      out.push({ url: `http://${a.address}:${PORT}/`, name, rank });
    }
  }
  return out.sort((x, y) => x.rank - y.rank);
}
const lanUrls = () => lanAddresses().map(x => x.url);

// ---------------- HTTP: static files + tiny API ----------------
const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, "http://localhost"); } catch (e) { res.writeHead(400); return res.end(); }
  if (url.pathname === "/api/info") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ lan: lanUrls(), rooms: rooms.size, players: clients.size }));
  }
  let p;
  try { p = decodeURIComponent(url.pathname); } catch (e) { res.writeHead(400); return res.end(); }
  if (p.endsWith("/")) p += "index.html";
  const file = path.normalize(path.join(ROOT, p));
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end(fs.existsSync(ROOT) ? "Не найдено" : "Сначала соберите приложение: node tools/build.mjs");
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" || p.endsWith("sw.js") || ext === ".webmanifest" ? "no-cache" : "public, max-age=86400",
      "Content-Length": st.size,
    });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(file).pipe(res);
  });
});

// ---------------- WebSocket (RFC 6455, text frames) ----------------
const clients = new Set();
class Client {
  constructor(socket) {
    this.socket = socket; this.buf = Buffer.alloc(0); this.frags = [];
    this.id = null; this.name = "Игрок"; this.room = null; this.alive = true;
    socket.on("data", d => { try { this.onData(d); } catch (e) { socket.destroy(); } });
    socket.on("close", () => this.onClose());
    socket.on("error", () => socket.destroy());
    clients.add(this);
  }
  onData(d) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0], b1 = this.buf[1], op = b0 & 0x0f;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      if (len > 256 * 1024) return this.socket.destroy();
      const masked = b1 & 0x80, maskAt = off;
      if (masked) off += 4;
      if (this.buf.length < off + len) return;
      let payload = Buffer.from(this.buf.subarray(off, off + len));
      if (masked) for (let i = 0; i < payload.length; i++) payload[i] ^= this.buf[maskAt + (i & 3)];
      this.buf = this.buf.subarray(off + len);
      if (op === 0x8) { this.frame(0x8, Buffer.alloc(0)); this.socket.end(); return; }
      if (op === 0x9) { this.frame(0xA, payload); continue; }
      if (op === 0xA) { this.alive = true; continue; }
      this.frags.push(payload);
      if (b0 & 0x80) {
        const text = Buffer.concat(this.frags).toString("utf8");
        this.frags = [];
        let msg;
        try { msg = JSON.parse(text); } catch (e) { continue; }
        if (msg && typeof msg === "object") handle(this, msg);
      }
    }
  }
  frame(op, payload) {
    const n = payload.length;
    let head;
    if (n < 126) head = Buffer.from([0x80 | op, n]);
    else if (n < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | op; head[1] = 126; head.writeUInt16BE(n, 2); }
    else { head = Buffer.alloc(10); head[0] = 0x80 | op; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
    if (!this.socket.destroyed) this.socket.write(Buffer.concat([head, payload]));
  }
  send(obj) { this.frame(0x1, Buffer.from(JSON.stringify(obj))); }
  onClose() {
    clients.delete(this);
    const r = this.room;
    if (r) { touch(r); roomUpdate(r); }
    lobbyUpdate();
  }
}

server.on("upgrade", (req, socket) => {
  let pathname = "";
  try { pathname = new URL(req.url, "http://localhost").pathname; } catch (e) { /* ignore */ }
  const key = req.headers["sec-websocket-key"];
  if (pathname !== "/ws" || !key) return socket.destroy();
  const accept = crypto.createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
  socket.setNoDelay(true);
  new Client(socket);
});

setInterval(() => {
  for (const c of clients) {
    if (!c.alive) { c.socket.destroy(); continue; }
    c.alive = false;
    try { c.frame(0x9, Buffer.alloc(0)); } catch (e) { c.socket.destroy(); }
  }
  // drop rooms nobody has touched for 30 minutes
  for (const [code, r] of rooms) if (!membersOnline(r) && Date.now() - r.touched > 30 * 60 * 1000) rooms.delete(code);
}, 25000).unref();

// ---------------- rooms ----------------
const rooms = new Map();
const str = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u001f]/g, "").slice(0, max);
function newCode() {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let c;
  do { c = ""; for (let i = 0; i < 4; i++) c += A[crypto.randomInt(A.length)]; } while (rooms.has(c));
  return c;
}
const touch = r => { r.touched = Date.now(); };
const isOnline = id => { for (const c of clients) if (c.id === id && c.room) return true; return false; };
const membersOnline = r => { for (const c of clients) if (c.room === r) return true; return false; };
const seatOf = (r, id) => r.players.findIndex(p => p && !p.bot && p.id === id);
function publicRoom(r) {
  return {
    code: r.code, game: r.game, title: r.title, seats: r.seats, opts: r.opts, round: r.round, moves: r.log.length,
    host: seatOf(r, r.host),
    players: r.players.map(p => p && { name: p.name, bot: !!p.bot, online: p.bot ? true : isOnline(p.id) }),
    watchers: [...clients].filter(c => c.room === r && seatOf(r, c.id) < 0).length,
  };
}
function roomUpdate(r, onlyTo) {
  const pr = publicRoom(r);
  for (const c of clients) if (c.room === r && (!onlyTo || c === onlyTo))
    c.send({ t: "room", room: pr, seat: seatOf(r, c.id), log: r.log });
}
function lobbyList() {
  return [...rooms.values()].sort((a, b) => b.created - a.created).slice(0, 50).map(publicRoom);
}
function lobbyUpdate() {
  const list = lobbyList();
  for (const c of clients) if (!c.room) c.send({ t: "rooms", rooms: list });
}
function enter(c, r) {
  if (c.room && c.room !== r) leave(c);
  c.room = r; touch(r);
  roomUpdate(r); lobbyUpdate();
}
function leave(c) {
  const r = c.room;
  if (!r) return;
  c.room = null;
  const s = seatOf(r, c.id);
  if (s >= 0 && !r.log.length) r.players[s] = null; // game not started: free the seat
  if (!r.players.some(p => p && !p.bot)) rooms.delete(r.code);
  else roomUpdate(r);
  lobbyUpdate();
}

function handle(c, m) {
  switch (m.t) {
    case "hello": {
      c.id = str(m.id, 64) || crypto.randomUUID();
      c.name = str(m.name, 24).trim() || "Игрок";
      c.send({ t: "hello", lan: lanUrls(), rooms: lobbyList() });
      // reconnect into the room where this client still has a seat
      for (const r of rooms.values()) {
        const s = seatOf(r, c.id);
        if (s >= 0) { r.players[s].name = c.name; enter(c, r); break; }
      }
      break;
    }
    case "name": {
      c.name = str(m.name, 24).trim() || c.name;
      if (c.room) { const s = seatOf(c.room, c.id); if (s >= 0) c.room.players[s].name = c.name; roomUpdate(c.room); }
      break;
    }
    case "list": c.send({ t: "rooms", rooms: lobbyList() }); break;
    case "create": {
      if (!c.id) return;
      const game = GAMES[m.game] ? m.game : "classic";
      const seats = GAMES[game][0];
      const r = {
        code: newCode(), game, seats, title: str(m.title, 40), opts: m.opts && typeof m.opts === "object" ? m.opts : {},
        players: new Array(seats).fill(null), log: [], round: 1, host: c.id, created: Date.now(), touched: Date.now(),
      };
      const seat = Number.isInteger(m.seat) && m.seat >= 0 && m.seat < seats ? m.seat : 0;
      r.players[seat] = { id: c.id, name: c.name };
      for (const b of Array.isArray(m.bots) ? m.bots : [])
        if (Number.isInteger(b) && b >= 0 && b < seats && !r.players[b]) r.players[b] = { bot: true, name: "Бот" };
      rooms.set(r.code, r);
      enter(c, r);
      break;
    }
    case "join": {
      const r = rooms.get(str(m.code, 8).toUpperCase());
      if (!r) return c.send({ t: "error", msg: "Комната не найдена" });
      if (seatOf(r, c.id) < 0) {
        let s = Number.isInteger(m.seat) && !r.players[m.seat] ? m.seat : r.players.findIndex(p => !p);
        if (s >= 0 && !m.watch) r.players[s] = { id: c.id, name: c.name };
      }
      enter(c, r);
      break;
    }
    case "leave": leave(c); c.send({ t: "rooms", rooms: lobbyList() }); break;
    case "act": {
      const r = c.room;
      if (!r) return;
      let seat = seatOf(r, c.id);
      // the host moves for bot seats
      if (Number.isInteger(m.seat) && r.players[m.seat] && r.players[m.seat].bot && r.host === c.id) seat = m.seat;
      if (seat < 0) return;
      if (m.n !== r.log.length) return roomUpdate(r, c); // stale: resync the sender
      const entry = { a: m.a, seat };
      r.log.push(entry); touch(r);
      for (const o of clients) if (o.room === r) o.send({ t: "act", n: r.log.length - 1, a: entry.a, seat });
      if (r.log.length === 1) lobbyUpdate();
      break;
    }
    case "chat": {
      const r = c.room;
      if (!r) return;
      const text = str(m.text, 300).trim();
      if (text) for (const o of clients) if (o.room === r) o.send({ t: "chat", name: c.name, seat: seatOf(r, c.id), text });
      break;
    }
    case "restart": {
      const r = c.room;
      if (!r || seatOf(r, c.id) < 0) return;
      r.log = []; r.round++;
      if (m.rotate && r.seats === 2) r.players.reverse(); // rematch with colours swapped
      touch(r); roomUpdate(r); lobbyUpdate();
      break;
    }
    case "seat": { // bots: host may add/remove a bot in a free seat before the game starts
      const r = c.room;
      if (!r || r.host !== c.id || r.log.length || !Number.isInteger(m.seat) || m.seat < 0 || m.seat >= r.seats) return;
      const p = r.players[m.seat];
      if (!p) r.players[m.seat] = { bot: true, name: "Бот" };
      else if (p.bot) r.players[m.seat] = null;
      roomUpdate(r); lobbyUpdate();
      break;
    }
  }
}

server.on("error", e => {
  console.error(e.code === "EADDRINUSE" ? `Порт ${PORT} занят. Запустите с другим: node server/server.js 8081` : e);
  process.exit(1);
});
const onListen = () => {
  const lan = lanAddresses();
  console.log("\n  Sokol Chess — сервер запущен\n");
  console.log(`  На этом компьютере:   http://${LOCAL_ONLY ? HOST : "localhost"}:${PORT}/`);
  for (const a of lan) console.log(`  В локальной сети:     ${a.url}   (${a.name})`);
  console.log("\n  Друзья в той же Wi-Fi сети открывают адрес «В локальной сети» в браузере.");
  console.log("  Для игры через интернет нужен внешний адрес (белый IP с пробросом порта, VPS или туннель).");
  console.log("  Остановить: Ctrl+C\n");
};
if (HOST) server.listen(PORT, HOST, onListen); else server.listen(PORT, onListen);
