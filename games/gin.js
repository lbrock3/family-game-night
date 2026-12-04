// Gin Rummy — server-authoritative rules.
// - 2 players, 10 cards each. One card starts the discard pile.
// - On your turn: draw from the deck or take the top discard, then discard one card.
//   (You can't throw back the card you just picked up from the discard pile.)
// - Melds stay in your hand: sets of 3–4 of a rank, runs of 3+ in a suit (aces low or high, no wrapping).
// - Deadwood = cards not in a meld (Ace 1, faces 10, others face value). The app always
//   arranges your hand the best possible way for you.
// - Knock: when your discard leaves 10 or fewer points of deadwood, you can discard and knock.
//   Your opponent then lays off any of their deadwood onto your melds (not after Gin).
//     - Gin (0 deadwood): 25 bonus + opponent's deadwood.
//     - Knock with less deadwood than your opponent: you score the difference.
//     - Undercut (opponent has equal or less): opponent scores the difference + 25.
// - If only 2 cards remain in the deck and nobody has knocked, the hand is a draw.
// - Host option `length`: 'tally' (keep dealing, count hand wins) or 100 / 250 / 500.

const { shuffle, randInt } = require('./rng');
const M = require('./melds');

const GIN_BONUS = 25;
const UNDERCUT_BONUS = 25;

const meta = {
  id: 'gin',
  name: 'Gin Rummy',
  minPlayers: 2,
  maxPlayers: 2,
  defaultOptions: { length: 100 },
};

function normLength(v) {
  if (v === 'tally') return 'tally';
  const n = Number(v);
  return [100, 250, 500].includes(n) ? n : 100;
}

function create(playerIds, options = {}) {
  const order = [...playerIds];
  const scores = {};
  const wins = {};
  order.forEach((id) => { scores[id] = 0; wins[id] = 0; });
  const state = {
    type: 'gin',
    order,
    opts: { length: normLength(options.length) },
    scores,
    wins,
    hand: 0,
    dealer: randInt(2),
    history: [],
    finished: false,
  };
  deal(state);
  return state;
}

function deal(state) {
  state.hand += 1;
  const deck = shuffle(M.newDeck());
  state.hands = {};
  state.order.forEach((id) => { state.hands[id] = []; });
  for (let k = 0; k < 10; k++) {
    for (let p = 1; p <= 2; p++) state.hands[state.order[(state.dealer + p) % 2]].push(deck.pop());
  }
  state.order.forEach((id) => M.sortHand(state.hands[id]));
  state.discard = [deck.pop()];
  state.stock = deck;
  state.turn = (state.dealer + 1) % 2;
  state.phase = 'draw';
  state.pickedUp = null;
  state.log = [];
  state.result = null;
}

function nameOf(state, pid) {
  return (state.names && state.names[pid]) || 'Someone';
}
function say(state, text) {
  state.log.push(text);
  if (state.log.length > 6) state.log.shift();
}
const cardName = (c) => `${({ 14: 'A', 13: 'K', 12: 'Q', 11: 'J' })[c.r] || c.r}${({ S: '♠', H: '♥', C: '♣', D: '♦' })[c.s]}`;

function finishHand(state, winner, pts, detail) {
  if (winner) {
    state.scores[winner] += pts;
    state.wins[winner] += 1;
  }
  state.result = { winner, pts, ...detail };
  state.history.push({ hand: state.hand, winner, pts, kind: detail.kind, totals: { ...state.scores } });
  const len = state.opts.length;
  if (winner && len !== 'tally' && state.scores[winner] >= len) {
    state.finished = true;
    state.phase = 'finished';
    state.winners = [winner];
  } else {
    state.phase = 'roundEnd';
  }
}

