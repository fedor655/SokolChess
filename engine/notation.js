// Move notation in three styles. User style: pawn = no letter, K = knight, B = bishop,
// R = rook, Q = queen, K^ = king. Also international (N, K) and Russian (К, С, Л, Ф, Кр).
(function (S) {
  "use strict";
  const { PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING, typeOf, fileOf, rankOf, sqName, nameToSq } = S;
  const STYLE_USER = 0, STYLE_INTL = 1, STYLE_RU = 2;
  const LETTERS = [
    ["", "", "K", "B", "R", "Q", "K^"],
    ["", "", "N", "B", "R", "Q", "K"],
    ["", "", "К", "С", "Л", "Ф", "Кр"],
  ];
  const STYLE_NAMES = ["Моя (K — конь, K^ — король)", "Международная (N, K)", "Русская (К, С, Л, Ф, Кр)"];
  const PIECE_NAME = ["", "пешка", "конь", "слон", "ладья", "ферзь", "король"];
  const PIECE_NAME_ACC = ["", "пешку", "коня", "слона", "ладью", "ферзя", "короля"];
  const pieceLetter = (type, style) => LETTERS[style][type];

  // SAN of a legal move `m` in position `b`.
  function toSan(b, m, style = STYLE_USER, withCheck = true) {
    let s;
    if (m.castle) s = m.castle === 1 ? "O-O" : "O-O-O";
    else {
      const piece = b.sq[m.from], type = typeOf(piece), cap = m.cap || m.ep;
      if (type === PAWN) {
        s = (cap ? "abcdefgh"[fileOf(m.from)] + "x" : "") + sqName(m.to);
        if (m.promo) s += "=" + pieceLetter(m.promo, style);
      } else {
        s = pieceLetter(type, style);
        let ambig = false, sameFile = false, sameRank = false;
        for (const o of b.legalMoves()) {
          if (o.to !== m.to || o.from === m.from || b.sq[o.from] !== piece) continue;
          ambig = true;
          if (fileOf(o.from) === fileOf(m.from)) sameFile = true;
          if (rankOf(o.from) === rankOf(m.from)) sameRank = true;
        }
        if (ambig) s += !sameFile ? "abcdefgh"[fileOf(m.from)] : !sameRank ? String(rankOf(m.from) + 1) : sqName(m.from);
        s += (cap ? "x" : "") + sqName(m.to);
      }
    }
    if (withCheck) {
      b.makeMove(m);
      if (b.inCheck()) s += b.hasLegalMove() ? "+" : "#";
      b.unmakeMove();
    }
    return s;
  }

  // Parse international SAN ("Nf3", "exd5", "e8=Q", "O-O") into a legal move of `b`.
  function parseSan(b, san) {
    let s = String(san).replace(/[+#!?]/g, "").trim();
    if (!s) return null;
    const legal = b.legalMoves();
    if (/^[O0]-[O0]-[O0]$/.test(s)) return legal.find(m => m.castle === 2) || null;
    if (/^[O0]-[O0]$/.test(s)) return legal.find(m => m.castle === 1) || null;
    let promo = 0;
    const pm = s.match(/([a-h][18])=?([NBRQ])$/);
    if (pm) { promo = { N: KNIGHT, B: BISHOP, R: ROOK, Q: QUEEN }[pm[2]]; s = s.slice(0, s.length - pm[0].length) + pm[1]; }
    let type = PAWN;
    if (/^[NBRQK]/.test(s)) { type = { N: KNIGHT, B: BISHOP, R: ROOK, Q: QUEEN, K: KING }[s[0]]; s = s.slice(1); }
    s = s.replace("x", "");
    if (!/[a-h][1-8]$/.test(s)) return null;
    const to = nameToSq(s.slice(-2)), dis = s.slice(0, -2);
    return legal.find(m => m.to === to && typeOf(b.sq[m.from]) === type && m.promo === promo &&
      [...dis].every(ch => (ch >= "a" && ch <= "h") ? fileOf(m.from) === ch.charCodeAt(0) - 97 : rankOf(m.from) === +ch - 1)) || null;
  }

  // "12. d4 exd4 13. Kxd4" — a line of moves from position `start` (moves are legal move objects or UCI strings).
  function formatLine(start, moves, style = STYLE_USER, maxPlies = 10) {
    const b = start.clone();
    let out = "", first = true;
    for (let i = 0; i < moves.length && i < maxPlies; i++) {
      const x = moves[i];
      const m = typeof x === "string" ? b.moveFromUci(x) : x && b.findMove(x.from, x.to, x.promo);
      if (!m) break;
      if (b.turn === 0) out += b.fullmove + ". ";
      else if (first) out += b.fullmove + "… ";
      out += toSan(b, m, style) + " ";
      b.makeMove(m);
      first = false;
    }
    return out.trim();
  }

  // Score text: "+1.25", "−0.40", "#3", "−#2" (from White's point of view).
  function scoreText(cpWhite) {
    if (Math.abs(cpWhite) > S.MATE_BOUND) {
      const n = Math.ceil((S.MATE - Math.abs(cpWhite)) / 2);
      return (cpWhite > 0 ? "#" : "−#") + n;
    }
    const v = (cpWhite / 100).toFixed(2);
    return cpWhite > 0 ? "+" + v : cpWhite < 0 ? "−" + v.slice(1) : "0.00";
  }

  Object.assign(S, { STYLE_USER, STYLE_INTL, STYLE_RU, STYLE_NAMES, PIECE_NAME, PIECE_NAME_ACC, pieceLetter, toSan, parseSan, formatLine, scoreText });
})(typeof globalThis !== "undefined" ? globalThis.Sokol : self.Sokol);
