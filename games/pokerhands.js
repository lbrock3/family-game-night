// Poker hand ranking: the best 5-card hand out of 5–7 cards. Cards look like { s: 'H', r: 14 }.
// evaluate(cards) → { score, cat, name, best } — a higher score is a better hand; equal scores tie.
const CAT_NAMES = ['High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush'];
const RANK_WORD = { 2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: '10', 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace' };
const PLURAL = { 2: '2s', 3: '3s', 4: '4s', 5: '5s', 6: '6s', 7: '7s', 8: '8s', 9: '9s', 10: '10s', 11: 'Jacks', 12: 'Queens', 13: 'Kings', 14: 'Aces' };

// Highest straight in a set of ranks (a bitmask of 1 << rank, with aces also at 1): top rank or 0.
function topStraight(mask) {
  if (mask & (1 << 14)) mask |= 1 << 1;
  for (let top = 14; top >= 5; top--) {
    let ok = true;
    for (let r = top; r > top - 5; r--) if (!(mask & (1 << r))) { ok = false; break; }
    if (ok) return top;
  }
  return 0;
}

function encode(cat, ranks) {
  let s = cat;
  for (let i = 0; i < 5; i++) s = s * 15 + (ranks[i] || 0);
  return s;
}

function evaluate(cards) {
  const byRank = {};
  const bySuit = { S: [], H: [], D: [], C: [] };
  let mask = 0;
  for (const c of cards) {
    (byRank[c.r] = byRank[c.r] || []).push(c);
    bySuit[c.s].push(c);
    mask |= 1 << c.r;
  }
  const ranksDesc = Object.keys(byRank).map(Number).sort((a, b) => b - a);
  const pickRank = (r, n) => byRank[r].slice(0, n);
  const straightCards = (top, pool) => {
    const out = [];
    for (let r = top; r > top - 5; r--) {
      const rr = r === 1 ? 14 : r;
      out.push(pool.find((c) => c.r === rr));
    }
    return out;
  };

  // Straight flush
  for (const s of Object.keys(bySuit)) {
    const suited = bySuit[s];
    if (suited.length < 5) continue;
    let m = 0;
    for (const c of suited) m |= 1 << c.r;
    const top = topStraight(m);
    if (top) {
      return { score: encode(8, [top]), cat: 8, name: top === 14 ? 'Royal flush' : `Straight flush, ${RANK_WORD[top]} high`, best: straightCards(top, suited) };
    }
  }
  const quads = ranksDesc.filter((r) => byRank[r].length === 4);
  const trips = ranksDesc.filter((r) => byRank[r].length === 3);
  const pairs = ranksDesc.filter((r) => byRank[r].length === 2);
  const kickers = (exclude, n) => {
    const out = [];
    for (const r of ranksDesc) {
      if (exclude.includes(r)) continue;
      for (const c of byRank[r]) { if (out.length < n) out.push(c); }
      if (out.length >= n) break;
    }
    // one kicker per rank is enough for the score; cards are for showing
    return out;
  };
  if (quads.length) {
    const q = quads[0];
    const k = kickers([q], 1);
    return { score: encode(7, [q, k[0] ? k[0].r : 0]), cat: 7, name: `Four ${PLURAL[q]}`, best: [...byRank[q], ...k] };
  }
  if (trips.length && (trips.length > 1 || pairs.length)) {
    const t = trips[0];
    const p = Math.max(trips[1] || 0, pairs[0] || 0);
    return { score: encode(6, [t, p]), cat: 6, name: `Full house, ${PLURAL[t]} over ${PLURAL[p]}`, best: [...pickRank(t, 3), ...pickRank(p, 2)] };
  }
  for (const s of Object.keys(bySuit)) {
    if (bySuit[s].length >= 5) {
      const top5 = [...bySuit[s]].sort((a, b) => b.r - a.r).slice(0, 5);
      return { score: encode(5, top5.map((c) => c.r)), cat: 5, name: `Flush, ${RANK_WORD[top5[0].r]} high`, best: top5 };
    }
  }
  const st = topStraight(mask);
  if (st) return { score: encode(4, [st]), cat: 4, name: `Straight, ${RANK_WORD[st]} high`, best: straightCards(st, cards) };
  if (trips.length) {
    const t = trips[0];
    const k = [];
    for (const r of ranksDesc) if (r !== t && k.length < 2) k.push(byRank[r][0]);
    return { score: encode(3, [t, ...k.map((c) => c.r)]), cat: 3, name: `Three ${PLURAL[t]}`, best: [...byRank[t], ...k] };
  }
  if (pairs.length >= 2) {
    const [a, b] = pairs;
    const k = ranksDesc.find((r) => r !== a && r !== b);
    return { score: encode(2, [a, b, k || 0]), cat: 2, name: `Two pair, ${PLURAL[a]} and ${PLURAL[b]}`, best: [...byRank[a], ...byRank[b], ...(k ? [byRank[k][0]] : [])] };
  }
  if (pairs.length) {
    const p = pairs[0];
    const k = [];
    for (const r of ranksDesc) if (r !== p && k.length < 3) k.push(byRank[r][0]);
    return { score: encode(1, [p, ...k.map((c) => c.r)]), cat: 1, name: `Pair of ${PLURAL[p]}`, best: [...byRank[p], ...k] };
  }
  const top = ranksDesc.slice(0, 5).map((r) => byRank[r][0]);
  return { score: encode(0, top.map((c) => c.r)), cat: 0, name: `High card, ${RANK_WORD[top[0].r]}`, best: top };
}

module.exports = { evaluate, CAT_NAMES };
