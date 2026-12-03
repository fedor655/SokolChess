// Search, notation, book and bot sanity checks.
import { loadEngine } from "./load.mjs";
const S = loadEngine();
let fails = 0;
const check = (name, cond, extra = "") => { console.log(`${cond ? "OK  " : "FAIL"} ${name} ${extra}`); if (!cond) fails++; };

// tactics: the search must find these moves
const tactics = [
  ["mate in 1 (back rank)", "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1", "a1a8"],
  ["scholar's mate", "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4", "h5f7"],
  ["forced mate found", "6k1/pp4pp/8/8/8/8/5PPP/1Q2R1K1 w - - 0 1", "mate"],
  ["capture hanging rook", "4k3/8/8/8/8/8/1r6/4K2R w K - 0 1", null],
];
const searcher = new S.Searcher(18);
for (const [name, fen, best] of tactics) {
  const b = new S.Board(fen);
  const r = searcher.search(b, { timeMs: 1500 });
  const info = `got ${b.uci(r.bestMove)} score ${r.score} d${r.depth} ${r.nodes} nodes ${r.timeMs}ms`;
  if (best === "mate") check(name, r.score > S.MATE_BOUND, info);
  else if (best) check(name, b.uci(r.bestMove) === best, info);
  else console.log(`info ${name}: ${info}`);
}
{
  const b = new S.Board("q3k3/8/8/1N6/8/8/8/4K3 w - - 0 1");
  const r = searcher.search(b, { timeMs: 1000 });
  check("knight fork Nc7+", b.uci(r.bestMove) === "b5c7", `got ${b.uci(r.bestMove)} ${r.score}`);
}
// speed
{
  const b = new S.Board();
  const t0 = Date.now();
  const r = searcher.search(b, { timeMs: 3000 });
  console.log(`startpos: depth ${r.depth}, ${r.nodes} nodes, ${(r.nodes / (Date.now() - t0)).toFixed(0)} kn/s, best ${b.uci(r.bestMove)} (${r.score})`);
}
// mate with KQ vs K (mop-up) — engine should mate within 30 moves against a random-ish defender
{
  const b = new S.Board("8/8/8/4k3/8/8/8/3QK3 w - - 0 1");
  const bot = new S.Searcher(18);
  let plies = 0, res = null;
  while (plies < 80) {
    res = b.status();
    if (res) break;
    if (b.turn === 0) { const r = bot.search(b, { timeMs: 150 }); b.makeMove(r.bestMove); }
    else { const ms = b.legalMoves(); b.makeMove(ms[Math.floor(Math.random() * ms.length)]); }
    plies++;
  }
  check("KQK converted", res && res.reason === "мат", `${res && res.reason} after ${plies} plies`);
}
// notation
{
  const b = new S.Board();
  const m = S.parseSan(b, "Nf3");
  check("parse Nf3", m && b.uci(m) === "g1f3");
  check("user style knight", S.toSan(b, m, S.STYLE_USER) === "Kf3", S.toSan(b, m, S.STYLE_USER));
  check("russian style", S.toSan(b, m, S.STYLE_RU) === "Кf3", S.toSan(b, m, S.STYLE_RU));
  const k = new S.Board("4k3/8/8/8/8/8/8/4K3 w - - 0 1");
  check("user style king", S.toSan(k, k.moveFromUci("e1e2"), S.STYLE_USER) === "K^e2");
  const p = new S.Board("4k3/P7/8/8/8/8/8/4K3 w - - 0 1");
  check("promotion", S.toSan(p, p.moveFromUci("a7a8q"), S.STYLE_USER) === "a8=Q+", S.toSan(p, p.moveFromUci("a7a8q"), S.STYLE_USER));
  check("parse promotion", S.parseSan(p, "a8=Q") && p.uci(S.parseSan(p, "a8=Q")) === "a7a8q");
  const c = new S.Board("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
  check("castle parse", S.parseSan(c, "O-O-O") && c.uci(S.parseSan(c, "O-O-O")) === "e1c1");
}
// book
{
  S.Book.load();
  check("book loaded", S.Book.positions.size > 300 && S.Book.errors.length === 0, `${S.Book.positions.size} positions, errors: ${S.Book.errors.join("; ")}`);
  const b = new S.Board();
  for (const u of ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5"]) b.makeMove(b.moveFromUci(u));
  check("opening name", S.Book.gameName(b) === "Испанская партия", S.Book.gameName(b));
}
// status
{
  const b = new S.Board("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
  check("stalemate", b.status() && b.status().reason === "пат");
  const r = new S.Board();
  for (const u of ["g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6", "f3g1", "f6g8"]) r.makeMove(r.moveFromUci(u));
  check("threefold", r.status() && r.status().reason === "троекратное повторение");
}
// bot levels produce legal moves quickly
for (const elo of [200, 800, 1500, 2000, 2400, 2800]) {
  const bot = new S.Bot(18);
  const b = new S.Board("r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3");
  const t0 = Date.now();
  const r = bot.choose(b, elo);
  check(`bot ${elo}`, r.move && b.isLegal(r.move), `${b.uci(r.move)} ${r.book ? "(book)" : ""} ${Date.now() - t0}ms`);
}
console.log(fails ? `${fails} FAILED` : "ALL ENGINE TESTS PASSED");
process.exit(fails ? 1 : 0);