function resolveKnock(state, knocker) {
  const defender = state.order.find((id) => id !== knocker);
  const k = M.bestArrangement(state.hands[knocker]);
  const d = M.bestArrangement(state.hands[defender]);
  const gin = k.deadwoodValue === 0;
  let laid = [];
  let defDead = d.deadwood;
  const knockerMelds = k.melds.map((m) => [...m]);
  if (!gin) {
    const lo = M.layOff(knockerMelds, d.deadwood);
    laid = lo.laid;
    defDead = lo.left;
  }
  const defValue = defDead.reduce((a, c) => a + M.cardValue(c), 0);
  const kValue = k.deadwoodValue;
  const detail = {
    knocker,
    defender,
    knockerMelds,
    knockerDeadwood: k.deadwood,
    knockerValue: kValue,
    defenderMelds: d.melds,
    defenderDeadwood: defDead,
    defenderValue: defValue,
    laidOff: laid,
  };
  if (gin) {
    const pts = GIN_BONUS + defValue;
    say(state, `${nameOf(state, knocker)} went GIN! +${pts}`);
    return finishHand(state, knocker, pts, { ...detail, kind: 'gin' });
  }
  if (kValue < defValue) {
    const pts = defValue - kValue;
    say(state, `${nameOf(state, knocker)} knocked and scores ${pts}.`);
    return finishHand(state, knocker, pts, { ...detail, kind: 'knock' });
  }
  const pts = kValue - defValue + UNDERCUT_BONUS;
  say(state, `${nameOf(state, defender)} undercut ${nameOf(state, knocker)}! +${pts}`);
  return finishHand(state, defender, pts, { ...detail, kind: 'undercut' });
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  const me = state.order.indexOf(pid);
  if (me < 0) return { error: "You're not in this game." };
  if (action.type === 'next') {
    if (state.phase !== 'roundEnd') return { error: 'Not yet.' };
    state.dealer = (state.dealer + 1) % 2;
    deal(state);
    return { ok: true };
  }
  if (state.turn !== me) return { error: "It's not your turn." };
  const who = nameOf(state, pid);

  switch (action.type) {
    case 'draw': {
      if (state.phase !== 'draw') return { error: 'You already drew — now discard (or knock).' };
      if (action.from === 'discard') {
        const c = state.discard.pop();
        state.hands[pid].push(c);
        state.pickedUp = M.cardId(c);
        say(state, `${who} took the ${cardName(c)}.`);
      } else {
        state.hands[pid].push(state.stock.pop());
        state.pickedUp = null;
        say(state, `${who} drew from the deck.`);
      }
      M.sortHand(state.hands[pid]);
      state.phase = 'discard';
      return { ok: true };
    }
    case 'discard': {
      if (state.phase !== 'discard') return { error: 'Draw a card first.' };
      const hand = state.hands[pid];
      const idx = hand.findIndex((c) => M.cardId(c) === action.card);
      if (idx < 0) return { error: 'Pick a card to discard.' };
      if (state.pickedUp === action.card) return { error: "You can't throw back the card you just picked up." };
      if (action.knock) {
        const restCards = hand.filter((_, i) => i !== idx);
        const dv = M.bestArrangement(restCards).deadwoodValue;
        if (dv > 10) return { error: `You can only knock with 10 or less deadwood (you'd have ${dv}).` };
        const [c] = hand.splice(idx, 1);
        state.discard.push(c);
        say(state, `${who} discarded the ${cardName(c)} and knocked!`);
        resolveKnock(state, pid);
        return { ok: true };
      }
      const [c] = hand.splice(idx, 1);
      state.discard.push(c);
      say(state, `${who} discarded the ${cardName(c)}.`);
      if (state.stock.length <= 2) {
        say(state, 'Only 2 cards left in the deck — this hand is a draw.');
        finishHand(state, null, 0, { kind: 'draw' });
        return { ok: true };
      }
      state.turn = 1 - state.turn;
      state.phase = 'draw';
      state.pickedUp = null;
      return { ok: true };
    }
    default:
      return { error: 'Unknown action.' };
  }
}

function view(state, pid) {
  const me = state.order.indexOf(pid);
  const current = ['draw', 'discard'].includes(state.phase) ? state.order[state.turn] : null;
  const myCards = me >= 0 ? state.hands[pid] : null;
  let arrangement = null;
  let knockOptions = null;
  if (myCards) {
    const a = M.bestArrangement(myCards);
    arrangement = { melds: a.melds.map((m) => m.map(M.cardId)), deadwood: a.deadwood.map(M.cardId), deadwoodValue: a.deadwoodValue };
    if (current === pid && state.phase === 'discard') {
      knockOptions = {};
      myCards.forEach((c, i) => {
        knockOptions[M.cardId(c)] = M.bestArrangement(myCards.filter((_, j) => j !== i)).deadwoodValue;
      });
    }
  }
  const handCounts = {};
  state.order.forEach((id) => { handCounts[id] = state.hands[id].length; });
  return {
    type: 'gin',
    order: state.order,
    opts: state.opts,
    scores: state.scores,
    wins: state.wins,
    hand: state.hand,
    dealer: state.order[state.dealer],
    phase: state.phase,
    current,
    myTurn: current === pid,
    myCards,
    arrangement,
    knockOptions,
    handCounts,
    discardTop: state.discard[state.discard.length - 1] || null,
    stockCount: state.stock.length,
    pickedUp: current === pid ? state.pickedUp : null,
    log: state.log,
    result: state.result,
    history: state.history,
    finished: state.finished,
    aborted: !!state.aborted,
    winners: state.finished ? state.winners || null : null,
  };
}

function removePlayer(state, pid) {
  if (!state.order.includes(pid) || state.finished) return;
  state.finished = true;
  state.aborted = true;
  state.phase = 'finished';
}

module.exports = { meta, create, handle, view, removePlayer };
