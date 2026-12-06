// Card helpers shared by the card-game bots. Cards look like { s: 'H', r: 12 }; ids like '12H'.
const { randInt } = require('../rng');

const parse = (id) => ({ r: parseInt(id, 10), s: id.slice(-1) });
const idOf = (c) => `${c.r}${c.s}`;
const pick = (list) => list[randInt(list.length)];
const lowest = (cards) => cards.reduce((a, b) => (b.r < a.r ? b : a));
const highest = (cards) => cards.reduce((a, b) => (b.r > a.r ? b : a));
const bySuit = (cards) => {
  const out = { S: [], H: [], C: [], D: [] };
  for (const c of cards) out[c.s].push(c);
  return out;
};

// Cards of a suit that are no longer out there (played this hand or in my hand).
function goneRanks(view, suit, hand) {
  const gone = new Set();
  for (const p of view.played || []) { const c = parse(p.c); if (c.s === suit) gone.add(c.r); }
  for (const c of view.trick || []) if (c.card.s === suit) gone.add(c.card.r);
  for (const c of hand) if (c.s === suit) gone.add(c.r);
  return gone;
}

// Is this card the highest one of its suit still unplayed?
function isBoss(view, card, hand) {
  const gone = goneRanks(view, card.s, hand);
  for (let r = card.r + 1; r <= 14; r++) if (!gone.has(r)) return false;
  return true;
}

// Players who have shown they have no cards left in a suit (they didn't follow it).
function knownVoids(view) {
  const voids = {};
  for (const p of view.played || []) {
    const c = parse(p.c);
    if (c.s !== p.lead) (voids[p.pid] = voids[p.pid] || new Set()).add(p.lead);
  }
  return voids;
}

module.exports = { parse, idOf, pick, lowest, highest, bySuit, goneRanks, isBoss, knownVoids };
