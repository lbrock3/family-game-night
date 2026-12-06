// Hearts — server-authoritative rules (Leon's family rules):
// - Exactly 4 players, 13 cards each, everyone for themselves.
// - Before each hand, everyone passes 3 cards: left, then right, then across,
//   then a "hold" hand with no passing; the cycle repeats.
// - Whoever has the 2♣ leads it to the first trick.
// - On the first trick you can't play a heart or the Q♠ unless you have nothing else.
// - Hearts can't be led until a heart has been played (hearts "broken"),
//   unless you hold only hearts.
// - Must follow suit. No trump: the highest card of the suit led wins.
// - Each heart is 1 point and the Q♠ is 13 (26 per hand).
// - Shooting the moon: take all 13 hearts and the Q♠ and everyone else gets 26 instead.
// - The game ends after a hand where someone reaches 100. Lowest score wins (ties share the win).

const { shuffle } = require('./rng');

const SUITS = ['S', 'H', 'C', 'D'];
const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const END_AT = 100;
const PASS_CYCLE = ['left', 'right', 'across', 'hold'];

const meta = {
  id: 'hearts',
  name: 'Hearts',
  minPlayers: 4,
  maxPlayers: 4,
  defaultOptions: {},
};

const cardId = (c) => `${c.r}${c.s}`;
const isPoint = (c) => c.s === 'H' || (c.s === 'S' && c.r === 12);
const pointsOf = (c) => (c.s === 'H' ? 1 : c.s === 'S' && c.r === 12 ? 13 : 0);

function sortHand(hand) {
  const order = { C: 0, D: 1, S: 2, H: 3 };
  return hand.sort((a, b) => order[a.s] - order[b.s] || a.r - b.r);
}

function create(playerIds) {
  const order = [...playerIds];
  const scores = {};
  order.forEach((id) => { scores[id] = 0; });
  const state = {
    type: 'hearts',
    order,
    scores,
    hand: 0,
    history: [],
    finished: false,
  };
  deal(state);
  return state;
}

function passTarget(state, idx) {
  switch (state.passDir) {
    case 'left': return (idx + 1) % 4;
    case 'right': return (idx + 3) % 4;
    case 'across': return (idx + 2) % 4;
    default: return idx;
  }
}

function deal(state) {
  state.hand += 1;
  const deck = [];
  SUITS.forEach((s) => RANKS.forEach((r) => deck.push({ s, r })));
  shuffle(deck);
  state.hands = {};
  state.order.forEach((id, k) => { state.hands[id] = sortHand(deck.slice(k * 13, k * 13 + 13)); });
  state.passDir = PASS_CYCLE[(state.hand - 1) % 4];
  state.passes = {};
  state.received = {};
  state.taken = {};
  state.order.forEach((id) => { state.passes[id] = null; state.received[id] = []; state.taken[id] = []; });
  state.trick = [];
  state.trickWinner = null;
  state.lastTrick = null;
  state.played = []; // every card played this hand, in order (public — anyone at the table can see it)
  state.heartsBroken = false;
  state.firstTrick = true;
  if (state.passDir === 'hold') startPlay(state);
  else state.phase = 'passing';
}

function startPlay(state) {
  state.phase = 'playing';
  state.turn = state.order.findIndex((id) => state.hands[id].some((c) => c.s === 'C' && c.r === 2));
}

function playable(state, pid) {
  if (state.phase !== 'playing' || state.order[state.turn] !== pid) return [];
  const hand = state.hands[pid];
  if (state.trick.length === 0) {
    if (state.firstTrick) return hand.filter((c) => c.s === 'C' && c.r === 2).map(cardId);
    const nonHearts = hand.filter((c) => c.s !== 'H');
    if (!state.heartsBroken && nonHearts.length) return nonHearts.map(cardId);
    return hand.map(cardId);
  }
  const lead = state.trick[0].card.s;
  const follow = hand.filter((c) => c.s === lead);
  if (follow.length) return follow.map(cardId);
  if (state.firstTrick) {
    const safe = hand.filter((c) => !isPoint(c));
    if (safe.length) return safe.map(cardId);
  }
  return hand.map(cardId);
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  const me = state.order.indexOf(pid);
  if (me < 0) return { error: "You're not in this game." };

  switch (action.type) {
    case 'pass': {
      if (state.phase !== 'passing') return { error: 'Not passing now.' };
      if (state.passes[pid]) return { error: "You've already passed." };
      const ids = action.cards;
      if (!Array.isArray(ids) || ids.length !== 3 || new Set(ids).size !== 3) return { error: 'Pick exactly 3 cards to pass.' };
      const hand = state.hands[pid];
      if (!ids.every((id) => hand.some((c) => cardId(c) === id))) return { error: "You don't have those cards." };
      state.passes[pid] = ids;
      if (state.order.every((id) => state.passes[id])) {
        // everyone has chosen — swap all at once
        const outgoing = {};
        state.order.forEach((id) => {
          outgoing[id] = state.passes[id].map((cid) => {
            const h = state.hands[id];
            return h.splice(h.findIndex((c) => cardId(c) === cid), 1)[0];
          });
        });
        state.order.forEach((id, k) => {
          const to = state.order[passTarget(state, k)];
          state.hands[to].push(...outgoing[id]);
          state.received[to] = outgoing[id].map(cardId);
        });
        state.order.forEach((id) => sortHand(state.hands[id]));
        startPlay(state);
      }
      return { ok: true };
    }
    case 'play': {
      if (state.phase !== 'playing') return { error: 'Not time to play a card.' };
      if (state.turn !== me) return { error: "It's not your turn." };
      const legal = playable(state, pid);
      if (!legal.includes(action.card)) {
        if (state.firstTrick && state.trick.length === 0) return { error: 'The 2♣ leads the first trick.' };
        if (state.trick.length === 0) return { error: "Hearts haven't been broken yet — lead another suit." };
        if (state.firstTrick) return { error: 'No hearts or Q♠ on the first trick (unless you have nothing else).' };
        return { error: 'You must follow suit if you can.' };
      }
      const hand = state.hands[pid];
      const [card] = hand.splice(hand.findIndex((c) => cardId(c) === action.card), 1);
      if (card.s === 'H') state.heartsBroken = true;
      state.received[pid] = [];
      (state.played = state.played || []).push({ pid, c: cardId(card), lead: state.trick.length ? state.trick[0].card.s : card.s });
      state.trick.push({ pid, card });
      if (state.trick.length < 4) {
        state.turn = (state.turn + 1) % 4;
        return { ok: true };
      }
      const lead = state.trick[0].card.s;
      let best = state.trick[0];
      for (const t of state.trick.slice(1)) if (t.card.s === lead && t.card.r > best.card.r) best = t;
      state.taken[best.pid].push(...state.trick.map((t) => t.card).filter(isPoint));
      state.trickWinner = best.pid;
      state.phase = 'trickEnd';
      return { ok: true, pause: 1800 };
    }
    case 'next': {
      if (state.phase !== 'roundEnd') return { error: 'Not yet.' };
      deal(state);
      return { ok: true };
    }
    default:
      return { error: 'Unknown action.' };
  }
}

