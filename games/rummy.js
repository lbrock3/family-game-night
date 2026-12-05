// Rummy (basic) — server-authoritative rules.
// - 2–6 players, one deck. Deal: 10 cards each for 2 players, 7 for 3–4, 6 for 5–6.
// - On your turn: draw from the deck or take the top discard; then you may lay down sets
//   (3–4 of the same number, or 3+ in a row in one suit; aces low or high, no wrapping)
//   and add cards to any set on the table; then discard one card.
//   (In the code these are called "melds"; on screen they are called "sets".)
// - You can't discard the card you just picked up from the discard pile.
// - Go out by getting rid of every card (with or without a final discard).
// - The player who goes out scores the cards left in everyone else's hands:
//   Ace 1, 2–10 face value, J/Q/K 10.
// - If the deck runs out, the discard pile (except its top card) is shuffled into a new deck.
//   If the deck runs out a third time in the same hand, nobody can finish: the hand ends with no winner.
// - Host option `length`: 'tally' (keep dealing, count hand wins) or 100 / 250 / 500 (first to reach it wins).
// - Host option `callRummy` (on/off): when someone discards a card that fits a set on the table,
//   any other player can call "Rummy!" and play that card onto the set. The chance lasts until the
//   next player draws.

const { shuffle, randInt } = require('./rng');
const M = require('./melds');

const meta = {
  id: 'rummy',
  name: 'Rummy',
  minPlayers: 2,
  maxPlayers: 6,
  defaultOptions: { length: 100, callRummy: false },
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
    type: 'rummy',
    order,
    opts: { length: normLength(options.length), callRummy: options.callRummy === true || options.callRummy === 'on' },
    scores,
    wins,
    hand: 0,
    dealer: randInt(order.length),
    history: [],
    finished: false,
  };
  deal(state);
  return state;
}

function handSize(n) {
  if (n === 2) return 10;
  if (n <= 4) return 7;
  return 6;
}

function deal(state) {
  state.hand += 1;
  const deck = shuffle(M.newDeck());
  const n = state.order.length;
  const size = handSize(n);
  state.hands = {};
  state.order.forEach((id) => { state.hands[id] = []; });
  for (let k = 0; k < size; k++) {
    for (let p = 1; p <= n; p++) state.hands[state.order[(state.dealer + p) % n]].push(deck.pop());
  }
  state.order.forEach((id) => M.sortHand(state.hands[id]));
  state.discard = [deck.pop()];
  state.stock = deck;
  state.melds = [];
  state.meldSeq = 0;
  state.turn = (state.dealer + 1) % n;
  state.phase = 'draw';
  state.pickedUp = null;
  state.callable = null;
  state.reshuffles = 0;
  state.log = [];
  state.result = null;
}

function noWinner(state, why) {
  state.result = { winner: null, pts: 0, left: {}, why, hands: Object.fromEntries(state.order.map((id) => [id, state.hands[id].slice()])) };
  state.history.push({ hand: state.hand, winner: null, pts: 0, left: {}, totals: { ...state.scores } });
  state.phase = 'roundEnd';
  say(state, why);
}

function nameOf(state, pid) {
  return (state.names && state.names[pid]) || 'Someone';
}
function say(state, text) {
  state.log.push(text);
  if (state.log.length > 6) state.log.shift();
}
const cardName = (c) => `${({ 14: 'A', 13: 'K', 12: 'Q', 11: 'J' })[c.r] || c.r}${({ S: '♠', H: '♥', C: '♣', D: '♦' })[c.s]}`;

function takeFromHand(state, pid, ids) {
  const hand = state.hands[pid];
  if (!Array.isArray(ids) || ids.length === 0 || new Set(ids).size !== ids.length) return null;
  const cards = ids.map((id) => hand.find((c) => M.cardId(c) === id));
  if (cards.some((c) => !c)) return null;
  return cards;
}
function removeFromHand(state, pid, cards) {
  const hand = state.hands[pid];
  for (const c of cards) hand.splice(hand.indexOf(c), 1);
}

