// Yahtzee bots.
//   easy    keeps whatever it rolls most of and often stops early; scores one of its better boxes
//   normal  chases pairs/kinds and straights; picks the box that is best compared with what
//           that box usually scores (so it doesn't waste Chance or Yahtzee early)
//   hard    tries every way of keeping dice and simulates the rerolls to choose the best one;
//           also plays for the upper-section bonus
const { scoreFor } = require('../yahtzee');
const UPPER = ['ones', 'twos', 'threes', 'fours', 'fives', 'sixes'];
const ALL = [...UPPER, 'threeKind', 'fourKind', 'fullHouse', 'smStraight', 'lgStraight', 'yahtzee', 'chance'];
// What each box scores on average when you aim for it — the cost of using it up now.
const EV = { ones: 2.1, twos: 5.3, threes: 8.6, fours: 12.2, fives: 15.7, sixes: 19.2, threeKind: 15, fourKind: 7, fullHouse: 15, smStraight: 18, lgStraight: 16, yahtzee: 8, chance: 22 };

const counts = (dice) => { const c = [0, 0, 0, 0, 0, 0, 0]; dice.forEach((d) => { c[d]++; }); return c; };

// How good is putting `score` in `cat` right now?
function boxValue(cat, score, sheet, level) {
  let v = score - EV[cat];
  const u = UPPER.indexOf(cat);
  if (u >= 0 && level === 'hard') {
    // nudge toward the 63-point upper bonus (35 points)
    const face = u + 1;
    v += (score - 3 * face) * 0.6;
    const upperSoFar = UPPER.reduce((a, k) => a + (sheet[k] || 0), 0);
    if (upperSoFar < 63 && upperSoFar + score >= 63) v += 20;
  }
  if (cat === 'yahtzee' && score === 50) v += 40;
  if (cat === 'chance' && level !== 'easy') v -= Object.keys(sheet).length < 9 ? 4 : 0; // save Chance for later
  return v;
}

function bestBox(moves, sheet, level) {
  let best = null;
  for (const [cat, score] of Object.entries(moves)) {
    const v = boxValue(cat, score, sheet, level);
    if (!best || v > best.v) best = { cat, v, score };
  }
  return best;
}

// The value of finishing with these dice (best box, judged as above).
function diceValue(dice, sheet, level) {
  let best = -Infinity;
  const joker = dice.every((d) => d === dice[0]) && sheet.yahtzee !== undefined;
  for (const cat of ALL) {
    if (sheet[cat] !== undefined) continue;
    const v = boxValue(cat, scoreFor(cat, dice, joker), sheet, level);
    if (v > best) best = v;
  }
  return best;
}

// Normal's rule of thumb for which dice to keep.
function simpleKeep(dice, sheet) {
  const c = counts(dice);
  const has = (v) => c[v] > 0;
  const openStraight = sheet.lgStraight === undefined || sheet.smStraight === undefined;
  // Straights: keep a 4-in-a-row, or 3-in-a-row early in the game.
  if (openStraight) {
    for (const run of [[2, 3, 4, 5], [1, 2, 3, 4], [3, 4, 5, 6]]) {
      if (run.every(has)) return keepValues(dice, run);
    }
  }
  // Otherwise keep the most common face (prefer high faces and ones whose box is open).
  let bestFace = 6; let bestScore = -1;
  for (let f = 1; f <= 6; f++) {
    const s = c[f] * 10 + f + (sheet[UPPER[f - 1]] === undefined ? 3 : 0);
    if (s > bestScore) { bestScore = s; bestFace = f; }
  }
  if (c[bestFace] === 1 && openStraight) {
    for (const run of [[2, 3, 4], [3, 4, 5], [4, 5, 6], [1, 2, 3]]) if (run.every(has)) return keepValues(dice, run);
  }
  return dice.map((d) => d === bestFace);
}

function keepValues(dice, values) {
  const need = [...values];
  return dice.map((d) => { const i = need.indexOf(d); if (i >= 0) { need.splice(i, 1); return true; } return false; });
}

const roll = () => 1 + Math.floor(Math.random() * 6);

// Hard: try every keep (32), simulate the rest of the turn, pick the best average.
function bestKeep(dice, rollsLeft, sheet) {
  const seen = new Set();
  let best = null;
  const SAMPLES = rollsLeft >= 2 ? 50 : 120;
  for (let mask = 0; mask < 32; mask++) {
    const keep = dice.map((_, i) => !!(mask & (1 << i)));
    const sig = dice.filter((_, i) => keep[i]).sort().join('');
    if (seen.has(sig)) continue;
    seen.add(sig);
    let total = 0;
    for (let s = 0; s < SAMPLES; s++) {
      let d = dice.map((v, i) => (keep[i] ? v : roll()));
      for (let r = rollsLeft - 1; r > 0; r--) {
        const k = simpleKeep(d, sheet);
        if (k.every(Boolean)) break;
        d = d.map((v, i) => (k[i] ? v : roll()));
      }
      total += diceValue(d, sheet, 'hard');
    }
    const avg = total / SAMPLES;
    if (!best || avg > best.avg) best = { keep, avg };
  }
  // Keeping everything (stop rolling) is one of the masks (mask 31).
  return best.keep;
}

function decide(view, level, me) {
  if (view.finished || !view.myTurn) return null;
  const sheet = view.scores[me] || {};
  if (view.rollsLeft === 3) return { type: 'roll' };
  const moves = view.moves || {};
  const scoreNow = () => {
    if (level === 'easy') {
      const top = Object.entries(moves).sort((a, b) => b[1] - a[1]).slice(0, 3);
      return { type: 'score', cat: top[Math.floor(Math.random() * top.length)][0] };
    }
    return { type: 'score', cat: bestBox(moves, sheet, level).cat };
  };
  if (view.rollsLeft === 0) return scoreNow();

  let keep;
  if (level === 'easy') {
    if (Math.random() < 0.35) return scoreNow();
    const c = counts(view.dice);
    const face = c.indexOf(Math.max(...c));
    keep = view.dice.map((d) => d === face);
  } else if (level === 'normal') {
    const b = bestBox(moves, sheet, level);
    if (b && (moves.yahtzee === 50 || moves.lgStraight === 40 || (moves.fullHouse === 25 && sheet.fullHouse === undefined))) return scoreNow();
    keep = simpleKeep(view.dice, sheet);
  } else {
    keep = bestKeep(view.dice, view.rollsLeft, sheet);
  }
  if (keep.every(Boolean)) return scoreNow();
  // Toggle one die at a time until the held dice match, then roll.
  const i = keep.findIndex((k, j) => k !== !!view.held[j]);
  if (i >= 0) return { type: 'hold', index: i, _fast: true };
  return { type: 'roll' };
}

module.exports = { decide };
