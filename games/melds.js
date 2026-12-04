// Shared card and meld logic for Rummy and Gin Rummy.
// Cards are { s: 'S'|'H'|'C'|'D', r: 2..14 } with 14 = Ace.
// Aces can be low (A-2-3) or high (Q-K-A) in a run, but a run can't wrap (K-A-2).

const SUITS = ['S', 'H', 'C', 'D'];
const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

const cardId = (c) => `${c.r}${c.s}`;

// Points for a card left in hand / deadwood: Ace 1, faces 10, others face value.
const cardValue = (c) => (c.r === 14 ? 1 : c.r > 10 ? 10 : c.r);

function newDeck() {
  const d = [];
  SUITS.forEach((s) => RANKS.forEach((r) => d.push({ s, r })));
  return d;
}

function isSet(cards) {
  return cards.length >= 3 && cards.length <= 4 && cards.every((c) => c.r === cards[0].r);
}

function consecutive(ranks) {
  const sorted = [...ranks].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) if (sorted[i] !== sorted[i - 1] + 1) return false;
  return true;
}

function isRun(cards) {
  if (cards.length < 3 || !cards.every((c) => c.s === cards[0].s)) return false;
  const high = cards.map((c) => c.r); // ace = 14
  const low = cards.map((c) => (c.r === 14 ? 1 : c.r)); // ace = 1
  return consecutive(high) || consecutive(low);
}

const isMeld = (cards) => isSet(cards) || isRun(cards);

// Put a meld's cards in a nice display order.
function orderMeld(cards) {
  if (isSet(cards)) {
    const o = { S: 0, H: 1, C: 2, D: 3 };
    return [...cards].sort((a, b) => o[a.s] - o[b.s]);
  }
  const lowAce = cards.some((c) => c.r === 2) && cards.some((c) => c.r === 14) && !cards.some((c) => c.r === 13);
  const key = (c) => (c.r === 14 && lowAce ? 1 : c.r);
  return [...cards].sort((a, b) => key(a) - key(b));
}

// Every meld that can be made from these cards (as arrays of indexes).
function possibleMelds(cards) {
  const out = [];
  // sets
  const byRank = {};
  cards.forEach((c, i) => { (byRank[c.r] = byRank[c.r] || []).push(i); });
  for (const idxs of Object.values(byRank)) {
    if (idxs.length >= 3) {
      if (idxs.length === 3) out.push(idxs);
      if (idxs.length === 4) {
        out.push(idxs);
        for (let skip = 0; skip < 4; skip++) out.push(idxs.filter((_, k) => k !== skip));
      }
    }
  }
  // runs
  for (const s of SUITS) {
    const pos = {}; // position (1..14) -> card index
    cards.forEach((c, i) => {
      if (c.s !== s) return;
      if (c.r === 14) { pos[1] = i; pos[14] = i; } else pos[c.r] = i;
    });
    for (let start = 1; start <= 12; start++) {
      const run = [];
      for (let v = start; v <= 14 && pos[v] !== undefined; v++) {
        run.push(pos[v]);
        if (run.length >= 3 && new Set(run).size === run.length) out.push([...run]);
      }
    }
  }
  return out;
}

// Best way to arrange a hand into melds: the arrangement with the least deadwood points.
function bestArrangement(cards) {
  const n = cards.length;
  const melds = possibleMelds(cards).map((idxs) => ({ idxs, mask: idxs.reduce((m, i) => m | (1 << i), 0) }));
  const memo = new Map();
  function solve(used) {
    if (memo.has(used)) return memo.get(used);
    let first = -1;
    for (let i = 0; i < n; i++) if (!(used & (1 << i))) { first = i; break; }
    if (first < 0) return { dead: 0, picks: [] };
    // option 1: first card is deadwood
    const rest = solve(used | (1 << first));
    let best = { dead: rest.dead + cardValue(cards[first]), picks: rest.picks };
    // option 2: first card is in a meld
    for (const m of melds) {
      if (!(m.mask & (1 << first)) || (m.mask & used)) continue;
      const r = solve(used | m.mask);
      if (r.dead < best.dead) best = { dead: r.dead, picks: [m.idxs, ...r.picks] };
    }
    memo.set(used, best);
    return best;
  }
  const res = solve(0);
  const inMeld = new Set(res.picks.flat());
  return {
    melds: res.picks.map((idxs) => orderMeld(idxs.map((i) => cards[i]))),
    deadwood: cards.filter((_, i) => !inMeld.has(i)),
    deadwoodValue: res.dead,
  };
}

// Lay off as many of `cards` as possible onto `melds` (arrays of cards). Returns what was laid off.
function layOff(melds, cards) {
  const left = [...cards];
  const laid = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < left.length; i++) {
      for (const m of melds) {
        if (isMeld([...m, left[i]])) {
          m.push(left[i]);
          laid.push(left[i]);
          left.splice(i, 1);
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
  }
  melds.forEach((m, k) => { melds[k] = orderMeld(m); });
  return { laid, left };
}

function sortHand(hand) {
  const o = { S: 0, H: 1, C: 2, D: 3 };
  return hand.sort((a, b) => o[a.s] - o[b.s] || a.r - b.r);
}

module.exports = { cardId, cardValue, newDeck, isSet, isRun, isMeld, orderMeld, bestArrangement, layOff, sortHand };
