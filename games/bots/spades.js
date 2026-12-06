// Spades bots. Each gets only what a player at the table would see (its own view).
//   easy    bids roughly from its high cards and plays more or less at random (always legally)
//   normal  bids from honors and spade length; wins tricks cheaply while the team needs them,
//           lets its partner's winning card stand, then avoids bags once the bid is made;
//           bids nil with a very weak hand
//   hard    also counts cards (leads sure winners), looks at the bids already made, covers a
//           partner who bid nil, and tries to set the other team once its own bid is safe
const { parse, idOf, pick, lowest, highest, bySuit, isBoss } = require('./cards');

function estimate(hand, level) {
  const suits = bySuit(hand);
  let t = 0;
  for (const s of ['H', 'C', 'D']) {
    const l = suits[s];
    const has = (r) => l.some((c) => c.r === r);
    if (has(14)) t += 1;
    if (has(13)) t += l.length >= 2 ? 0.8 : 0.3;
    if (has(12) && level !== 'easy') t += l.length >= 3 ? 0.4 : 0;
    if (level === 'hard' && suits.S.length >= 3) {
      if (l.length === 0) t += 0.9; // void: can trump
      else if (l.length === 1) t += 0.5;
    }
  }
  const sp = suits.S;
  const hasS = (r) => sp.some((c) => c.r === r);
  if (hasS(14)) t += 1;
  if (hasS(13)) t += sp.length >= 2 ? 1 : 0.5;
  if (hasS(12)) t += sp.length >= 3 ? 0.8 : 0.3;
  if (level !== 'easy') t += Math.max(0, sp.length - 3) * 0.9; // long spades win late tricks
  return t;
}

function chooseBid(view, level, me) {
  const hand = view.myCards;
  const est = estimate(hand, level);
  const nilOk = view.opts.nil !== 'none';
  const partner = view.partner;
  const partnerBid = view.bids[partner];
  const highCards = hand.filter((c) => c.r >= 13 || (c.s === 'S' && c.r >= 11)).length;
  const spadeCount = hand.filter((c) => c.s === 'S').length;
  if (nilOk && level !== 'easy' && partnerBid !== 0 && highCards === 0 && est < 0.9 && spadeCount <= 3) {
    return { type: 'bid', bid: 0 };
  }
  let bid = Math.round(est);
  if (level === 'easy') bid = Math.max(1, Math.round(est + (Math.random() - 0.5) * 2));
  if (level === 'hard') {
    if (partnerBid === 0) bid += 1; // partner went nil: I'll have to carry the team
    const known = Object.values(view.bids).filter((b) => b !== null).reduce((a, b) => a + b, 0);
    if (known + bid > 13) bid -= 1; // the table can't make more than 13
  }
  return { type: 'bid', bid: Math.max(1, Math.min(13, bid)) };
}

const beats = (a, b, lead) => (a.s === b.s ? a.r > b.r : a.s === 'S' ? true : b.s === 'S' ? false : a.s === lead);
function winning(trick) {
  const lead = trick[0].card.s;
  let best = trick[0];
  for (const t of trick.slice(1)) if (beats(t.card, best.card, lead)) best = t;
  return best;
}

function choosePlay(view, level, me) {
  const legal = view.playable.map(parse);
  if (legal.length === 1) return idOf(legal[0]);
  if (level === 'easy') return idOf(pick(legal));
  const hard = level === 'hard';
  const hand = view.myCards;
  const trick = view.trick;
  const partner = view.partner;
  const myBid = view.bids[me];
  const pBid = view.bids[partner];
  const opp = view.order.filter((id) => id !== me && id !== partner);
  const teamBid = (myBid || 0) + (pBid || 0);
  const teamTricks = (myBid ? view.tricks[me] : 0) + (pBid ? view.tricks[partner] : 0);
  const oppBid = opp.reduce((a, id) => a + (view.bids[id] || 0), 0);
  const oppTricks = opp.reduce((a, id) => a + (view.bids[id] ? view.tricks[id] : 0), 0);
  const tricksLeft = hand.length;
  const lead = trick.length ? trick[0].card.s : null;
  const cur = trick.length ? winning(trick) : null;
  const canWin = (c) => !cur || beats(c, cur.card, lead);

  // I bid nil: never win a trick if I can help it.
  if (myBid === 0) {
    if (!trick.length) return idOf(lowest(legal));
    const losers = legal.filter((c) => !canWin(c));
    if (losers.length) return idOf(losers.reduce((a, b) => (b.r > a.r || (b.s !== 'S' && a.s === 'S') ? b : a)));
    return idOf(lowest(legal));
  }

  // Partner bid nil (hard): take tricks partner would otherwise win.
  if (hard && pBid === 0 && view.tricks[partner] === 0) {
    if (cur && cur.pid === partner) {
      const over = legal.filter(canWin);
      if (over.length) return idOf(lowest(over));
    }
    if (!trick.length) return idOf(highest(legal));
  }

  const needTricks = teamTricks < teamBid;
  // Hard: once we're safe, try to stop the other team making their bid.
  const setThem = hard && !needTricks && oppTricks < oppBid && oppBid - oppTricks <= tricksLeft && oppBid - oppTricks >= 1;
  const wantTricks = needTricks || setThem;

  if (!trick.length) {
    if (wantTricks) {
      const bosses = hard ? legal.filter((c) => isBoss(view, c, hand)) : legal.filter((c) => c.r === 14 && c.s !== 'S');
      if (bosses.length) return idOf(bosses.find((c) => c.s !== 'S') || bosses[0]);
      const side = legal.filter((c) => c.s !== 'S');
      return idOf(lowest(side.length ? side : legal));
    }
    // Avoid bags: lead something low that probably won't win.
    const side = legal.filter((c) => c.s !== 'S');
    return idOf(lowest(side.length ? side : legal));
  }

  const partnerWinning = cur.pid === partner;
  const last = trick.length === 3;
  const partnerSafe = partnerWinning && (last || cur.card.s === 'S' || cur.card.r >= 13 || (hard && isBoss(view, cur.card, hand)));
  const winners = legal.filter(canWin);
  const losers = legal.filter((c) => !canWin(c));
  const throwaway = (cards) => {
    // Dump low side cards; keep spades for later.
    const side = cards.filter((c) => c.s !== 'S');
    return idOf(lowest(side.length ? side : cards));
  };

  if (wantTricks && !partnerSafe && winners.length) {
    // Win as cheaply as possible (lowest winning card; trump low).
    const following = winners.filter((c) => c.s === lead);
    return idOf(lowest(following.length ? following : winners));
  }
  if (!wantTricks && losers.length) {
    // Avoid taking bags: play the highest card that still loses.
    return idOf(losers.reduce((a, b) => (b.s !== 'S' && a.s === 'S' ? b : b.s === a.s && b.r > a.r ? b : a)));
  }
  return throwaway(losers.length ? losers : legal);
}

function decide(view, level, me) {
  if (view.finished) return null;
  if (view.phase === 'bidding' && view.myTurn) {
    if (!view.revealed) return { type: 'reveal' }; // bots never bid blind nil
    if (!view.myCards) return null;
    return chooseBid(view, level, me);
  }
  if (view.phase === 'playing' && view.myTurn && view.playable.length) {
    return { type: 'play', card: choosePlay(view, level, me) };
  }
  return null;
}

module.exports = { decide };
