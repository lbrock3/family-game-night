// Chess bots.
//   easy    mostly random, but grabs a free piece or gives checkmate when it sees one
//   normal  looks one move ahead for itself and one reply (2 plies), material plus piece position
//   hard    looks 3 plies ahead with alpha-beta pruning, then follows captures to the end
//           so it doesn't walk into simple trades it loses
// Bots always agree to a take-back and accept a draw only when they're clearly behind.
const E = require('../chess/engine');
const { randInt } = require('../rng');

const VAL = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 0 };
// Piece-square tables from White's point of view, index = rank*8+file (rank 0 = rank 1)
const PST = {
  P: [0,0,0,0,0,0,0,0, 5,10,10,-20,-20,10,10,5, 5,-5,-10,0,0,-10,-5,5, 0,0,0,20,20,0,0,0, 5,5,10,25,25,10,5,5, 10,10,20,30,30,20,10,10, 50,50,50,50,50,50,50,50, 0,0,0,0,0,0,0,0],
  N: [-50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,5,5,0,-20,-40, -30,5,10,15,15,10,5,-30, -30,0,15,20,20,15,0,-30, -30,5,15,20,20,15,5,-30, -30,0,10,15,15,10,0,-30, -40,-20,0,0,0,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50],
  B: [-20,-10,-10,-10,-10,-10,-10,-20, -10,5,0,0,0,0,5,-10, -10,10,10,10,10,10,10,-10, -10,0,10,10,10,10,0,-10, -10,5,5,10,10,5,5,-10, -10,0,5,10,10,5,0,-10, -10,0,0,0,0,0,0,-10, -20,-10,-10,-10,-10,-10,-10,-20],
  R: [0,0,0,5,5,0,0,0, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, 5,10,10,10,10,10,10,5, 0,0,0,0,0,0,0,0],
  Q: [-20,-10,-10,-5,-5,-10,-10,-20, -10,0,5,0,0,0,0,-10, -10,5,5,5,5,5,0,-10, 0,0,5,5,5,5,0,-5, -5,0,5,5,5,5,0,-5, -10,0,5,5,5,5,0,-10, -10,0,0,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20],
  K: [20,30,10,0,0,10,30,20, 20,20,0,0,0,0,20,20, -10,-20,-20,-20,-20,-20,-20,-10, -20,-30,-30,-40,-40,-30,-30,-20, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30],
};

// Score from White's point of view
function evaluate(board) {
  let s = 0;
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (!p) continue;
    const up = p.toUpperCase();
    if (p === up) s += VAL[up] + PST[up][i];
    else s -= VAL[up] + PST[up][(7 - (i >> 3)) * 8 + (i & 7)];
  }
  return s;
}

const MATE = 100000;
const order = (moves) =>
  moves
    .map((m) => ({ m, k: (m.captured ? 10 * VAL[m.captured.toUpperCase()] - VAL[m.piece.toUpperCase()] / 10 : 0) + (m.promotion ? 800 : 0) }))
    .sort((a, b) => b.k - a.k)
    .map((x) => x.m);

let nodes = 0;
const NODE_LIMIT = 30000; // keeps the hard bot under about a second a move on a small server

// Follow captures only, so the search doesn't stop in the middle of a trade
function quiesce(pos, alpha, beta, sign, depth) {
  nodes++;
  const stand = sign * evaluate(pos.board);
  if (stand >= beta) return stand;
  if (stand > alpha) alpha = stand;
  if (depth <= 0 || nodes > NODE_LIMIT) return stand;
  for (const m of order(E.legal(pos).filter((x) => x.captured || x.promotion))) {
    const v = -quiesce(E.make(pos, m), -beta, -alpha, -sign, depth - 1);
    if (v >= beta) return v;
    if (v > alpha) alpha = v;
  }
  return alpha;
}

function negamax(pos, depth, alpha, beta, sign, ply, qs) {
  nodes++;
  const moves = E.legal(pos);
  if (!moves.length) return E.inCheck(pos) ? -MATE + ply : 0;
  if (pos.half >= 100 || E.insufficient(pos.board)) return 0;
  if (depth === 0) return qs ? quiesce(pos, alpha, beta, sign, 4) : sign * evaluate(pos.board);
  let best = -Infinity;
  for (const m of order(moves)) {
    const v = -negamax(E.make(pos, m), depth - 1, -beta, -alpha, -sign, ply + 1, qs);
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta || nodes > NODE_LIMIT) break;
  }
  return best;
}

function bestMove(pos, depth, qs, noise) {
  nodes = 0;
  const sign = pos.turn === 'w' ? 1 : -1;
  let best = null;
  let bestV = -Infinity;
  for (const m of order(E.legal(pos))) {
    const v = -negamax(E.make(pos, m), depth - 1, -Infinity, Infinity, -sign, 1, qs) + (noise ? Math.random() * noise : 0);
    if (v > bestV) { bestV = v; best = m; }
    if (nodes > NODE_LIMIT) break; // out of time: keep the best of the moves checked so far (checked best-first)
  }
  return { move: best, score: bestV };
}

const toAction = (m) => ({ type: 'move', from: E.sqName(m.from), to: E.sqName(m.to), promotion: m.promotion ? m.promotion.toUpperCase() : undefined });

function decide(view, level, me) {
  if (view.finished || !view.myColor) return null;
  // Answer the other player's questions first
  if (view.undoRequest && view.undoRequest.by !== me) return { type: 'acceptUndo', _fast: true };
  if (view.drawOffer && view.drawOffer !== me) {
    const pos = E.fromFen(view.fen);
    const myScore = (view.myColor === 'w' ? 1 : -1) * evaluate(pos.board);
    return { type: myScore < -300 ? 'acceptDraw' : 'declineDraw', _fast: true };
  }
  if (!view.myTurn) return null;
  const pos = E.fromFen(view.fen);
  const moves = E.legal(pos);
  if (!moves.length) return null;

  if (level === 'easy') {
    // Checkmate in one if it's there, otherwise often take a free-looking capture, otherwise random
    for (const m of moves) {
      const n = E.make(pos, m);
      if (!E.legal(n).length && E.inCheck(n)) return toAction(m);
    }
    const caps = moves.filter((m) => m.captured);
    if (caps.length && Math.random() < 0.6) return toAction(caps[randInt(caps.length)]);
    return toAction(moves[randInt(moves.length)]);
  }
  if (level === 'normal') return toAction(bestMove(pos, 2, false, 25).move);
  return toAction(bestMove(pos, 3, true, 4).move);
}

module.exports = { decide, evaluate };