function goOut(state, pid) {
  let pts = 0;
  const left = {};
  state.order.forEach((id) => {
    if (id === pid) return;
    const v = state.hands[id].reduce((a, c) => a + M.cardValue(c), 0);
    left[id] = v;
    pts += v;
  });
  state.scores[pid] += pts;
  state.wins[pid] += 1;
  state.result = { winner: pid, pts, left, hands: Object.fromEntries(state.order.map((id) => [id, state.hands[id].slice()])) };
  state.history.push({ hand: state.hand, winner: pid, pts, left, totals: { ...state.scores } });
  say(state, `${nameOf(state, pid)} went out and scores ${pts}!`);
  const len = state.opts.length;
  if (len !== 'tally' && state.scores[pid] >= len) {
    state.finished = true;
    state.phase = 'finished';
    state.winners = [pid];
  } else {
    state.phase = 'roundEnd';
  }
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  const me = state.order.indexOf(pid);
  if (me < 0) return { error: "You're not in this game." };
  if (action.type === 'callRummy') {
    const cl = state.callable;
    if (!state.opts.callRummy) return { error: 'Calling Rummy is turned off.' };
    if (!cl || !['draw', 'play'].includes(state.phase)) return { error: 'Too late — there is nothing to call.' };
    if (cl.from === pid) return { error: "You can't call Rummy on your own discard." };
    const top = state.discard[state.discard.length - 1];
    if (!top || M.cardId(top) !== cl.card) { state.callable = null; return { error: 'Too late — that card is gone.' }; }
    const meld = state.melds.find((m) => M.isMeld([...m.cards, top]));
    if (!meld) { state.callable = null; return { error: 'That card no longer fits a set.' }; }
    state.discard.pop();
    meld.cards = M.orderMeld([...meld.cards, top]);
    state.callable = null;
    state.rummyCalls = state.rummyCalls || {};
    state.rummyCalls[pid] = (state.rummyCalls[pid] || 0) + 1;
    say(state, `${nameOf(state, pid)} called RUMMY! and played ${cardName(top)} from ${nameOf(state, cl.from)}'s discard onto a set.`);
    return { ok: true, called: true };
  }
  if (action.type === 'next') {
    if (state.phase !== 'roundEnd') return { error: 'Not yet.' };
    state.dealer = (state.dealer + 1) % state.order.length;
    deal(state);
    return { ok: true };
  }
  if (state.turn !== me) return { error: "It's not your turn." };
  const who = nameOf(state, pid);

  switch (action.type) {
    case 'draw': {
      if (state.phase !== 'draw') return { error: "You've already drawn — lay down a set, add to a set, or discard." };
      state.callable = null; // drawing ends the chance to call Rummy on the last discard
      if (action.from === 'discard') {
        if (!state.discard.length) return { error: 'The discard pile is empty.' };
        const c = state.discard.pop();
        state.hands[pid].push(c);
        state.pickedUp = M.cardId(c);
        say(state, `${who} took the ${cardName(c)} from the discard pile.`);
      } else {
        if (state.stock.length === 0) {
          if (state.discard.length <= 1) {
            noWinner(state, 'The cards ran out — nobody wins this hand.');
            return { ok: true };
          }
          if (state.reshuffles >= 2) {
            noWinner(state, 'The deck ran out for the third time — this hand is a stalemate, nobody wins it.');
            return { ok: true };
          }
          state.reshuffles += 1;
          const top = state.discard.pop();
          state.stock = shuffle(state.discard);
          state.discard = [top];
          say(state, 'The deck ran out, so the discard pile was shuffled into a new deck.');
        }
        state.hands[pid].push(state.stock.pop());
        state.pickedUp = null;
        say(state, `${who} drew from the deck.`);
      }
      M.sortHand(state.hands[pid]);
      state.phase = 'play';
      return { ok: true };
    }
    case 'meld': {
      if (state.phase !== 'play') return { error: 'Draw a card first.' };
      const cards = takeFromHand(state, pid, action.cards);
      if (!cards) return { error: 'Pick the cards for your set.' };
      if (!M.isMeld(cards)) return { error: 'That isn’t a set — you need 3–4 of the same number, or 3+ in a row of the same suit.' };
      removeFromHand(state, pid, cards);
      state.melds.push({ id: `m${++state.meldSeq}`, owner: pid, cards: M.orderMeld(cards) });
      say(state, `${who} laid down a set: ${M.orderMeld(cards).map(cardName).join(' ')}.`);
      if (state.hands[pid].length === 0) goOut(state, pid);
      return { ok: true };
    }
    case 'layoff': {
      if (state.phase !== 'play') return { error: 'Draw a card first.' };
      const cards = takeFromHand(state, pid, action.cards);
      if (!cards) return { error: 'Pick the card(s) you want to add to a set.' };
      const meld = state.melds.find((m) => m.id === action.meld);
      if (!meld) return { error: 'Tap a set on the table.' };
      if (!M.isMeld([...meld.cards, ...cards])) return { error: "Those cards don't fit on that set." };
      removeFromHand(state, pid, cards);
      meld.cards = M.orderMeld([...meld.cards, ...cards]);
      say(state, `${who} added ${cards.map(cardName).join(' ')} to a set.`);
      if (state.hands[pid].length === 0) goOut(state, pid);
      return { ok: true };
    }
    case 'discard': {
      if (state.phase !== 'play') return { error: 'Draw a card first.' };
      const cards = takeFromHand(state, pid, [action.card]);
      if (!cards) return { error: 'Pick one card to discard.' };
      const [c] = cards;
      if (state.pickedUp === M.cardId(c) && state.hands[pid].length > 1) {
        return { error: "You can't throw back the card you just picked up from the discard pile." };
      }
      removeFromHand(state, pid, cards);
      state.discard.push(c);
      say(state, `${who} discarded the ${cardName(c)}.`);
      if (state.hands[pid].length === 0) { goOut(state, pid); return { ok: true }; }
      if (state.opts.callRummy && state.melds.some((m) => M.isMeld([...m.cards, c]))) {
        state.callable = { card: M.cardId(c), from: pid };
      }
      state.turn = (state.turn + 1) % state.order.length;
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
  const handCounts = {};
  state.order.forEach((id) => { handCounts[id] = state.hands[id].length; });
  const current = ['draw', 'play'].includes(state.phase) ? state.order[state.turn] : null;
  let winners = null;
  if (state.finished) winners = state.winners;
  return {
    type: 'rummy',
    order: state.order,
    opts: state.opts,
    scores: state.scores,
    wins: state.wins,
    hand: state.hand,
    dealer: state.order[state.dealer],
    phase: state.phase,
    current,
    myTurn: current === pid,
    myCards: me >= 0 ? state.hands[pid] : null,
    handCounts,
    discardTop: state.discard[state.discard.length - 1] || null,
    discardCount: state.discard.length,
    stockCount: state.stock.length,
    pickedUp: current === pid ? state.pickedUp : null,
    melds: state.melds,
    callable: state.callable,
    canCallRummy: !!(state.callable && me >= 0 && state.callable.from !== pid),
    log: state.log,
    result: state.result,
    history: state.history,
    finished: state.finished,
    aborted: !!state.aborted,
    winners,
    seatsFromMe: me < 0 ? state.order : state.order.map((_, k) => state.order[(me + k) % state.order.length]),
  };
}

// Rummy carries on without a player who leaves: their cards go into the discard pile's bottom.
function removePlayer(state, pid) {
  const idx = state.order.indexOf(pid);
  if (idx < 0 || state.finished) return;
  state.discard.unshift(...(state.hands[pid] || []));
  delete state.hands[pid];
  const wasTurn = idx === state.turn;
  state.order.splice(idx, 1);
  if (state.order.length < 2) {
    state.finished = true; state.aborted = true; state.phase = 'finished'; state.winners = [...state.order];
    return;
  }
  if (idx < state.turn) state.turn -= 1;
  if (idx < state.dealer) state.dealer -= 1;
  state.turn %= state.order.length;
  state.dealer %= state.order.length;
  if (wasTurn && ['draw', 'play'].includes(state.phase)) { state.phase = 'draw'; state.pickedUp = null; }
}

module.exports = { meta, create, handle, view, removePlayer };
