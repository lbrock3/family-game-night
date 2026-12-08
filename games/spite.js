// Spite and Malice. 2–4 players. Two decks for 2 players, three for 3–4 (no jokers).
// - Each player has a pay-off pile (only the top card is face up) — empty it first to win.
//   The host picks its size: 13, 20 or 26 cards.
// - Everyone holds 5 cards and has 4 discard piles of their own. In the middle are up to 4 shared
//   building piles. A building pile starts with an Ace and goes up one at a time to the Queen,
//   whatever the suit; a finished pile (Queen on top) is cleared away.
// - Kings are wild: a King can be played as whatever card a pile needs.
// - On your turn you draw back up to 5 cards. Play onto the building piles from your hand, the
//   top of your pay-off pile, or the top of your discard piles — as many cards as you like. If
//   you use all 5 cards in your hand, draw 5 more and keep going.
// - End your turn by putting one card from your hand on one of your discard piles. (Cards on
//   discard piles can only go to the building piles, never to another discard pile.)
// - When the draw pile runs out, the finished building piles are shuffled into a new one.
// - If nobody plays onto the building piles for a long time, the game ends and whoever has
//   the fewest cards left in their pay-off pile wins.
const { shuffle } = require('./rng');

const meta = {
  id: 'spite',
  name: 'Spite and Malice',
  minPlayers: 2,
  maxPlayers: 4,
  defaultOptions: { payoff: 20 },
};
const PAYOFF_CHOICES = [13, 20, 26];
const HAND = 5;
const SLOTS = 4;
const STALE_TURNS = 40; // turns in a row with no building-pile play → game ends

const isWild = (c) => c.r === 13;
const value = (c) => (c.r === 14 ? 1 : c.r); // Ace = 1 … Queen = 12

function create(playerIds, options = {}) {
  const payoff = PAYOFF_CHOICES.includes(Number(options.payoff)) ? Number(options.payoff) : meta.defaultOptions.payoff;
  const decks = playerIds.length <= 2 ? 2 : 3;
  const cards = [];
  let n = 0;
  for (let d = 0; d < decks; d++) for (const s of ['S', 'H', 'D', 'C']) for (let r = 2; r <= 14; r++) cards.push({ s, r, id: `c${n++}` });
  shuffle(cards);
  const state = {
    type: 'spite',
    order: [...playerIds],
    opts: { payoff },
    payoff: {},
    hands: {},
    discards: {},
    center: Array.from({ length: SLOTS }, () => null),
    done: [],
    turn: 0,
    stale: 0,
    playedThisTurn: 0,
    finished: false,
    log: [],
    lastMove: null,
  };
  for (const id of playerIds) {
    state.payoff[id] = cards.splice(0, payoff);
    state.discards[id] = [[], [], [], []];
    state.hands[id] = [];
  }
  state.stock = cards;
  startTurn(state);
  return state;
}

const nameOf = (state, pid) => (state.names && state.names[pid]) || 'Someone';
const say = (state, text) => { state.log.push(text); if (state.log.length > 30) state.log.shift(); };

function refillStock(state) {
  if (state.stock.length || !state.done.length) return;
  state.stock = shuffle(state.done.map((c) => ({ s: c.s, r: c.r, id: c.id })));
  state.done = [];
  say(state, 'The draw pile ran out — the finished piles were shuffled into a new one.');
}

function drawUpTo(state, pid) {
  const hand = state.hands[pid];
  while (hand.length < HAND) {
    refillStock(state);
    if (!state.stock.length) break;
    hand.push(state.stock.pop());
  }
}

function startTurn(state) {
  const pid = state.order[state.turn];
  drawUpTo(state, pid);
  state.playedThisTurn = 0;
}

function finish(state, winners) {
  state.finished = true;
  state.phase = 'finished';
  state.winners = winners;
}

function endTurn(state) {
  state.stale = state.playedThisTurn ? 0 : state.stale + 1;
  if (state.stale >= STALE_TURNS) {
    const least = Math.min(...state.order.map((id) => state.payoff[id].length));
    say(state, 'Nobody has been able to build for a long time — the game is over.');
    finish(state, state.order.filter((id) => state.payoff[id].length === least));
    return;
  }
  state.turn = (state.turn + 1) % state.order.length;
  startTurn(state);
}

// What does building pile `slot` need next? (1 for an empty slot.)
function need(state, slot) {
  const p = state.center[slot];
  return p ? p.next : 1;
}

// Take the card named by `from` (without removing it); null if not available.
function source(state, pid, from) {
  if (!from || typeof from !== 'object') return null;
  if (from.type === 'hand') return state.hands[pid].find((c) => c.id === from.id) || null;
  if (from.type === 'payoff') { const p = state.payoff[pid]; return p[p.length - 1] || null; }
  if (from.type === 'discard') {
    const pile = Number.isInteger(from.pile) && state.discards[pid][from.pile];
    return pile && pile.length ? pile[pile.length - 1] : null;
  }
  return null;
}