function resume(state) {
  if (state.phase !== 'trickEnd') return;
  const winnerIdx = state.order.indexOf(state.trickWinner);
  state.lastTrick = { cards: state.trick, winner: state.trickWinner };
  state.trick = [];
  state.trickWinner = null;
  state.firstTrick = false;
  if (state.hands[state.order[0]].length > 0) {
    state.phase = 'playing';
    state.turn = winnerIdx;
    return;
  }
  // score the hand
  const raw = {};
  state.order.forEach((id) => { raw[id] = state.taken[id].reduce((a, c) => a + pointsOf(c), 0); });
  const shooter = state.order.find((id) => raw[id] === 26) || null;
  const pts = {};
  state.order.forEach((id) => {
    pts[id] = shooter ? (id === shooter ? 0 : 26) : raw[id];
    state.scores[id] += pts[id];
  });
  state.history.push({
    hand: state.hand,
    passDir: state.passDir,
    raw,
    pts,
    shooter,
    hearts: Object.fromEntries(state.order.map((id) => [id, state.taken[id].filter((c) => c.s === 'H').length])),
    queen: state.order.find((id) => state.taken[id].some((c) => c.s === 'S' && c.r === 12)) || null,
    totals: { ...state.scores },
  });
  const max = Math.max(...state.order.map((id) => state.scores[id]));
  if (max >= END_AT) {
    const min = Math.min(...state.order.map((id) => state.scores[id]));
    state.winners = state.order.filter((id) => state.scores[id] === min);
    state.finished = true;
    state.phase = 'finished';
  } else {
    state.phase = 'roundEnd';
  }
}

function view(state, pid) {
  const me = state.order.indexOf(pid);
  const handCounts = {};
  const handPoints = {};
  state.order.forEach((id) => {
    handCounts[id] = state.hands[id].length;
    handPoints[id] = state.taken[id].reduce((a, c) => a + pointsOf(c), 0);
  });
  const current = state.phase === 'playing' ? state.order[state.turn] : null;
  const passedTo = me >= 0 && state.passDir !== 'hold' ? state.order[passTarget(state, me)] : null;
  return {
    type: 'hearts',
    order: state.order,
    scores: state.scores,
    hand: state.hand,
    passDir: state.passDir,
    passedTo,
    passed: Object.fromEntries(state.order.map((id) => [id, !!state.passes[id]])),
    myPass: me >= 0 ? state.passes[pid] : null,
    received: me >= 0 ? state.received[pid] : [],
    phase: state.phase,
    current,
    myTurn: current === pid,
    trick: state.trick,
    trickWinner: state.trickWinner,
    lastTrick: state.lastTrick,
    heartsBroken: state.heartsBroken,
    firstTrick: state.firstTrick,
    played: state.played || [],
    myCards: me >= 0 ? state.hands[pid] : null,
    handCounts,
    handPoints,
    playable: me >= 0 ? playable(state, pid) : [],
    history: state.history,
    endAt: END_AT,
    finished: state.finished,
    aborted: !!state.aborted,
    winners: state.finished ? state.winners || null : null,
    seatsFromMe: me < 0 ? state.order : [0, 1, 2, 3].map((k) => state.order[(me + k) % 4]),
  };
}

function removePlayer(state, pid) {
  if (!state.order.includes(pid) || state.finished) return;
  state.finished = true;
  state.aborted = true;
  state.phase = 'finished';
}

module.exports = { meta, create, handle, resume, view, removePlayer, playable };
