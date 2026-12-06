// Oh Hell bots. The goal is to take exactly the number of tricks you bid.
//   easy    bids roughly from its aces and trumps, then plays almost at random
//   normal  bids from high cards and trumps; while it still needs tricks it wins as cheaply as it
//           can, and once it has enough it plays the highest card that still loses
//   hard    also adjusts its bid to hand size and short suits, uses position in the trick (wins
//           with the cheapest card when last, ducks earlier), and dumps dangerous high cards
//           and trumps whenever it can do so safely
const { idOf, pick, lowest, highest, bySuit } = require('./cards');

const beats = (a, b, lead, trump) => (a.s === b.s ? a.r > b.r : a.s === trump ? true : b.s === trump ? false : a.s === lead);
function winning(trick, trump) {
  const lead = trick[0].card.s;
  let best = trick[0];
  for (const t of trick.slice(1)) if (beats(t.card, best.card, lead, trump)) best = t;
  return best;
}

function estimate(hand, trump, handSize, players, level) {
  const suits = bySuit(hand);
  let t = 0;
  for (const c of hand) {
    if (c.s === trump) {
      if (c.r >= 12) t += 1;
      else if (c.r >= 9 && level !== 'easy') t += 0.5;
    } else if (c.r === 14) t += level === 'easy' ? 1 : 0.85;
    else if (c.r === 13 && level !== 'easy' && suits[c.s].length >= 2 && handSize >= 5) t += 0.5;
  }
  if (level !== 'easy') t += Math.max(0, suits[trump].length - 3) * 0.7;
  if (level === 'hard') {
    for (const s of Object.keys(suits)) if (s !== trump && suits[s].length === 0 && suits[trump].length >= 2) t += 0.6;
    // Small hands with many players: high cards are worth more, low trumps less.
    if (handSize <= 3) t *= players >= 5 ? 0.85 : 1;
  }
  return t;
}

function chooseBid(view, level) {
  const trump = view.trump.s;
  let bid = Math.round(estimate(view.hand, trump, view.handSize, view.order.length, level));
  if (level === 'easy') bid = Math.max(0, bid + pick([-1, 0, 0, 1]));
  bid = Math.max(0, Math.min(view.handSize, bid));
  if (bid === view.forbiddenBid) {
    // The dealer can't make the bids add up: go one up or down, whichever is closer to my hand.
    const est = estimate(view.hand, trump, view.handSize, view.order.length, level);
    const up = bid + 1 <= view.handSize ? bid + 1 : null;
    const down = bid - 1 >= 0 ? bid - 1 : null;
    bid = up === null ? down : down === null ? up : Math.abs(est - up) < Math.abs(est - down) ? up : down;
  }
  return { type: 'bid', bid };
}

function choosePlay(view, level, me) {
  const legal = view.playable.map((id) => view.hand.find((c) => idOf(c) === id));
  if (legal.length === 1) return idOf(legal[0]);
  if (level === 'easy') return idOf(pick(legal));
  const trump = view.trump.s;
  const need = view.bids[me] - view.tricks[me];
  const trick = view.trick;
  const hard = level === 'hard';
  const last = trick.length === view.order.length - 1;

  if (!trick.length) {
    if (need > 0) {
      const aces = legal.filter((c) => c.r === 14 && c.s !== trump);
      if (aces.length) return idOf(aces[0]);
      const trumps = legal.filter((c) => c.s === trump);
      if (hard && trumps.length && trumps.some((c) => c.r >= 13)) return idOf(highest(trumps));
      return idOf(highest(legal.filter((c) => c.s !== trump).length ? legal.filter((c) => c.s !== trump) : legal));
    }
    // Don't want tricks: lead my lowest non-trump.
    const side = legal.filter((c) => c.s !== trump);
    return idOf(lowest(side.length ? side : legal));
  }

  const lead = trick[0].card.s;
  const cur = winning(trick, trump).card;
  const winners = legal.filter((c) => beats(c, cur, lead, trump));
  const losers = legal.filter((c) => !beats(c, cur, lead, trump));
  const rank = (c) => c.r + (c.s === trump ? 20 : 0);

  if (need > 0 && winners.length) {
    if (hard && !last) {
      // Not last: a cheap winner may be overtaken; use a strong one.
      const strong = winners.filter((c) => c.r >= 12 || c.s === trump);
      if (strong.length) return idOf(strong.reduce((a, b) => (rank(b) < rank(a) ? b : a)));
    }
    return idOf(winners.reduce((a, b) => (rank(b) < rank(a) ? b : a)));
  }
  if (need <= 0 && losers.length) {
    // Throw the highest card that still loses (gets rid of danger cards safely).
    return idOf(losers.reduce((a, b) => (rank(b) > rank(a) ? b : a)));
  }
  if (need <= 0) {
    // I'll win this one no matter what; if last, use my biggest card to clear it out.
    return idOf(hard && last ? winners.reduce((a, b) => (rank(b) > rank(a) ? b : a)) : winners.reduce((a, b) => (rank(b) < rank(a) ? b : a)));
  }
  // Need tricks but can't win this one: lose my least useful card.
  return idOf(losers.reduce((a, b) => (rank(b) < rank(a) ? b : a)));
}

function decide(view, level, me) {
  if (view.finished || !view.myTurn || !view.hand) return null;
  if (view.phase === 'bidding') return chooseBid(view, level);
  if (view.phase === 'playing' && view.playable.length) return { type: 'play', card: choosePlay(view, level, me) };
  return null;
}

module.exports = { decide };
