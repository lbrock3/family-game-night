// Farkle bots.
//   easy    keeps every scoring die; like a beginner, some turns it banks almost anything and
//           other turns it gets greedy and keeps rolling
//   normal  keeps every scoring die and banks at fairly safe amounts for the dice it has left
//   hard    sometimes keeps fewer dice (a single 1 instead of 1 + 5) to roll more dice, pushes
//           its luck when it has many dice left, and in the last round keeps rolling until it
//           passes the leader
const { scoreDice } = require('../farkle');

// Every set of dice from this roll that scores: [{ keep: [indexes], points, n }]
function choices(dice) {
  const out = [];
  for (let mask = 1; mask < (1 << dice.length); mask++) {
    const keep = [];
    for (let i = 0; i < dice.length; i++) if (mask & (1 << i)) keep.push(i);
    const points = scoreDice(keep.map((i) => dice[i]));
    if (points !== null) out.push({ keep, points, n: keep.length });
  }
  return out;
}

// Rough value of rolling n dice again (what a careful player expects to add).
const FUTURE = { 1: 25, 2: 50, 3: 90, 4: 160, 5: 260, 6: 400 };
// Bank once the turn is worth at least this much, by how many dice would be rolled next.
const BANK = {
  timid: { 1: 150, 2: 150, 3: 150, 4: 200, 5: 250, 6: 99999 },
  greedy: { 1: 1250, 2: 1250, 3: 1250, 4: 1250, 5: 1250, 6: 99999 },
  normal: { 1: 300, 2: 300, 3: 300, 4: 500, 5: 1000, 6: 99999 },
  hard: { 1: 300, 2: 300, 3: 400, 4: 1000, 5: 2000, 6: 99999 },
};

function decide(view, level, me) {
  if (!view.myTurn) return null;
  if (view.phase === 'start') return { type: 'roll' };
  if (view.phase !== 'choose') return null;
  const opts = choices(view.dice);
  if (!opts.length) return null;
  const myScore = view.scores[me];
  const leader = Math.max(...view.order.filter((id) => id !== me).map((id) => view.scores[id]));
  const lastTurn = view.finalFrom !== null && view.finalFrom !== me;

  let pick;
  if (level === 'hard') {
    // Points now, plus what the dice I'd still roll are worth.
    pick = opts.reduce((best, o) => {
      const left = view.dice.length - o.n === 0 ? 6 : view.dice.length - o.n;
      const v = o.points + FUTURE[left];
      const bv = best ? best.points + FUTURE[view.dice.length - best.n === 0 ? 6 : view.dice.length - best.n] : -1;
      return v > bv ? o : best;
    }, null);
    // If banking now, take everything that scores.
    const all = opts.reduce((a, b) => (b.points > a.points || (b.points === a.points && b.n > a.n) ? b : a));
    const leftAll = view.dice.length - all.n === 0 ? 6 : view.dice.length - all.n;
    const totalAll = view.turnPoints + all.points;
    if (shouldBank(view, 'hard', totalAll, leftAll, myScore, leader, lastTurn)) return { type: 'bank', keep: all.keep };
  } else {
    pick = opts.reduce((a, b) => (b.points > a.points || (b.points === a.points && b.n > a.n) ? b : a));
  }
  const left = view.dice.length - pick.n === 0 ? 6 : view.dice.length - pick.n;
  const total = view.turnPoints + pick.points;
  if (level !== 'hard' && shouldBank(view, level, total, left, myScore, leader, lastTurn)) return { type: 'bank', keep: pick.keep };
  return { type: 'roll', keep: pick.keep };
}

function shouldBank(view, level, total, left, myScore, leader, lastTurn) {
  if (myScore === 0 && total < view.opts.opening) return false; // not on the board yet
  if (lastTurn) {
    // Last chance: only bank if it wins (Easy doesn't think about it).
    if (level !== 'easy') return myScore + total > leader;
  }
  if (myScore + total >= view.opts.target && level !== 'easy') return true;
  const table = level === 'easy' ? (view.rollId % 7 < 3 ? BANK.greedy : BANK.timid) : BANK[level];
  return total >= table[left];
}

module.exports = { decide, choices };
