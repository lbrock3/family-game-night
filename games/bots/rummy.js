// Rummy bots ("sets" on screen = melds in the code).
//   easy    draws from the deck, lays down sets it happens to have, discards at random
//           (but never the card it just picked up), and rarely calls Rummy
//   normal  takes the discard when it completes a set, lays down every set, adds to sets on
//           the table, and throws away its highest leftover card
//   hard    also keeps cards that are close to making a set (pairs, near-runs), avoids throwing
//           cards that would fit a set on the table, and always calls Rummy
const M = require('../melds');
const { pick } = require('./cards');

const id = M.cardId;

// How many points would be left over (not in sets) with these cards?
const deadwood = (cards) => M.bestArrangement(cards).deadwoodValue;

// How useful is keeping this card for future sets? (pairs and near-runs)
function potential(card, hand) {
  let p = 0;
  for (const c of hand) {
    if (c === card) continue;
    if (c.r === card.r) p += 2;
    if (c.s === card.s && Math.abs(c.r - card.r) <= 2) p += Math.abs(c.r - card.r) === 1 ? 1.5 : 0.8;
  }
  return p;
}

function chooseDiscard(view, level) {
  const hand = view.myCards;
  const allowed = hand.filter((c) => id(c) !== view.pickedUp || hand.length === 1);
  if (level === 'easy') return id(pick(allowed));
  const arr = M.bestArrangement(hand);
  const dead = new Set(arr.deadwood.map(id));
  let pool = allowed.filter((c) => dead.has(id(c)));
  if (!pool.length) pool = allowed;
  if (level === 'hard') {
    const fitsTable = (c) => view.melds.some((m) => M.isMeld([...m.cards, c]));
    const safe = pool.filter((c) => !fitsTable(c));
    if (safe.length) pool = safe;
    const worth = (c) => M.cardValue(c) - potential(c, hand) * 3;
    return id(pool.reduce((a, b) => (worth(b) > worth(a) ? b : a)));
  }
  return id(pool.reduce((a, b) => (M.cardValue(b) > M.cardValue(a) ? b : a)));
}

function decide(view, level, me) {
  if (view.finished || !view.myCards) return null;
  // Call Rummy on someone else's discard (an interruption: any time it's allowed).
  if (view.canCallRummy) {
    const chance = { easy: 0.15, normal: 0.6, hard: 1 }[level];
    if (Math.random() < chance) return { type: 'callRummy', _priority: true };
  }
  if (!view.myTurn) return null;
  const hand = view.myCards;

  if (view.phase === 'draw') {
    const top = view.discardTop;
    if (top && level !== 'easy') {
      const gain = deadwood(hand) - deadwood([...hand, top]);
      // Take it if it joins a set (lowers my leftover points by more than its own value).
      if (gain >= M.cardValue(top)) return { type: 'draw', from: 'discard' };
    }
    return { type: 'draw', from: 'stock' };
  }

  if (view.phase === 'play') {
    // 1) lay down sets
    const arr = M.bestArrangement(hand);
    if (arr.melds.length && !(level === 'easy' && Math.random() < 0.4)) {
      return { type: 'meld', cards: arr.melds[0].map(id), _fast: true };
    }
    // 2) add single cards to sets on the table
    if (level !== 'easy' || Math.random() < 0.5) {
      for (const c of hand) {
        if (hand.length > 1 && id(c) === view.pickedUp && hand.length === 2) continue;
        const meld = view.melds.find((m) => M.isMeld([...m.cards, c]));
        if (meld) return { type: 'layoff', cards: [id(c)], meld: meld.id, _fast: true };
      }
    }
    // 3) discard
    return { type: 'discard', card: chooseDiscard(view, level) };
  }
  return null;
}

module.exports = { decide };
