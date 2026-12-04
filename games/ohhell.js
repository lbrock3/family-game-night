// Oh Hell — server-authoritative rules (matching cardgames.io):
// 3–7 players. Hands go down from the max to 1 and back up (or down only).
// After the deal the next card is turned up for trump.
// Bidding starts left of the dealer; the dealer may not make total bids equal the
// number of tricks ("hook" rule). Must follow suit. 1 point per trick, +10 for an exact bid.

const SUITS = ['S', 'H', 'C', 'D'];
const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

const meta = {
  id: 'ohhell',
  name: 'Oh Hell',
  minPlayers: 3,
  maxPlayers: 7,
  defaultOptions: { mode: 'updown', maxCards: 10 },
};

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function newDeck() {
  const d = [];
  SUITS.forEach((s) => RANKS.forEach((r) => d.push({ s, r })));
  return shuffle(d);
}

const cardId = (c) => `${c.r}${c.s}`;

function sortHand(hand) {
  const order = { S: 0, H: 1, C: 2, D: 3 };
  return hand.sort((a, b) => order[a.s] - order[b.s] || b.r - a.r);
}

function roundSizes(n, options) {
  const limit = Math.min(Math.floor(51 / n), 10);
  let max = parseInt(options.maxCards, 10);
  if (!Number.isFinite(max) || max < 1) max = limit;
  max = Math.min(max, limit);
  const down = [];
  for (let k = max; k >= 1; k--) down.push(k);
  if (options.mode === 'down') return down;
  if (options.mode === 'up') return [...down].reverse();
  const up = [];
  for (let k = 2; k <= max; k++) up.push(k);
  return [...down, ...up];
}

function create(playerIds, options = {}) {
  const opts = { ...meta.defaultOptions, ...options };
  const order = [...playerIds];
  const scores = {};
  order.forEach((id) => { scores[id] = 0; });
  const state = {
    type: 'ohhell',
    order,
    options: opts,
    rounds: roundSizes(order.length, opts),
    roundIdx: 0,
    dealer: Math.floor(Math.random() * order.length),
    scores,
    history: [],
    finished: false,
  };
  deal(state);
  return state;
}

function deal(state) {
  const n = state.order.length;
  const size = state.rounds[state.roundIdx];
  const deck = newDeck();
  state.handSize = size;
  state.hands = {};
  state.order.forEach((id) => { state.hands[id] = []; });
  for (let k = 0; k < size; k++) {
    for (let p = 1; p <= n; p++) {
      const id = state.order[(state.dealer + p) % n];
      state.hands[id].push(deck.pop());
    }
  }
  state.order.forEach((id) => sortHand(state.hands[id]));
  state.trump = deck.pop();
  state.bids = {};
  state.tricks = {};
  state.order.forEach((id) => { state.bids[id] = null; state.tricks[id] = 0; });
  state.phase = 'bidding';
  state.turn = (state.dealer + 1) % n;
  state.trick = [];
  state.leader = (state.dealer + 1) % n;
  state.lastTrick = null;
  state.trickWinner = null;
}

function beats(a, b, lead, trump) {
  // does card a beat card b?
  if (a.s === b.s) return a.r > b.r;
  if (a.s === trump) return true;
  if (b.s === trump) return false;
  if (a.s === lead) return true;
  return false;
}

function forbiddenBid(state) {
  // Only the dealer (last bidder) is restricted.
  const n = state.order.length;
  const dealerId = state.order[state.dealer];
  if (state.order[state.turn] !== dealerId) return null;
  const others = state.order.filter((id) => id !== dealerId).reduce((a, id) => a + (state.bids[id] || 0), 0);
  const f = state.handSize - others;
  return f >= 0 && f <= state.handSize ? f : null;
}

