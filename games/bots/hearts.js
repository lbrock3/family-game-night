// Hearts bots. Each gets only what a player at the table would see (its own view).
//   easy    passes and plays more or less at random (but always legally)
//   normal  passes its most dangerous cards, ducks under the winning card, dumps the Q♠ and
//           high hearts when it can't follow suit
//   hard    also counts cards, passes to make a void, keeps a well-guarded Q♠, flushes the Q♠
//           out by leading low spades, and stops someone who is trying to shoot the moon
const { parse, idOf, pick, lowest, highest, bySuit, isBoss } = require('./cards');

const QS = (c) => c.s === 'S' && c.r === 12;
const points = (c) => (c.s === 'H' ? 1 : QS(c) ? 13 : 0);

function choosePass(view, level) {
  const hand = view.myCards;
  if (level === 'easy') {
    const copy = [...hand];
    const out = [];
    while (out.length < 3) out.push(copy.splice(Math.floor(Math.random() * copy.length), 1)[0]);
    return out.map(idOf);
  }
  const suits = bySuit(hand);
  const lowSpades = suits.S.filter((c) => c.r < 12).length;
  const danger = (c) => {
    let d = c.r; // high cards are risky
    if (QS(c)) d = level === 'hard' && lowSpades >= 4 ? 5 : 100; // a well-guarded queen is safe to keep
    else if (c.s === 'S' && c.r > 12) d = level === 'hard' && lowSpades >= 4 ? 8 : 90;
    else if (c.s === 'H') d = c.r >= 10 ? 40 + c.r : c.r;
    else if (c.r >= 12) d = 25 + c.r;
    // Hard: empty a short club/diamond suit so you can throw points on it later.
    if (level === 'hard' && (c.s === 'C' || c.s === 'D') && suits[c.s].length <= 2) d += 30;
    return d;
  };
  return [...hand].sort((a, b) => danger(b) - danger(a)).slice(0, 3).map(idOf);
}

function currentWinner(trick) {
  const lead = trick[0].card.s;
  let best = trick[0];
  for (const t of trick.slice(1)) if (t.card.s === lead && t.card.r > best.card.r) best = t;
  return best;
}

// Is someone other than me collecting every point so far this hand (a moon attempt)?
function moonThreat(view, me) {
  const pts = view.handPoints || {};
  const takers = Object.entries(pts).filter(([, v]) => v > 0);
  if (takers.length !== 1) return false;
  const [who, v] = takers[0];
  return who !== me && v >= 8;
}

function choosePlay(view, level, me) {
  const legal = view.playable.map(parse);
  if (legal.length === 1) return idOf(legal[0]);
  if (level === 'easy') return idOf(pick(legal));
  const hand = view.myCards;
  const trick = view.trick;
  const hard = level === 'hard';
  const qsOut = !(view.played || []).some((p) => p.c === '12S') && !hand.some(QS);

  // Leading
  if (trick.length === 0) {
    const nonHearts = legal.filter((c) => c.s !== 'H');
    let pool = nonHearts.length ? nonHearts : legal;
    if (hard && qsOut) {
      // Lead a low spade to force the queen out, as long as I can't be the one to win it.
      const spades = pool.filter((c) => c.s === 'S');
      if (spades.length && spades.every((c) => c.r < 12)) return idOf(highest(spades));
    }
    // Avoid leading high spades while the queen is still out there.
    const safe = pool.filter((c) => !(c.s === 'S' && c.r > 12 && qsOut));
    if (safe.length) pool = safe;
    if (hard) {
      // Lead from the suit where my lowest card is least likely to win.
      const suits = bySuit(pool);
      const options = Object.values(suits).filter((l) => l.length).map((l) => lowest(l));
      return idOf(options.reduce((a, b) => (b.r < a.r ? b : a)));
    }
    return idOf(lowest(pool));
  }

  const lead = trick[0].card.s;
  const win = currentWinner(trick).card;
  const last = trick.length === 3;
  const trickPoints = trick.reduce((a, t) => a + points(t.card), 0);
  const following = legal[0].s === lead;

  if (following) {
    // Hard: stop a moon shot by taking a cheap trick with points in it.
    if (hard && trickPoints > 0 && trickPoints < 13 && moonThreat(view, me)) {
      const winners = legal.filter((c) => c.r > win.r && !QS(c));
      if (winners.length) return idOf(lowest(winners));
    }
    const under = legal.filter((c) => c.r < win.r);
    if (under.length) {
      // Duck as high as possible (the Q♠ goes under an A♠ or K♠ here).
      return idOf(highest(under));
    }
    // I have to win it.
    if (last && trickPoints === 0) {
      const safe = legal.filter((c) => !QS(c));
      if (safe.length) return idOf(highest(safe)); // free trick: shed my highest card
    }
    const safe = legal.filter((c) => !QS(c));
    if (hard && view.firstTrick) return idOf(highest(safe.length ? safe : legal)); // no points can fall on trick 1
    return idOf(lowest(safe.length ? safe : legal));
  }

  // Can't follow suit: throw away the most dangerous card...
  const shooter = hard && moonThreat(view, me) ? Object.entries(view.handPoints).find(([, v]) => v > 0)[0] : null;
  if (shooter && currentWinner(trick).pid === shooter) {
    // ...unless that would feed someone shooting the moon: give them nothing with points.
    const nonPoint = legal.filter((c) => points(c) === 0);
    if (nonPoint.length) return idOf(highest(nonPoint));
  }
  const qs = legal.find(QS);
  if (qs) return idOf(qs);
  if (qsOut) {
    const bigSpades = legal.filter((c) => c.s === 'S' && c.r > 12);
    if (bigSpades.length) return idOf(highest(bigSpades));
  }
  const hearts = legal.filter((c) => c.s === 'H');
  if (hearts.length) return idOf(highest(hearts));
  if (hard) {
    // Keep cards that are "boss" (sure winners) for later only if they're low risk; otherwise dump highest.
    const notBoss = legal.filter((c) => !isBoss(view, c, hand));
    if (notBoss.length) return idOf(highest(notBoss));
  }
  return idOf(highest(legal));
}

// What should this bot do now? Returns an action, or null if it's not the bot's move.
function decide(view, level, me) {
  if (view.finished) return null;
  if (view.phase === 'passing' && view.myCards && !view.myPass && !view.passed[me]) {
    return { type: 'pass', cards: choosePass(view, level) };
  }
  if (view.phase === 'playing' && view.myTurn && view.playable.length) {
    return { type: 'play', card: choosePlay(view, level, me) };
  }
  return null;
}

module.exports = { decide };