function removeFrom(state, pid, from, card) {
  if (from.type === 'hand') state.hands[pid] = state.hands[pid].filter((c) => c !== card);
  else if (from.type === 'payoff') state.payoff[pid].pop();
  else state.discards[pid][from.pile].pop();
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  const me = state.order.indexOf(pid);
  if (me < 0) return { error: "You're not in this game." };
  if (state.turn !== me) return { error: "It's not your turn." };
  const a = action || {};

  switch (a.type) {
    case 'play': {
      const card = source(state, pid, a.from);
      if (!card) return { error: "That card isn't available." };
      const slot = Number(a.to);
      if (!Number.isInteger(slot) || slot < 0 || slot >= SLOTS) return { error: 'Pick a building pile.' };
      const needed = need(state, slot);
      if (!isWild(card) && value(card) !== needed) {
        return { error: needed === 1 ? 'A new building pile has to start with an Ace (or a King).' : `That pile needs a ${needed === 11 ? 'Jack' : needed === 12 ? 'Queen' : needed}.` };
      }
      removeFrom(state, pid, a.from, card);
      if (!state.center[slot]) state.center[slot] = { cards: [], next: 1 };
      const pile = state.center[slot];
      pile.cards.push({ ...card, as: needed });
      pile.next = needed + 1;
      state.playedThisTurn += 1;
      state.lastMove = { pid, slot, from: a.from.type };
      if (pile.next > 12) {
        state.done.push(...pile.cards);
        state.center[slot] = null;
        say(state, `${nameOf(state, pid)} finished a pile up to the Queen!`);
      }
      if (a.from.type === 'payoff') {
        if (!state.payoff[pid].length) {
          say(state, `${nameOf(state, pid)} emptied their pay-off pile!`);
          finish(state, [pid]);
          return { ok: true };
        }
      }
      if (!state.hands[pid].length) drawUpTo(state, pid);
      return { ok: true };
    }

    case 'discard': {
      const card = state.hands[pid].find((c) => c.id === a.id);
      if (!card) return { error: "That card isn't in your hand." };
      const pile = Number(a.pile);
      if (!Number.isInteger(pile) || pile < 0 || pile > 3) return { error: 'Pick one of your discard piles.' };
      state.hands[pid] = state.hands[pid].filter((c) => c !== card);
      state.discards[pid][pile].push(card);
      state.lastMove = { pid, discard: pile };
      endTurn(state);
      return { ok: true };
    }

    case 'pass': {
      // Only when there's nothing in your hand to discard (the draw pile is empty).
      if (state.hands[pid].length) return { error: 'End your turn by discarding a card.' };
      endTurn(state);
      return { ok: true };
    }

    default:
      return { error: 'Unknown action.' };
  }
}

function removePlayer(state, pid) {
  const idx = state.order.indexOf(pid);
  if (idx < 0) return;
  const wasTurn = idx === state.turn;
  // Their cards go back under the draw pile.
  state.stock.unshift(...state.hands[pid], ...state.payoff[pid], ...state.discards[pid].flat());
  state.order.splice(idx, 1);
  delete state.hands[pid]; delete state.payoff[pid]; delete state.discards[pid];
  if (state.order.length < meta.minPlayers) {
    finish(state, [...state.order]);
    state.aborted = true;
    return;
  }
  if (idx < state.turn) state.turn -= 1;
  if (state.turn >= state.order.length) state.turn = 0;
  if (wasTurn) startTurn(state);
}

function view(state, pid) {
  const current = state.finished ? null : state.order[state.turn];
  return {
    type: 'spite',
    order: state.order,
    opts: state.opts,
    phase: state.finished ? 'finished' : 'playing',
    current,
    myTurn: !!current && current === pid,
    center: state.center.map((p) => (p ? { top: p.cards[p.cards.length - 1], next: p.next, count: p.cards.length } : null)),
    stock: state.stock.length,
    done: state.done.length,
    payoffTop: Object.fromEntries(state.order.map((id) => [id, state.payoff[id][state.payoff[id].length - 1] || null])),
    payoffCount: Object.fromEntries(state.order.map((id) => [id, state.payoff[id].length])),
    discards: state.discards,
    handCounts: Object.fromEntries(state.order.map((id) => [id, state.hands[id].length])),
    myHand: state.hands[pid] || null,
    lastMove: state.lastMove,
    log: state.log.slice(-6),
    finished: state.finished,
    aborted: !!state.aborted,
    winners: state.finished ? state.winners : null,
  };
}

module.exports = { meta, create, handle, view, removePlayer, value, isWild };
