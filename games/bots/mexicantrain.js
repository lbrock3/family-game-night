// Mexican Train bots.
//   easy    plays any tile that fits, anywhere
//   normal  gets rid of its heaviest tiles first, plays a double when it can cover it,
//           and closes its own train when it's open (now and then it just plays anything)
//   hard    also plans the longest chain it can build on its own train and saves those tiles,
//           puts its other tiles on the Mexican Train and open trains, and plays doubles it can
//           cover so it gets a free extra turn
const { randInt } = require('../rng');

const MEX = 'mexican';
const parseTile = (id) => id.split('-').map(Number);
const pips = (t) => t[0] + t[1];
const isDouble = (t) => t[0] === t[1];
const pick = (list) => list[randInt(list.length)];

// Longest run of tiles from `end` using the hand (depth-first, capped so it stays quick).
function longestChain(hand, end) {
  let best = [];
  let budget = 4000;
  const used = new Array(hand.length).fill(false);
  const path = [];
  const walk = (e) => {
    if (--budget < 0) return;
    if (path.length > best.length) best = [...path];
    for (let i = 0; i < hand.length; i++) {
      if (used[i]) continue;
      const t = hand[i];
      if (t[0] !== e && t[1] !== e) continue;
      used[i] = true; path.push(i);
      walk(t[0] === e ? t[1] : t[0]);
      used[i] = false; path.pop();
    }
  };
  walk(end);
  return best.map((i) => hand[i]);
}

// Can I cover this double with another tile in my hand?
function canCover(hand, tile) {
  const v = tile[0];
  let n = 0;
  for (const t of hand) if (t[0] === v || t[1] === v) n += 1;
  return n >= 2; // the double itself counts once
}

function decide(view, level, me) {
  if (view.phase !== 'playing' || !view.myTurn) return null;
  if (!view.moves.length) return view.canDraw ? { type: 'draw' } : { type: 'pass' };
  const hand = view.myTiles;
  const moves = view.moves.map((m) => ({ ...m, t: parseTile(m.tile) }));
  const play = (m) => ({ type: 'play', tile: m.tile, train: m.train });
  if (moves.length === 1 || level === 'easy') return play(pick(moves));
  if (level === 'normal' && Math.random() < 0.25) return play(pick(moves));

  const myTrain = view.trains.find((t) => t.key === me);
  const score = (m) => {
    let s = pips(m.t);
    if (isDouble(m.t)) s += canCover(hand, m.t) ? 30 : -15;
    if (m.train === me && myTrain && myTrain.open) s += 12; // close my train
    return s;
  };

  if (level === 'normal') return play(moves.sort((a, b) => score(b) - score(a))[0]);

  // Hard: keep the tiles that build my own train; spend the rest elsewhere.
  const chain = myTrain ? longestChain(hand, myTrain.end) : [];
  const reserved = new Set(chain.map((t) => `${Math.min(...t)}-${Math.max(...t)}`));
  const hardScore = (m) => {
    let s = score(m);
    const inChain = reserved.has(m.tile);
    if (m.train === me) s += inChain && chain.length && m.tile === `${Math.min(...chain[0])}-${Math.max(...chain[0])}` ? 8 : -20;
    else if (inChain) s -= 25; // don't give away a tile my own train needs
    if (m.train !== me && m.train !== MEX) s += 3; // use other players' open trains while they last
    // Don't open a lane that only helps the next player: avoid ends nobody can use? (keep simple)
    return s;
  };
  // Nearly out: only the train I can finish on matters.
  if (hand.length <= 2) {
    const finishers = moves.filter((m) => hand.length === 1 || isDouble(m.t));
    if (finishers.length) return play(finishers[0]);
  }
  return play(moves.sort((a, b) => hardScore(b) - hardScore(a))[0]);
}

module.exports = { decide, longestChain };
