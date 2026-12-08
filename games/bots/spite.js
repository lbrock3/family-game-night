// Spite and Malice bots.
//   easy    plays whatever fits, uses Kings freely, discards at random
//   normal  looks for a run of plays that reaches its pay-off card, saves Kings for that,
//           avoids setting up the next player's pay-off card, and builds its discard piles
//           in order (high to low) — but like a casual player it sometimes misses a run or
//           discards carelessly
//   hard    never misses, searches deeper, watches every opponent's pay-off card, steers the
//           building piles toward its own pay-off number, and plays out its whole hand when
//           it safely can to draw five new cards
const { randInt } = require('../rng');

const isWild = (c) => c.r === 13;
const value = (c) => (c.r === 14 ? 1 : c.r);
const pick = (list) => list[randInt(list.length)];

function needs(view) {
  return view.center.map((p) => (p ? p.next : 1));
}

// Every legal single play right now.
function legalPlays(view, me) {
  const out = [];
  const ns = needs(view);
  const srcs = [];
  for (const c of view.myHand) srcs.push({ from: { type: 'hand', id: c.id }, card: c });
  const pay = view.payoffTop[me];
  if (pay) srcs.push({ from: { type: 'payoff' }, card: pay });
  view.discards[me].forEach((pile, i) => { if (pile.length) srcs.push({ from: { type: 'discard', pile: i }, card: pile[pile.length - 1] }); });
  const seenEmpty = new Set();
  for (const s of srcs) {
    for (let t = 0; t < ns.length; t++) {
      if (ns[t] === 1 && !view.center[t]) {
        if (seenEmpty.has(`${s.from.type}${s.from.id || s.from.pile || ''}`)) continue; // one empty slot is as good as another
      }
      if (isWild(s.card) || value(s.card) === ns[t]) {
        out.push({ ...s, to: t, as: ns[t] });
        if (ns[t] === 1 && !view.center[t]) seenEmpty.add(`${s.from.type}${s.from.id || s.from.pile || ''}`);
      }
    }
  }
  return out;
}

// Search for a run of plays that ends with the pay-off card. Returns the first move, or null.
function pathToPayoff(view, me, maxDepth, budget) {
  const pay = view.payoffTop[me];
  if (!pay) return null;
  const hand = [...view.myHand];
  const piles = view.discards[me].map((p) => [...p]);
  const ns = needs(view);
  let nodes = 0;
  let best = null; // { first, kings }
  const dfs = (depth, first, kings) => {
    if (++nodes > budget) return;
    // Can the pay-off card go now?
    for (let t = 0; t < ns.length; t++) {
      if (isWild(pay) || value(pay) === ns[t]) {
        const mv = first || { from: { type: 'payoff' }, to: t };
        if (!best || kings < best.kings) best = { first: mv, kings };
        return;
      }
    }
    if (depth >= maxDepth) return;
    const tryPlay = (card, from, undo) => {
      for (let t = 0; t < ns.length; t++) {
        if (!(isWild(card) || value(card) === ns[t])) continue;
        const old = ns[t];
        ns[t] = old + 1 > 12 ? 1 : old + 1;
        undo.take();
        dfs(depth + 1, first || { from, to: t }, kings + (isWild(card) ? 1 : 0));
        undo.put();
        ns[t] = old;
        if (best && best.kings === 0) return;
      }
    };
    for (let i = 0; i < hand.length; i++) {
      const c = hand[i];
      if (!c) continue;
      tryPlay(c, { type: 'hand', id: c.id }, { take: () => { hand[i] = null; }, put: () => { hand[i] = c; } });
      if (best && best.kings === 0) return;
    }
    for (let p = 0; p < piles.length; p++) {
      const pile = piles[p];
      if (!pile.length) continue;
      const c = pile[pile.length - 1];
      tryPlay(c, { type: 'discard', pile: p }, { take: () => { pile.pop(); }, put: () => { pile.push(c); } });
      if (best && best.kings === 0) return;
    }
  };
  dfs(0, null, 0);
  return best ? best.first : null;
}

