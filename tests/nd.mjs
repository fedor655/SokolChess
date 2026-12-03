// Rules checks for 3D (Raumschach) and 4D chess: move counts, no king captures, no moves into check,
// attack detection agrees with capture generation, the bot returns legal moves in time.
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
globalThis.Sokol = {};
vm.runInThisContext(fs.readFileSync(path.join(root, "app/nd.js"), "utf8"), { filename: "nd.js" });
const S = globalThis.Sokol;
let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log("FAIL:", msg); } };
for (const id of ["raum", "hyper"]) {
  const spec = S.ND_SPECS[id], b0 = new S.NDBoard(spec);
  const first = b0.legal().length;
  let plies = 0, kingCaps = 0, selfCheck = 0, mismatch = 0, results = {};
  for (let n = 0; n < 20; n++) {
    const b = new S.NDBoard(spec);
    for (let ply = 0; ply < 300; ply++) {
      const moves = b.legal();
      if (!moves.length) { results[b.inCheck() ? "mate" : "stalemate"] = (results[b.inCheck() ? "mate" : "stalemate"] || 0) + 1; break; }
      for (const m of moves) if ((b.board[m.to] & 15) === 6) kingCaps++;
      if (ply % 9 === 0) { // captures the opponent could make == squares it attacks (for occupied non-king squares)
        const opp = b.turn ^ 1, caps = new Set(b.gen(opp).filter(m => b.board[m.to]).map(m => m.to));
        for (let i = 0; i < b.geo.n; i++) {
          const c = b.board[i];
          if (!c || (c >> 4) === opp || (c & 15) === 6) continue;
          if (caps.has(i) !== b.attacked(i, opp)) mismatch++;
        }
      }
      const col = b.turn, m = moves[Math.floor(Math.random() * moves.length)];
      b.make(m);
      if (b.attacked(b.king[col], col ^ 1)) selfCheck++;
      plies++;
    }
  }
  check(!kingCaps, `${id}: ${kingCaps} king captures generated`);
  check(!selfCheck, `${id}: ${selfCheck} moves into check`);
  check(!mismatch, `${id}: ${mismatch} attack mismatches`);
  // bot
  const b = new S.NDBoard(spec), t = Date.now();
  const r = S.ndThink({ id: 1, spec: id, board: Array.from(b.board), turn: 0, quiet: 0, timeMs: 700 });
  const legal = b.legal().some(m => m.from === r.move.from && m.to === r.move.to);
  check(legal, `${id}: bot move is not legal`);
  console.log(`${id}: ${b0.geo.n} cells, ${b0.geo.nd} directions, ${first} first moves, ${plies} random plies ${JSON.stringify(results)}; bot depth ${r.depth}, ${r.nodes} nodes in ${Date.now() - t} ms: ${S.ndCellName(spec, r.move.from)}-${S.ndCellName(spec, r.move.to)}`);
  // a mate in one must be found (raum only)
  if (id === "raum") {
    const g = new S.NDBoard(spec); g.board.fill(0);
    const at = (x, y, z) => g.geo.idx([x, y, z]);
    // black king in the corner, white king in the centre: Q(1,1,4)-(1,1,1) is mate (the queen covers all 7 neighbours)
    g.board[at(0, 0, 0)] = 6 | 16; g.board[at(2, 2, 2)] = 6; g.board[at(1, 1, 4)] = 5; g.findKings();
    const res = S.ndThink({ id: 2, spec: id, board: Array.from(g.board), turn: 0, quiet: 0, timeMs: 1500 });
    g.make(res.move);
    const st = g.status();
    check(st && st.reason === "мат", `raum: bot missed a mate in one (${JSON.stringify(res)})`);
  }
}
console.log(fails ? fails + " FAILED" : "all 3D/4D checks passed");
process.exit(fails ? 1 : 0);
