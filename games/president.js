// President (also called Scum or Bum). 3–7 players, one 52-card deck, all cards dealt.
// - Card order: 2 (lowest), 3, 4 … K, A (highest). Suits don't matter.
// - On your turn play a single, a pair, three or four of a kind. Each play must use the same
//   number of cards as the pile and be a higher rank — or pass. Once you pass, you're out
//   until the pile is cleared.
// - When everyone else has passed, the last player to play clears the pile and leads anything.
//   (If they have just gone out, the next player still in leads.)
// - The first player to empty their hand is President, then Vice-President, …, Vice-Scum,
//   and the last player left holding cards is the Scum.
// - Points each hand by finishing place: 1st gets (players − 1), down to 0 for the Scum.
//   First to the target wins (ties share the win).
// - Between hands: the Scum gives the President their 2 best cards and the President gives
//   back any 2. With 4+ players the Vice-Scum gives the Vice-President their best card and
//   gets back any 1. The holder of the 2♣ leads the first hand; the Scum leads after that.
const { shuffle } = require('./rng');

const meta = {
  id: 'president',
  name: 'President',
  minPlayers: 3,
  maxPlayers: 7,
  defaultOptions: { target: 20 },
};
const TARGETS = [10, 20, 30];
const SUITS = ['C', 'D', 'H', 'S'];
const cardId = (c) => `${c.r}${c.s}`;
const sortCards = (cards) => [...cards].sort((a, b) => a.r - b.r || SUITS.indexOf(a.s) - SUITS.indexOf(b.s));

function create(playerIds, options = {}) {
  const target = TARGETS.includes(Number(options.target)) ? Number(options.target) : meta.defaultOptions.target;
  const state = {
    type: 'president',
    order: [...playerIds],
    opts: { target },
    hand: 0,
    scores: Object.fromEntries(playerIds.map((id) => [id, 0])),
    history: [],
    lastPlaces: null, // finishing order of the previous hand
    finished: false,
  };
  deal(state);
  return state;
}

function nameOf(state, pid) { return (state.names && state.names[pid]) || 'Someone'; }

function titlesFor(places) {
  const n = places.length;
  const t = {};
  places.forEach((pid, i) => {
    if (i === 0) t[pid] = 'President';
    else if (i === n - 1) t[pid] = 'Scum';
    else if (n >= 4 && i === 1) t[pid] = 'Vice-President';
    else if (n >= 4 && i === n - 2) t[pid] = 'Vice-Scum';
    else t[pid] = 'Citizen';
  });
  return t;
}

function deal(state) {
  state.hand += 1;
  const deck = [];
  for (const s of SUITS) for (let r = 2; r <= 14; r++) deck.push({ s, r });
  shuffle(deck);
  state.hands = Object.fromEntries(state.order.map((id) => [id, []]));
  deck.forEach((c, i) => state.hands[state.order[i % state.order.length]].push(c));
  for (const id of state.order) state.hands[id] = sortCards(state.hands[id]);
  state.pile = null;
  state.trickPlays = [];
  state.passed = {};
  state.lastPlayer = null;
  state.places = [];
  state.played = [];
  state.received = {};
  state.swaps = {};
  state.log = [];

  // Titles and swapping from the last hand (players who left the game are skipped).
  const prev = (state.lastPlaces || []).filter((id) => state.order.includes(id));
  state.titles = prev.length === state.order.length ? titlesFor(prev) : {};
  if (prev.length === state.order.length) {
    const n = prev.length;
    const pairs = [[prev[n - 1], prev[0], 2]]; // Scum → President, 2 cards
    if (n >= 4) pairs.push([prev[n - 2], prev[1], 1]); // Vice-Scum → Vice-President, 1 card
    for (const [low, high, count] of pairs) {
      const best = sortCards(state.hands[low]).slice(-count);
      state.hands[low] = state.hands[low].filter((c) => !best.includes(c));
      state.hands[high] = sortCards([...state.hands[high], ...best]);
      state.received[high] = best.map(cardId);
      state.swaps[high] = { to: low, count };
      state.log.push(`${nameOf(state, low)} gave ${nameOf(state, high)} their best ${count === 1 ? 'card' : `${count} cards`}.`);
    }
    state.phase = 'swapping';
    state.turn = state.order.indexOf(prev[n - 1]); // the Scum leads
  } else {
    state.phase = 'playing';
    state.turn = state.order.findIndex((id) => state.hands[id].some((c) => c.r === 2 && c.s === 'C'));
  }
}

const inHand = (state, pid) => state.hands[pid] && state.hands[pid].length > 0;