function chooseDiscard(view, me, level) {
  const hand = view.myHand;
  if (level === 'easy') return { type: 'discard', id: pick(hand).id, pile: randInt(4) };
  const piles = view.discards[me];
  let bestMove = null;
  let bestScore = -Infinity;
  for (const c of hand) {
    for (let p = 0; p < 4; p++) {
      const pile = piles[p];
      const top = pile[pile.length - 1];
      let s = value(c); // get rid of high cards (they come up last)
      if (isWild(c)) s -= 100; // never throw away a King if anything else will do
      if (!top) s += 5 - (piles.filter((x) => !x.length).length > 1 ? 0 : 6); // keep one pile empty if we can
      else if (isWild(top)) s -= 20;
      else if (value(top) === value(c)) s += 12; // same number stacks neatly
      else if (value(top) === value(c) + 1) s += 15; // high to low: the pile plays out in order
      else if (value(top) > value(c)) s += 2;
      else s -= 8 + (value(c) - value(top)); // burying a lower card
      if (level === 'hard') s -= pile.length * 0.5;
      if (s > bestScore) { bestScore = s; bestMove = { type: 'discard', id: c.id, pile: p }; }
    }
  }
  return bestMove;
}

function decide(view, level, me) {
  if (!view.myTurn || view.finished) return null;
  if (!view.myHand.length && !legalPlays(view, me).length) return { type: 'pass' };
  const plays = legalPlays(view, me);
  const play = (m) => ({ type: 'play', from: m.from, to: m.to, _fast: true });

  // The pay-off card itself.
  const payNow = plays.find((m) => m.from.type === 'payoff');
  if (payNow && level !== 'easy') return play(payNow);

  if (level === 'easy') {
    if (plays.length && Math.random() < 0.7) return play(payNow || pick(plays));
    return view.myHand.length ? chooseDiscard(view, me, level) : { type: 'pass' };
  }

  // Normal plays like a casual player: now and then it misses a run or discards carelessly.
  const casual = level === 'normal' && Math.random() < 0.3;
  const path = casual ? null : pathToPayoff(view, me, level === 'hard' ? 8 : 5, level === 'hard' ? 6000 : 1500);
  if (path) return play(path);

  // Cards opponents are waiting for.
  const others = view.order.filter((id) => id !== me);
  const watch = level === 'hard' ? others : [view.order[(view.order.indexOf(me) + 1) % view.order.length]];
  const oppNeeds = new Set();
  for (const id of watch) { const t = view.payoffTop[id]; if (t && !isWild(t)) oppNeeds.add(value(t)); }
  const helps = (m) => {
    const after = m.as + 1 > 12 ? 1 : m.as + 1;
    return oppNeeds.has(after);
  };
  const safe = plays.filter((m) => !isWild(m.card) && !helps(m) && m.from.type !== 'payoff');
  // Free up discard piles first, then hand cards.
  const fromDiscard = safe.filter((m) => m.from.type === 'discard');
  if (fromDiscard.length) return play(fromDiscard.sort((a, b) => a.as - b.as)[0]);
  const fromHand = safe.filter((m) => m.from.type === 'hand');
  if (level === 'hard' && safe.length) {
    // Steer a pile toward my pay-off number; play out the hand to draw fresh cards.
    const pay = view.payoffTop[me];
    const target = pay && !isWild(pay) ? value(pay) : null;
    const score = (m) => {
      let sc = m.from.type === 'discard' ? 6 : 3;
      if (target) {
        const before = target - m.as; // how far this pile is from my number
        if (before > 0) sc += 10 - Math.min(before, 9); // closer is better
        else sc -= 4; // passes my number
      }
      if (m.from.type === 'hand' && view.myHand.length <= 2) sc += 2;
      return sc;
    };
    const ranked = [...safe].sort((x, y) => score(y) - score(x));
    if (score(ranked[0]) > 2 || view.myHand.length > 1) return play(ranked[0]);
  }
  if (fromHand.length) {
    // Normal: play hand cards that build, but keep a couple to discard with.
    if (view.myHand.length > 1) return play(fromHand[0]);
  }
  if (!view.myHand.length) return plays.length ? play(plays[0]) : { type: 'pass' };
  if (casual) {
    const nonKing = view.myHand.filter((c) => !isWild(c));
    return { type: 'discard', id: (nonKing.length ? pick(nonKing) : view.myHand[0]).id, pile: randInt(4) };
  }
  return chooseDiscard(view, me, level);
}

module.exports = { decide, legalPlays, pathToPayoff };