function playable(state, pid) {
  const hand = state.hands[pid];
  if (state.phase !== 'playing' || state.order[state.turn] !== pid) return [];
  if (state.trick.length === 0) return hand.map(cardId);
  const lead = state.trick[0].card.s;
  const follow = hand.filter((c) => c.s === lead);
  return (follow.length ? follow : hand).map(cardId);
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  const n = state.order.length;
  switch (action.type) {
    case 'bid': {
      if (state.phase !== 'bidding') return { error: 'Not bidding now.' };
      if (state.order[state.turn] !== pid) return { error: "It's not your turn to bid." };
      const b = action.bid;
      if (!Number.isInteger(b) || b < 0 || b > state.handSize) return { error: 'Invalid bid.' };
      if (forbiddenBid(state) === b) return { error: `As dealer you can't bid ${b} — the bids can't add up to ${state.handSize}.` };
      state.bids[pid] = b;
      if (state.turn === state.dealer) {
        state.phase = 'playing';
        state.turn = state.leader;
      } else {
        state.turn = (state.turn + 1) % n;
      }
      return { ok: true };
    }
    case 'play': {
      if (state.phase !== 'playing') return { error: 'Not time to play a card.' };
      if (state.order[state.turn] !== pid) return { error: "It's not your turn." };
      const legal = playable(state, pid);
      if (!legal.includes(action.card)) return { error: 'You must follow suit if you can.' };
      const hand = state.hands[pid];
      const idx = hand.findIndex((c) => cardId(c) === action.card);
      const [card] = hand.splice(idx, 1);
      state.trick.push({ pid, card });
      if (state.trick.length < n) {
        state.turn = (state.turn + 1) % n;
        return { ok: true };
      }
      // trick complete — find winner
      const lead = state.trick[0].card.s;
      let best = state.trick[0];
      for (const t of state.trick.slice(1)) if (beats(t.card, best.card, lead, state.trump.s)) best = t;
      state.tricks[best.pid] += 1;
      state.trickWinner = best.pid;
      state.phase = 'trickEnd';
      return { ok: true, pause: 1800 };
    }
    case 'next': {
      if (state.phase !== 'roundEnd') return { error: 'Not yet.' };
      state.roundIdx += 1;
      if (state.roundIdx >= state.rounds.length) {
        state.finished = true;
        state.phase = 'finished';
        return { ok: true };
      }
      state.dealer = (state.dealer + 1) % n;
      deal(state);
      return { ok: true };
    }
    default:
      return { error: 'Unknown action.' };
  }
}

// Called by the server after a trick has been shown for a moment.
function resume(state) {
  if (state.phase !== 'trickEnd') return;
  const n = state.order.length;
  state.lastTrick = { cards: state.trick, winner: state.trickWinner };
  const winnerIdx = state.order.indexOf(state.trickWinner);
  state.trick = [];
  state.trickWinner = null;
  const cardsLeft = state.hands[state.order[0]].length;
  if (cardsLeft > 0) {
    state.phase = 'playing';
    state.turn = winnerIdx;
    state.leader = winnerIdx;
    return;
  }
  // score the round
  const results = {};
  state.order.forEach((id) => {
    const bid = state.bids[id];
    const took = state.tricks[id];
    const pts = took + (bid === took ? 10 : 0);
    state.scores[id] += pts;
    results[id] = { bid, took, pts, made: bid === took };
  });
  state.history.push({ handSize: state.handSize, trump: state.trump, dealer: state.order[state.dealer], results });
  state.phase = 'roundEnd';
  if (state.roundIdx === state.rounds.length - 1) {
    state.finished = true;
    state.phase = 'finished';
  }
  void n;
}

function view(state, pid) {
  const n = state.order.length;
  const handCounts = {};
  state.order.forEach((id) => { handCounts[id] = state.hands[id].length; });
  let winners = null;
  if (state.finished) {
    const best = Math.max(...state.order.map((id) => state.scores[id]));
    winners = state.order.filter((id) => state.scores[id] === best);
  }
  const isTurn = state.order[state.turn] === pid;
  return {
    type: 'ohhell',
    order: state.order,
    options: state.options,
    rounds: state.rounds,
    roundIdx: state.roundIdx,
    handSize: state.handSize,
    dealer: state.order[state.dealer],
    current: ['bidding', 'playing'].includes(state.phase) ? state.order[state.turn] : null,
    myTurn: isTurn && ['bidding', 'playing'].includes(state.phase),
    phase: state.phase,
    trump: state.trump,
    bids: state.bids,
    tricks: state.tricks,
    scores: state.scores,
    history: state.history,
    trick: state.trick,
    trickWinner: state.trickWinner,
    lastTrick: state.lastTrick,
    hand: state.hands[pid] || null,
    handCounts,
    playable: state.hands[pid] ? playable(state, pid) : [],
    forbiddenBid: isTurn && state.phase === 'bidding' ? forbiddenBid(state) : null,
    finished: state.finished,
    aborted: !!state.aborted,
    winners,
    seatsFromMe: (() => {
      const me = state.order.indexOf(pid);
      if (me < 0) return state.order;
      return state.order.map((_, k) => state.order[(me + k) % n]);
    })(),
  };
}

function removePlayer(state, pid) {
  // A hand of Oh Hell can't continue with a missing player: end the game.
  if (!state.order.includes(pid) || state.finished) return;
  state.finished = true;
  state.aborted = true;
  state.phase = 'finished';
}

module.exports = { meta, create, handle, resume, view, removePlayer, roundSizes };
