// President bots.
//   easy    plays any legal set (sometimes passes when it could play), gives back random cards
//   normal  plays its lowest legal set, tries not to break up pairs and triples, gives back its
//           lowest cards (now and then it just plays any legal set)
//   hard    also counts which cards are gone, saves Aces and Kings for when they win the pile,
//           leads sets nobody can beat when it is close to going out, plays out whole hands
//           when it can, and gives back lone low cards while keeping its sets together
const { randInt } = require('../rng');

const parse = (id) => ({ r: parseInt(id, 10), s: id.slice(-1) });
const idOf = (c) => `${c.r}${c.s}`;
const pick = (list) => list[randInt(list.length)];

// { rank: [cards] }, ranks in ascending order
function groups(hand) {
  const g = new Map();
  for (const c of [...hand].sort((a, b) => a.r - b.r)) {
    if (!g.has(c.r)) g.set(c.r, []);
    g.get(c.r).push(c);
  }
  return g;
}

// Every legal play: { rank, cards, breaks } — breaks = how many cards of that rank stay behind.
function legalPlays(hand, pile) {
  const out = [];
  for (const [rank, cards] of groups(hand)) {
    if (pile) {
      if (rank > pile.rank && cards.length >= pile.count) out.push({ rank, cards: cards.slice(0, pile.count), breaks: cards.length - pile.count });
    } else {
      for (let k = 1; k <= cards.length; k++) out.push({ rank, cards: cards.slice(0, k), breaks: cards.length - k });
    }
  }
  return out;
}

// How many cards of each rank are still out there in other players' hands.
function outstanding(view, hand) {
  const left = {};
  for (let r = 2; r <= 14; r++) left[r] = 4;
  for (const p of view.played || []) for (const id of p.cards) left[parse(id).r] -= 1;
  for (const c of hand) left[c.r] -= 1;
  return left;
}

// Can anyone else beat `count` cards of `rank`?
function unbeatable(view, hand, rank, count) {
  const left = outstanding(view, hand);
  for (let r = rank + 1; r <= 14; r++) if (left[r] >= count) return false;
  return true;
}

function chooseGive(view, level) {
  const hand = view.myCards;
  const n = view.mySwap.count;
  if (level === 'easy') {
    const pool = [...hand];
    const out = [];
    while (out.length < n) out.push(pool.splice(randInt(pool.length), 1)[0]);
    return out;
  }
  const sorted = [...hand].sort((a, b) => a.r - b.r);
  if (level === 'normal') return sorted.slice(0, n);
  // Hard: give away lone low cards first, keep pairs/triples together.
  const g = groups(hand);
  const singles = sorted.filter((c) => g.get(c.r).length === 1);
  const rest = sorted.filter((c) => g.get(c.r).length > 1);
  return [...singles, ...rest].slice(0, n);
}

function choosePlay(view, level) {
  const hand = view.myCards;
  const pile = view.pile;
  const plays = legalPlays(hand, pile);
  if (!plays.length) return null;

  // Anyone can see a play that empties the hand.
  const finisher = plays.find((p) => p.cards.length === hand.length);
  if (finisher && level !== 'easy') return finisher;

  if (level === 'easy') {
    if (pile && Math.random() < 0.2) return null;
    return pick(plays);
  }
  if (level === 'normal' && Math.random() < 0.25) return pick(plays);

  if (!pile) {
    // Leading: whole sets only (don't split a pair to lead a single).
    const whole = plays.filter((p) => p.breaks === 0);
    if (level === 'hard') {
      const gs = [...groups(hand).entries()];
      // Close to going out: lead the sets nobody can beat first, then the rest.
      if (gs.length <= 3) {
        const safe = whole.filter((p) => unbeatable(view, hand, p.rank, p.cards.length));
        if (safe.length && safe.length < gs.length) return safe[0];
      }
      // Lead low sets, but prefer bigger sets of low cards (harder to follow).
      const low = whole.filter((p) => p.rank <= 10);
      if (low.length) return low.sort((a, b) => a.rank - b.rank || b.cards.length - a.cards.length)[0];
    }
    return whole.sort((a, b) => a.rank - b.rank)[0];
  }

  // Following: the lowest play that doesn't break a set; otherwise the lowest play at all.
  const clean = plays.filter((p) => p.breaks === 0).sort((a, b) => a.rank - b.rank);
  const any = [...plays].sort((a, b) => a.breaks - b.breaks || a.rank - b.rank);
  if (level === 'normal') return clean[0] || any[0];

  // Hard
  const big = hand.length > 6;
  const cand = clean[0] || null;
  if (cand) {
    // Hold Aces/Kings while the hand is still big unless they'd take the pile for good.
    if (big && cand.rank >= 13 && !unbeatable(view, hand, cand.rank, cand.cards.length)) return null;
    return cand;
  }
  // Only set-breaking plays left: worth it only when it wins the pile or I'm nearly out.
  const breaking = any[0];
  if (unbeatable(view, hand, breaking.rank, breaking.cards.length) || hand.length <= 4) return breaking;
  return null;
}

function decide(view, level) {
  if (view.finished) return null;
  if (view.phase === 'swapping' && view.mySwap) {
    return { type: 'give', cards: chooseGive(view, level).map(idOf) };
  }
  if (view.phase !== 'playing' || !view.myTurn) return null;
  const play = choosePlay(view, level);
  if (!play) return view.canPass ? { type: 'pass' } : { type: 'play', cards: [idOf(view.myCards[0])] };
  return { type: 'play', cards: play.cards.map(idOf) };
}

module.exports = { decide, legalPlays };
