// Risk bots.
//   easy    spreads out, attacks now and then when it has more armies, doesn't plan much
//   normal  builds up on its borders, attacks when it clearly outnumbers a neighbor,
//           moves spare armies to the front
//   hard    also goes after whole continents (and capitals or its mission), finishes off weak
//           players for their cards, and guards the borders of continents it holds
const { randInt } = require('../rng');
const { isSet } = require('../risk');

function setOf(cards) {
  for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) for (let k = j + 1; k < cards.length; k++) {
    const cs = [cards[i], cards[j], cards[k]];
    if (isSet(cs)) return cs.map((c) => c.id);
  }
  return null;
}

function decide(view, level, me) {
  if (view.finished || !view.myTurn) return null;
  const { map, owner, armies } = view;
  const T = owner.length;
  const N = map.neighbors;
  const mine = (t) => owner[t] === me;
  const myTs = [...Array(T).keys()].filter(mine);
  const enemyNbrs = (t) => N[t].filter((n) => !mine(n));
  const isBorder = (t) => enemyNbrs(t).length > 0;
  const threat = (t) => enemyNbrs(t).reduce((s, n) => s + armies[n], 0);
  const contOf = (t) => map.territories[t].c;
  const share = map.continents.map((c) => c.members.filter(mine).length / c.members.length);
  // The continent this bot is going for: most of it owned, not finished, smaller is better
  const goal = map.continents.map((c, i) => ({ i, score: share[i] < 1 ? share[i] * 10 + c.bonus / c.members.length * 3 - c.members.length * 0.15 : -99 })).sort((a, b) => b.score - a.score)[0];
  const targets = new Set();
  if (level === 'hard' && view.capitals) for (const [p, t] of Object.entries(view.capitals)) if (p !== me) targets.add(t);
  const fast = { _fast: true };

  if (view.phase === 'pick') {
    const free = [...Array(T).keys()].filter((t) => owner[t] === null);
    if (level === 'easy') return { type: 'pick', t: free[randInt(free.length)] };
    const score = (t) => {
      const c = map.continents[contOf(t)];
      const mineIn = c.members.filter(mine).length;
      const theirs = c.members.filter((x) => owner[x] !== null && !mine(x)).length;
      return mineIn * 3 - theirs * 2 + (c.bonus / c.members.length) * 4 - c.members.length * 0.2 + N[t].filter(mine).length + Math.random();
    };
    return { type: 'pick', t: free.sort((a, b) => score(b) - score(a))[0] };
  }

  if (view.phase === 'setupPlace' || view.phase === 'reinforce') {
    if (view.phase === 'reinforce') {
      const set = setOf(view.myCards);
      if (set && (view.mustTrade || level !== 'easy' || view.myCards.length >= 4)) return { type: 'trade', cards: set, ...fast };
    }
    const pool = view.myPool;
    if (!pool) return null;
    const borders = myTs.filter(isBorder);
    const cand = borders.length ? borders : myTs;
    let best;
    if (level === 'easy') best = cand[randInt(cand.length)];
    else {
      const score = (t) => {
        const weakest = Math.min(...enemyNbrs(t).map((n) => armies[n]), 99);
        let s = -weakest * 0.5 + armies[t] * 0.15 - threat(t) * 0.05;
        if (contOf(t) === goal.i || enemyNbrs(t).some((n) => contOf(n) === goal.i)) s += 4;
        if (level === 'hard') {
          if (share[contOf(t)] === 1) s += threat(t) * 0.12; // guard a continent we hold
          if (enemyNbrs(t).some((n) => targets.has(n))) s += 3;
        }
        return s + Math.random() * 0.5;
      };
      best = cand.sort((a, b) => score(b) - score(a))[0];
    }
    const n = view.phase === 'setupPlace' ? Math.max(1, Math.ceil(pool / 3)) : level === 'easy' ? Math.max(1, Math.ceil(pool / 2)) : pool;
    return { type: 'place', t: best, n, ...fast };
  }

  if (view.phase === 'attack') {
    const opts = [];
    for (const f of myTs) {
      if (armies[f] < 2) continue;
      for (const t of enemyNbrs(f)) {
        const edge = armies[f] - 1 - armies[t];
        let s = edge;
        if (level !== 'easy') {
          if (contOf(t) === goal.i) s += 2;
          if (owner[t] !== 'neutral' && view.stats[owner[t]] && view.stats[owner[t]].territories <= 2) s += 3; // finish them for their cards
          if (level === 'hard' && targets.has(t)) s += 4;
          if (view.stats[owner[t]] && view.stats[owner[t]].continents.includes(contOf(t))) s += 2; // break their continent
        }
        opts.push({ f, t, edge, s });
      }
    }
    const need = level === 'easy' ? 1 : 2;
    // Hard also takes a closer fight when it finishes a player, a capital or a continent
    const good = opts.filter((o) => o.edge >= need || (level === 'hard' && o.s - o.edge >= 4 && o.edge >= 1)).sort((a, b) => b.s - a.s);
    if (!good.length || (level === 'easy' && Math.random() < 0.3)) return { type: 'endAttack', ...fast };
    // Hard: once it has its card for the turn, it only keeps going for attacks that matter
    if (level === 'hard' && view.conqueredThisTurn && good[0].s - good[0].edge < 2 && good[0].edge < 4) return { type: 'endAttack', ...fast };
    const o = level === 'easy' ? good[randInt(good.length)] : good[0];
    const keep = level === 'easy' ? 1 : Math.max(1, Math.floor(armies[o.f] * (level === 'hard' ? 0.4 : 0.25)));
    return { type: 'attack', from: o.f, to: o.t, blitz: true, keep };
  }

  if (view.phase === 'occupy') {
    const { from, to, min, max } = view.occupy;
    const fromBorder = isBorder(from);
    const toBorder = enemyNbrs(to).length > 0;
    let n = max;
    if (fromBorder && !toBorder) n = min;
    else if (fromBorder && toBorder) n = Math.max(min, Math.round(max * 0.7));
    return { type: 'move', n, ...fast };
  }

  if (view.phase === 'fortify') {
    if (level === 'easy' && Math.random() < 0.5) return { type: 'endTurn', ...fast };
    const interior = myTs.filter((t) => !isBorder(t) && armies[t] > 1).sort((a, b) => armies[b] - armies[a]);
    for (const from of interior) {
      // nearest border territory reachable through our own territories, most threatened first
      const seen = new Set([from]);
      const q = [from];
      const found = [];
      while (q.length) {
        const r = q.shift();
        for (const n of N[r]) if (!seen.has(n) && mine(n)) { seen.add(n); q.push(n); if (isBorder(n)) found.push(n); }
      }
      if (found.length) {
        const to = found.sort((a, b) => threat(b) - armies[b] - (threat(a) - armies[a]))[0];
        return { type: 'fortify', from, to, n: armies[from] - 1, ...fast };
      }
    }
    return { type: 'endTurn', ...fast };
  }
  return null;
}

module.exports = { decide };
