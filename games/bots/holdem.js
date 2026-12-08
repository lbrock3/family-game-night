// Texas Hold 'Em bots. Each one estimates how often its hand wins by dealing out the rest of the
// cards at random a few hundred times (a "Monte Carlo" simulation), then bets from that.
//   easy    a "calling station": calls with almost anything, rarely raises, never bluffs
//   normal  plays solid hands, folds weak ones, calls when the pot odds are right, bets its
//           good hands
//   hard    also sizes its bets to the pot, raises strong hands for value, pushes all-in when
//           its stack gets short, bluffs now and then when everyone checks to it, and is
//           careful about calling big bets with so-so hands
const { evaluate } = require('../pokerhands');
const { randInt } = require('../rng');

const SUITS = ['S', 'H', 'D', 'C'];

function equity(hole, board, opponents, sims) {
  const used = new Set([...hole, ...board].map((c) => `${c.r}${c.s}`));
  const rest = [];
  for (const s of SUITS) for (let r = 2; r <= 14; r++) if (!used.has(`${r}${s}`)) rest.push({ s, r });
  let score = 0;
  const need = 5 - board.length;
  for (let i = 0; i < sims; i++) {
    // partial shuffle: just enough cards
    const take = need + opponents * 2;
    for (let k = 0; k < take; k++) {
      const j = k + randInt(rest.length - k);
      [rest[k], rest[j]] = [rest[j], rest[k]];
    }
    const full = [...board, ...rest.slice(0, need)];
    const mine = evaluate([...hole, ...full]).score;
    let best = 0;
    let ties = 0;
    let lost = false;
    for (let o = 0; o < opponents; o++) {
      const theirs = evaluate([rest[need + o * 2], rest[need + o * 2 + 1], ...full]).score;
      if (theirs > mine) { lost = true; break; }
      if (theirs === mine) ties += 1;
      if (theirs > best) best = theirs;
    }
    if (!lost) score += 1 / (ties + 1);
  }
  return score / sims;
}

const clampTo = (a, to) => Math.max(a.minTo, Math.min(a.maxTo, Math.round(to)));

function decide(view, level, me) {
  if (!view.myTurn || !view.actions || !view.myCards) return null;
  const a = view.actions;
  const opponents = view.dealt.filter((id) => id !== me && !view.folded[id]).length;
  const sims = level === 'hard' ? 500 : level === 'normal' ? 300 : 150;
  const eq = equity(view.myCards, view.board, Math.max(1, opponents), sims);
  const pot = view.pot;
  const bb = view.blinds.bb;
  const myStack = view.stacks[me];
  const toCall = a.toCall;
  const potOdds = toCall / (pot + toCall);
  const fair = 1 / (opponents + 1); // an average hand's share
  const check = () => ({ type: 'check' });
  const call = () => ({ type: 'call' });
  const fold = () => (a.canCheck ? check() : { type: 'fold' });
  const raiseTo = (to) => (a.canRaise ? { type: 'raise', to: clampTo(a, to) } : a.canCheck ? check() : call());
  const currentBet = a.maxTo - myStack + toCall; // what the biggest bet on this street is

  if (level === 'easy') {
    if (a.canRaise && eq > 0.75 && Math.random() < 0.4) return raiseTo(a.minTo);
    if (a.canCheck) return check();
    if (eq > 0.2 || toCall <= bb * 3 || Math.random() < 0.3) return call();
    return fold();
  }

  if (level === 'normal') {
    const strong = Math.max(0.5, fair * 1.7);
    if (a.canRaise && eq > strong && Math.random() < 0.75) return raiseTo(a.isBet ? pot * 0.6 : currentBet * 2.5);
    if (a.canCheck) return check();
    if (eq > potOdds + 0.05) return call();
    return fold();
  }

  // Hard
  const strong = Math.max(0.55, fair * 1.8);
  const decent = Math.max(0.35, fair * 1.2);
  const short = myStack <= bb * 10;
  if (short && eq > Math.max(0.45, fair * 1.3) && a.canRaise) return raiseTo(a.maxTo);
  if (a.canRaise && eq > strong) {
    const size = a.isBet ? pot * (eq > 0.8 ? 0.9 : 0.65) : currentBet * 2 + pot * 0.5;
    return raiseTo(size);
  }
  if (a.canCheck) {
    if (a.canRaise && eq > decent && Math.random() < 0.5) return raiseTo(pot * 0.5);
    // Everyone checked to me late in the hand: a small bluff now and then.
    if (a.canRaise && view.board.length >= 4 && opponents <= 2 && Math.random() < 0.15) return raiseTo(pot * 0.5);
    return check();
  }
  const bigBet = toCall > pot * 0.6 || toCall > myStack * 0.4;
  const margin = bigBet ? 0.1 : 0.03;
  if (eq > potOdds + margin) return call();
  return fold();
}

module.exports = { decide, equity };
