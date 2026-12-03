// Move generator correctness: perft on the standard test positions.
import { loadEngine } from "./load.mjs";
const S = loadEngine();

function perft(b, depth) {
  if (depth === 0) return 1;
  let n = 0;
  for (const m of b.genPseudo()) {
    b.makeMove(m);
    if (!b.isAttacked(b.kings[b.turn ^ 1], b.turn)) n += perft(b, depth - 1);
    b.unmakeMove();
  }
  return n;
}

const cases = [
  ["startpos", "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", [1, 20, 400, 8902, 197281, 4865609]],
  ["kiwipete", "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", [1, 48, 2039, 97862, 4085603]],
  ["pos3", "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", [1, 14, 191, 2812, 43238, 674624]],
  ["pos4", "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", [1, 6, 264, 9467, 422333]],
  ["pos5", "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", [1, 44, 1486, 62379, 2103487]],
  ["pos6", "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10", [1, 46, 2079, 89890, 3894594]],
];

let allOk = true, nodes = 0, ms = 0;
for (const [name, fen, expected] of cases) {
  for (let d = 1; d < expected.length; d++) {
    const b = new S.Board(fen);
    const h0 = b.hashLo, h1 = b.hashHi;
    const t0 = Date.now();
    const got = perft(b, d);
    const dt = Date.now() - t0;
    nodes += got; ms += dt;
    const ok = got === expected[d] && b.hashLo === h0 && b.hashHi === h1 && b.toFen() === new S.Board(fen).toFen();
    if (!ok) allOk = false;
    if (!ok || d === expected.length - 1) console.log(`${ok ? "OK  " : "FAIL"} ${name} d${d}: ${got} (exp ${expected[d]}) ${dt}ms`);
    if (!ok) break;
  }
}
// incremental hash must equal a from-scratch hash after random games
let hashOk = true;
for (let g = 0; g < 200 && hashOk; g++) {
  const b = new S.Board();
  for (let i = 0; i < 80; i++) {
    const ms2 = b.legalMoves();
    if (!ms2.length) break;
    b.makeMove(ms2[Math.floor(Math.random() * ms2.length)]);
    const lo = b.hashLo, hi = b.hashHi;
    b.computeHash();
    if (lo !== b.hashLo || hi !== b.hashHi) { hashOk = false; console.log("HASH MISMATCH", b.toFen()); break; }
  }
}
console.log(`hash consistency: ${hashOk ? "OK" : "FAIL"}`);
console.log(`${(nodes / ms / 1000).toFixed(1)} Mnps`);
console.log(allOk && hashOk ? "ALL PERFT PASSED" : "PERFT FAILED");
process.exit(allOk && hashOk ? 0 : 1);
