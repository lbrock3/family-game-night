// Mancala bots.
//   easy    picks any pit, though it does notice an extra turn half the time
//   normal  looks one move ahead: takes extra turns and the biggest captures it can see
//   hard    thinks several moves ahead for both players (minimax with alpha-beta pruning),
//           counting extra turns, captures and what the opponent can do back
const { sow, legal, STORE } = require('../mancala');
const { randInt } = require('../rng');

const pick = (list) => list[randInt(list.length)];

// Score a board for `side`: store difference, plus a little for seeds still on its own side.
function evaluate(board, side) {
  const mine = board[STORE[side]] - board[STORE[1 - side]];
  let onSide = 0;
  for (let p = side === 0 ? 0 : 7, k = 0; k < 6; k++) onSide += board[p + k];
  let theirs = 0;
  for (let p = side === 0 ? 7 : 0, k = 0; k < 6; k++) theirs += board[p + k];
  return mine * 4 + (onSide - theirs) * 0.25;
}

function search(board, toMove, me, depth, alpha, beta) {
  const moves = legal(board, toMove);
  if (depth === 0 || !moves.length) return evaluate(board, me);
  const maximizing = toMove === me;
  let best = maximizing ? -Infinity : Infinity;
  for (const p of moves) {
    const r = sow(board, toMove, p);
    let v;
    if (r.over) v = (r.board[STORE[me]] - r.board[STORE[1 - me]]) * 1000;
    else v = search(r.board, r.extra ? toMove : 1 - toMove, me, r.extra ? depth : depth - 1, alpha, beta);
    if (maximizing) { best = Math.max(best, v); alpha = Math.max(alpha, v); } else { best = Math.min(best, v); beta = Math.min(beta, v); }
    if (beta <= alpha) break;
  }
  return best;
}

function decide(view, level) {
  if (!view.myTurn || view.finished) return null;
  const side = view.mySide;
  const moves = view.legal;
  if (!moves.length) return null;
  const play = (pit) => ({ type: 'sow', pit });

  if (level === 'easy') {
    if (Math.random() < 0.5) {
      const extra = moves.find((p) => sow(view.board, side, p).extra);
      if (extra !== undefined) return play(extra);
    }
    return play(pick(moves));
  }

  if (level === 'normal') {
    if (Math.random() < 0.15) return play(pick(moves));
    let best = null;
    let bestScore = -Infinity;
    for (const p of moves) {
      const r = sow(view.board, side, p);
      let s = r.board[STORE[side]] - view.board[STORE[side]];
      if (r.extra) s += 3;
      if (r.capture) s += r.capture.seeds;
      s += Math.random() * 0.5;
      if (s > bestScore) { bestScore = s; best = p; }
    }
    return play(best);
  }

  // Hard: minimax
  let best = moves[0];
  let bestV = -Infinity;
  for (const p of moves) {
    const r = sow(view.board, side, p);
    const v = r.over
      ? (r.board[STORE[side]] - r.board[STORE[1 - side]]) * 1000
      : search(r.board, r.extra ? side : 1 - side, side, r.extra ? 7 : 6, -Infinity, Infinity);
    if (v > bestV) { bestV = v; best = p; }
  }
  return play(best);
}

module.exports = { decide };
