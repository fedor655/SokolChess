// Rules checks for the 3- and 4-player boards: kings are never captured, attack detection agrees with
// move generation, lines on the triangle board are reversible, random games run to the end.
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
globalThis.Sokol = { UI: {}, Net: {} };
vm.runInThisContext(fs.readFileSync(path.join(root, "app/multi.js"), "utf8"), { filename: "multi.js" });
const S = globalThis.Sokol;
const K = 6;
let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log("FAIL:", msg); } };

let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

for (const [game, shape] of [["four", "square"], ["four", "circle"], ["three", "triangle"], ["three", "circle"]]) {
  const v = S.multiVariant(game, shape), g = v.geom;
  const G = new S.MultiGame(v);
  const start = G.legal().length;
  // geometry: every orthogonal link can be walked back
  let bad = 0;
  for (let i = 0; i < g.n; i++) for (let d = 0; d < 4; d++) {
    const j = g.step[i * 4 + d];
    if (j < 0) continue;
    const back = (g.sdir[i * 4 + d] + 2) % 4;
    if (g.step[j * 4 + back] !== i) bad++;
  }
  check(!bad, `${game}/${shape}: ${bad} one-way links`);
  const forks = [];
  for (let i = 0; i < g.n; i++) for (let q = 0; q < 4; q++) if (g.diag[i * 4 + q].length > 1) forks.push(i);
  if (shape === "triangle") check(new Set(forks).size === 6, `triangle: diagonals fork at ${new Set(forks).size} cells, expected the 6 centre cells`);
  else check(!forks.length, `${game}/${shape}: unexpected diagonal forks`);

  // random games (bots and random movers mixed)
  let plies = 0, games = 0, kingTargets = 0, selfCheck = 0, attackMismatch = 0, botMs = 0, botN = 0, results = {};
  for (let n = 0; n < 12; n++) {
    const G = new S.MultiGame(v);
    for (let ply = 0; ply < 500 && !G.over(); ply++) {
      const p = G.turn, moves = G.legal(p);
      for (const m of moves) if (G.board[m.to] && (G.board[m.to] & 7) === K) kingTargets++;
      // attack detection must agree with the captures the others could make
      if (ply % 7 === 0) {
        for (let o = 0; o < G.np; o++) {
          if (o === p || !G.alive[o]) continue;
          const caps = new Set(G.pseudo(o).filter(m => G.board[m.to]).map(m => m.to));
          for (let i = 0; i < G.n; i++) {
            const c = G.board[i];
            if (!c || (c >> 3) === o || (c & 7) === K) continue;
            if (caps.has(i) !== (G.attackBy(i, x => x === o) < Infinity)) attackMismatch++;
          }
        }
      }
      let m;
      if (n % 3 === 0) { const t = Date.now(); m = S.multiBotMove(G, rnd); botMs += Date.now() - t; botN++; }
      else m = moves[Math.floor(rnd() * moves.length)];
      G.play(m);
      if (G.alive[p] && G.inCheck(p)) selfCheck++;
      plies++;
    }
    games++;
    const r = G.winner >= 0 ? "win" : G.drawn ? "draw" : "unfinished";
    results[r] = (results[r] || 0) + 1;
  }
  check(!kingTargets, `${game}/${shape}: ${kingTargets} moves capture a king`);
  check(!selfCheck, `${game}/${shape}: ${selfCheck} moves leave the own king in check`);
  check(!attackMismatch, `${game}/${shape}: ${attackMismatch} attack/move-generation mismatches`);
  console.log(`${game}/${shape}: ${g.n} cells, ${start} first moves, ${games} games, ${plies} plies, results ${JSON.stringify(results)}, bot ${(botMs / Math.max(1, botN)).toFixed(1)} ms/move`);
}
console.log(fails ? `${fails} FAILED` : "all multi-player checks passed");
process.exit(fails ? 1 : 0);