// The next player (after index `from`) who still has cards and hasn't passed this trick.
function nextActive(state, from, { skipPassed = true } = {}) {
  const n = state.order.length;
  for (let k = 1; k <= n; k++) {
    const id = state.order[(from + k) % n];
    if (!inHand(state, id)) continue;
    if (skipPassed && state.passed[id]) continue;
    if (id === state.lastPlayer && skipPassed) continue;
    return (from + k) % n;
  }
  return -1;
}

// After a play or a pass: either the trick is over, or the turn moves on.
function advance(state) {
  const stillIn = state.order.filter((id) => inHand(state, id));
  if (stillIn.length <= 1) {
    if (stillIn.length === 1) state.places.push(stillIn[0]);
    endHand(state);
    return {};
  }
  const nxt = nextActive(state, state.turn);
  if (nxt === -1) {
    // Everyone else passed: the trick is over. Show it for a moment, then clear.
    state.phase = 'trickEnd';
    return { pause: 1400 };
  }
  state.turn = nxt;
  return {};
}

function resume(state) {
  if (state.phase !== 'trickEnd') return;
  const lastIdx = state.order.indexOf(state.lastPlayer);
  state.pile = null;
  state.trickPlays = [];
  state.passed = {};
  const leader = state.lastPlayer;
  state.lastPlayer = null;
  if (inHand(state, leader)) state.turn = lastIdx;
  else state.turn = nextActive(state, lastIdx, { skipPassed: false });
  state.phase = 'playing';
}

function endHand(state) {
  const n = state.order.length;
  const pts = {};
  state.places.forEach((pid, i) => { pts[pid] = n - 1 - i; state.scores[pid] += n - 1 - i; });
  state.history.push({ hand: state.hand, places: [...state.places], pts });
  state.lastPlaces = [...state.places];
  state.pile = null;
  state.trickPlays = [];
  const best = Math.max(...state.order.map((id) => state.scores[id]));
  if (best >= state.opts.target) {
    state.finished = true;
    state.phase = 'finished';
    state.winners = state.order.filter((id) => state.scores[id] === best);
  } else {
    state.phase = 'roundEnd';
  }
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  const me = state.order.indexOf(pid);
  if (me < 0) return { error: "You're not in this game." };
  const a = action || {};

  switch (a.type) {
    case 'give': {
      if (state.phase !== 'swapping') return { error: 'Not swapping now.' };
      const sw = state.swaps[pid];
      if (!sw || sw.done) return { error: "You don't need to give any cards." };
      const ids = Array.isArray(a.cards) ? a.cards : [];
      if (ids.length !== sw.count || new Set(ids).size !== ids.length) return { error: `Pick ${sw.count} card${sw.count === 1 ? '' : 's'} to give.` };
      const hand = state.hands[pid];
      const cards = ids.map((cid) => hand.find((c) => cardId(c) === cid));
      if (cards.some((c) => !c)) return { error: "That card isn't in your hand." };
      state.hands[pid] = hand.filter((c) => !cards.includes(c));
      state.hands[sw.to] = sortCards([...state.hands[sw.to], ...cards]);
      state.received[sw.to] = cards.map(cardId);
      sw.done = true;
      state.log.push(`${nameOf(state, pid)} gave ${sw.count === 1 ? 'a card' : `${sw.count} cards`} back to ${nameOf(state, sw.to)}.`);
      if (Object.values(state.swaps).every((x) => x.done)) state.phase = 'playing';
      return { ok: true };
    }

    case 'play': {
      if (state.phase !== 'playing') return { error: 'Wait a moment.' };
      if (state.turn !== me) return { error: "It's not your turn." };
      const ids = Array.isArray(a.cards) ? a.cards : [];
      if (!ids.length || ids.length > 4 || new Set(ids).size !== ids.length) return { error: 'Pick 1 to 4 cards of the same rank.' };
      const hand = state.hands[pid];
      const cards = ids.map((cid) => hand.find((c) => cardId(c) === cid));
      if (cards.some((c) => !c)) return { error: "That card isn't in your hand." };
      const rank = cards[0].r;
      if (!cards.every((c) => c.r === rank)) return { error: 'All the cards you play must be the same rank.' };
      if (state.pile) {
        if (cards.length !== state.pile.count) return { error: `Play ${state.pile.count === 1 ? 'a single card' : `${state.pile.count} cards`} to match the pile.` };
        if (rank <= state.pile.rank) return { error: 'Your cards must be higher than the pile.' };
      }
      state.hands[pid] = hand.filter((c) => !cards.includes(c));
      state.pile = { by: pid, cards: sortCards(cards), count: cards.length, rank };
      state.trickPlays.push({ pid, cards: sortCards(cards) });
      state.played.push({ pid, cards: cards.map(cardId) });
      state.lastPlayer = pid;
      if (!inHand(state, pid)) {
        state.places.push(pid);
        state.log.push(`${nameOf(state, pid)} is out — ${['1st', '2nd', '3rd', '4th', '5th', '6th', '7th'][state.places.length - 1]}!`);
      }
      const r = advance(state);
      return { ok: true, ...r };
    }

    case 'pass': {
      if (state.phase !== 'playing') return { error: 'Wait a moment.' };
      if (state.turn !== me) return { error: "It's not your turn." };
      if (!state.pile) return { error: "You're leading — play any card or set." };
      state.passed[pid] = true;
      const r = advance(state);
      return { ok: true, ...r };
    }

    case 'next': {
      if (state.phase !== 'roundEnd') return { error: 'The hand is still going.' };
      deal(state);
      return { ok: true };
    }

    default:
      return { error: 'Unknown action.' };
  }
}

function removePlayer(state, pid) {
  const idx = state.order.indexOf(pid);
  if (idx < 0) return;
  const wasTurn = state.turn === idx;
  state.order.splice(idx, 1);
  delete state.hands[pid];
  delete state.scores[pid];
  state.places = (state.places || []).filter((id) => id !== pid);
  if (state.lastPlaces) state.lastPlaces = state.lastPlaces.filter((id) => id !== pid);
  if (state.order.length < meta.minPlayers) {
    state.finished = true;
    state.aborted = true;
    state.phase = 'finished';
    const best = Math.max(...state.order.map((id) => state.scores[id]), 0);
    state.winners = state.order.filter((id) => state.scores[id] === best);
    return;
  }
  // Swaps involving them are cancelled.
  for (const [giver, sw] of Object.entries(state.swaps || {})) if (giver === pid || sw.to === pid) sw.done = true;
  if (state.phase === 'swapping' && Object.values(state.swaps).every((x) => x.done)) state.phase = 'playing';
  if (idx < state.turn) state.turn -= 1;
  if (state.turn >= state.order.length) state.turn = 0;
  if (state.phase === 'playing' || state.phase === 'trickEnd') {
    if (state.lastPlayer === pid || state.phase === 'trickEnd') {
      // Start a fresh trick.
      state.pile = null; state.trickPlays = []; state.passed = {}; state.lastPlayer = null;
      state.phase = 'playing';
    }
    const stillIn = state.order.filter((id) => inHand(state, id));
    if (stillIn.length <= 1) {
      if (stillIn.length === 1) state.places.push(stillIn[0]);
      endHand(state);
      return;
    }
    if (wasTurn || !inHand(state, state.order[state.turn]) || state.passed[state.order[state.turn]]) {
      const nxt = nextActive(state, (state.turn - 1 + state.order.length) % state.order.length);
      state.turn = nxt === -1 ? state.order.findIndex((id) => inHand(state, id)) : nxt;
    }
  }
}

function view(state, pid) {
  const me = state.order.indexOf(pid);
  const current = state.phase === 'playing' ? state.order[state.turn] : null;
  const myCards = me >= 0 ? state.hands[pid] : null;
  return {
    type: 'president',
    order: state.order,
    opts: state.opts,
    hand: state.hand,
    phase: state.phase,
    myCards,
    handCounts: Object.fromEntries(state.order.map((id) => [id, state.hands[id].length])),
    pile: state.pile,
    trickPlays: state.trickPlays,
    passed: state.passed,
    lastPlayer: state.lastPlayer,
    current,
    myTurn: !!current && current === pid,
    canPass: !!current && current === pid && !!state.pile,
    places: state.places,
    titles: state.titles,
    mySwap: state.phase === 'swapping' && state.swaps[pid] && !state.swaps[pid].done ? { to: state.swaps[pid].to, count: state.swaps[pid].count } : null,
    swapsWaiting: state.phase === 'swapping' ? Object.entries(state.swaps).filter(([, s]) => !s.done).map(([id]) => id) : [],
    received: (state.received && state.received[pid]) || [],
    log: state.log.slice(-8),
    scores: state.scores,
    history: state.history,
    played: state.played,
    finished: state.finished,
    aborted: !!state.aborted,
    winners: state.finished ? state.winners : null,
  };
}

module.exports = { meta, create, handle, view, resume, removePlayer, titlesFor, cardId };
