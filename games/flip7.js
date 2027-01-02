// Flip 7 — the push-your-luck card game. 2–15 players.
//
// The deck (94 cards): one 0, one 1, two 2s, three 3s … twelve 12s; three each of Freeze,
// Flip Three and Second Chance; and the modifiers +2, +4, +6, +8, +10 and ×2.
//
// A round: the dealer gives everyone one card face up. Then, in turn, each player still in
// the round either hits (takes another card) or stays (banks their points and drops out).
//   - A number you already have = bust: you score nothing this round.
//   - Seven different numbers = Flip 7: +15 and the round ends right away for everyone.
//   - Freeze: whoever draws it picks a player still in the round (maybe themself) who must stay.
//   - Flip Three: whoever draws it picks a player who must take the next three cards, one at a
//     time (stopping if they bust or Flip 7). A Freeze or Flip Three turned up along the way is
//     dealt with after the three cards, if that player is still in.
//   - Second Chance: keep it. The next time you'd bust, the duplicate and the Second Chance are
//     thrown away instead and your turn ends. You may hold only one; a second one must be given
//     to another player still in the round who doesn't have one (or is thrown away).
//   - Score: add up your numbers, double them for ×2, then add +2…+10 modifiers, +15 for Flip 7.
// The deck isn't reshuffled between rounds — only when it runs out (from the thrown-away cards).
// First to the target (host option: 200) at the end of a round; highest total wins.
const { shuffle } = require('./rng');

const meta = {
  id: 'flip7',
  name: 'Flip 7',
  minPlayers: 2,
  maxPlayers: 15,
  defaultOptions: { target: 200, version: 'classic' },
};

const ACTIONS = ['freeze', 'flip3', 'second'];
const ACTION_NAME = { freeze: 'Freeze', flip3: 'Flip Three', second: 'Second Chance' };

function newDeck() {
  const d = [];
  let n = 0;
  const add = (kind, value) => d.push({ id: `k${n++}`, kind, value });
  add('num', 0);
  for (let v = 1; v <= 12; v++) for (let k = 0; k < v; k++) add('num', v);
  for (const a of ACTIONS) for (let k = 0; k < 3; k++) add('action', a);
  for (const m of [2, 4, 6, 8, 10]) add('plus', m);
  add('times', 2);
  return shuffle(d);
}
const cardText = (c) => (c.kind === 'num' ? String(c.value) : c.kind === 'plus' ? `+${c.value}` : c.kind === 'times' ? '×2' : ACTION_NAME[c.value]);
const nameOf = (state, pid) => (state.names && state.names[pid]) || 'Someone';

function create(playerIds, options = {}) {
  const target = [100, 150, 200, 300].includes(Number(options.target)) ? Number(options.target) : 200;
  const state = {
    type: 'flip7',
    order: [...playerIds],
    opts: { target },
    totals: Object.fromEntries(playerIds.map((p) => [p, 0])),
    round: 0,
    dealer: Math.floor(Math.random() * playerIds.length),
    deck: newDeck(),
    discard: [],
    seats: {},
    phase: 'deal',
    turn: null,
    queue: [],
    pending: null,
    seqs: {},
    seqN: 0,
    flip7: null,
    last: null, // the card just turned over: { pid, card, what }
    log: [],
    history: [],
    finished: false,
    winners: null,
  };
  startRound(state);
  return state;
}

function say(state, text) {
  state.log.push(text);
  if (state.log.length > 40) state.log.splice(0, state.log.length - 40);
}
const seat = (state, pid) => state.seats[pid];
const active = (state, pid) => state.seats[pid] && state.seats[pid].status === 'in';
const activePlayers = (state) => state.order.filter((p) => active(state, p));

function startRound(state) {
  state.round += 1;
  state.dealer = (state.dealer + 1) % state.order.length;
  state.seats = Object.fromEntries(state.order.map((p) => [p, { nums: [], mods: [], second: null, status: 'in', flip7: false }]));
  state.phase = 'deal';
  state.flip7 = null;
  state.queue = [];
  state.pending = null;
  state.seqs = {};
  state.turn = null;
  state.afterTurn = null;
  state.dealNext = 1; // offset from the dealer of the next player to be dealt to
  state.last = null;
  say(state, `Round ${state.round} — ${nameOf(state, state.order[state.dealer])} deals.`);
  run(state);
}

function takeCard(state) {
  if (!state.deck.length) {
    if (!state.discard.length) return null;
    state.deck = shuffle(state.discard);
    state.discard = [];
    say(state, '🔄 The deck ran out — the thrown-away cards are shuffled into a new deck.');
  }
  return state.deck.pop();
}

// ---------- the task queue: cards being handed out, one at a time ----------
function run(state) {
  for (let guard = 0; guard < 500; guard++) {
    if (state.phase === 'roundEnd' || state.finished) return;
    if (state.pending) return;
    if (state.flip7) return endRound(state);
    if (state.queue.length) { exec(state, state.queue.shift()); continue; }
    if (!activePlayers(state).length) return endRound(state);
    if (state.phase === 'deal') {
      if (state.dealNext > state.order.length) { state.phase = 'play'; state.turn = nextActive(state, state.dealer); continue; }
      const pid = state.order[(state.dealer + state.dealNext) % state.order.length];
      state.dealNext += 1;
      if (active(state, pid)) state.queue.push({ t: 'card', pid, seq: null });
      continue;
    }
    // play: once a player's hit (and anything it set off) is dealt with, the turn moves on
    if (state.afterTurn != null) {
      const from = state.order.indexOf(state.afterTurn);
      state.afterTurn = null;
      state.turn = nextActive(state, from < 0 ? 0 : from);
      if (!state.turn) return endRound(state);
      continue;
    }
    if (!active(state, state.turn)) { state.turn = nextActive(state, Math.max(0, state.order.indexOf(state.turn))); if (!state.turn) return endRound(state); }
    return;
  }
}
function nextActive(state, fromIdx) {
  const n = state.order.length;
  for (let k = 1; k <= n; k++) {
    const p = state.order[(fromIdx + k) % n];
    if (active(state, p)) return p;
  }
  return null;
}

function exec(state, task) {
  const s = seat(state, task.pid);
  if (task.t === 'endFlip') {
    const seq = state.seqs[task.seq];
    delete state.seqs[task.seq];
    if (!seq || !active(state, task.pid)) { if (seq) state.discard.push(...seq.held); return; }
    // Freeze / Flip Three turned up during the three cards are dealt with now, in order
    state.queue.unshift(...seq.held.map((card) => ({ t: 'act', pid: task.pid, card })));
    return;
  }
  if (task.t === 'act') {
    if (!active(state, task.pid)) { state.discard.push(task.card); return; }
    state.pending = { by: task.pid, card: task.card, kind: task.card.value, options: activePlayers(state) };
    return;
  }
  // t === 'card': hand the next card to this player
  if (!active(state, task.pid)) return;
  const card = takeCard(state);
  if (!card) { say(state, 'No cards left to draw!'); s.status = 'stayed'; return; }
  const who = nameOf(state, task.pid);
  state.last = { pid: task.pid, card, n: (state.last ? state.last.n : 0) + 1 };
  if (card.kind === 'num') {
    if (s.nums.some((c) => c.value === card.value)) {
      if (s.second) {
        state.discard.push(card, s.second);
        s.second = null;
        state.last.what = 'saved';
        say(state, `😅 ${who} drew a second ${card.value} — Second Chance saves them!`);
        // Using a Second Chance ends a normal turn (inside Flip Three, the rest still come)
        return;
      }
      s.nums.push(card);
      s.status = 'bust';
      state.last.what = 'bust';
      say(state, `💥 ${who} drew another ${card.value} and busts!`);
      // Cancel anything still coming to them
      dropTasks(state, task.pid);
      for (const [id, seq] of Object.entries(state.seqs)) if (seq.pid === task.pid) { state.discard.push(...seq.held); delete state.seqs[id]; }
      return;
    }
    s.nums.push(card);
    if (s.nums.length >= 7) {
      s.flip7 = true;
      s.status = 'stayed';
      state.flip7 = task.pid;
      state.last.what = 'flip7';
      say(state, `🎉 ${who} FLIPS 7! +15 bonus, and the round ends.`);
    } else say(state, `${who} drew a ${card.value}.`);
    return;
  }
  if (card.kind === 'plus' || card.kind === 'times') {
    s.mods.push(card);
    say(state, `${who} drew ${cardText(card)}.`);
    return;
  }
  // An action card
  if (card.value === 'second') {
    if (!s.second) { s.second = card; say(state, `🛟 ${who} drew a Second Chance and keeps it.`); return; }
    const others = activePlayers(state).filter((p) => p !== task.pid && !seat(state, p).second);
    if (!others.length) { state.discard.push(card); say(state, `${who} drew another Second Chance — nobody can take it, so it's thrown away.`); return; }
    say(state, `🛟 ${who} drew another Second Chance and must give it away.`);
    state.pending = { by: task.pid, card, kind: 'second', options: others };
    return;
  }
  say(state, `${card.value === 'freeze' ? '🧊' : '🔁'} ${who} drew ${ACTION_NAME[card.value]}!`);
  if (task.seq != null && state.seqs[task.seq]) { state.seqs[task.seq].held.push(card); return; }
  state.pending = { by: task.pid, card, kind: card.value, options: activePlayers(state) };
}

// Forget what was still coming to a player (any action card waiting for them is thrown away)
function dropTasks(state, pid) {
  for (const t of state.queue) if (t.pid === pid && t.card) state.discard.push(t.card);
  state.queue = state.queue.filter((t) => t.pid !== pid);
}

function applyTarget(state, to) {
  const P = state.pending;
  state.pending = null;
  const who = nameOf(state, P.by);
  const them = to === P.by ? 'themself' : nameOf(state, to);
  if (P.kind === 'second') {
    seat(state, to).second = P.card;
    say(state, `🛟 ${who} gives the Second Chance to ${nameOf(state, to)}.`);
  } else if (P.kind === 'freeze') {
    seat(state, to).status = 'frozen';
    state.discard.push(P.card);
    say(state, `🧊 ${who} freezes ${them}. ${to === P.by ? 'They bank' : `${nameOf(state, to)} banks`} ${roundScore(seat(state, to))} points.`);
  } else if (P.kind === 'flip3') {
    state.discard.push(P.card);
    const id = ++state.seqN;
    state.seqs[id] = { pid: to, held: [] };
    say(state, `🔁 ${who} makes ${them} flip three cards!`);
    state.queue.unshift({ t: 'card', pid: to, seq: id }, { t: 'card', pid: to, seq: id }, { t: 'card', pid: to, seq: id }, { t: 'endFlip', pid: to, seq: id });
  }
}

function roundScore(s) {
  if (s.status === 'bust') return 0;
  let n = s.nums.reduce((a, c) => a + c.value, 0);
  if (s.mods.some((m) => m.kind === 'times')) n *= 2;
  n += s.mods.filter((m) => m.kind === 'plus').reduce((a, m) => a + m.value, 0);
  if (s.flip7) n += 15;
  return n;
}

function endRound(state) {
  state.phase = 'roundEnd';
  state.turn = null;
  if (state.pending) state.discard.push(state.pending.card);
  state.pending = null;
  for (const t of state.queue) if (t.card) state.discard.push(t.card);
  state.queue = [];
  for (const seq of Object.values(state.seqs)) state.discard.push(...seq.held);
  state.seqs = {};
  const scores = {};
  for (const p of state.order) {
    const s = state.seats[p];
    scores[p] = roundScore(s);
    state.totals[p] += scores[p];
  }
  state.history.push({ round: state.round, scores, flip7: state.flip7 });
  const best = Math.max(...state.order.map((p) => scores[p]));
  say(state, `Round ${state.round} over. ${state.order.filter((p) => scores[p] === best && best > 0).map((p) => nameOf(state, p)).join(' & ') || 'Nobody'} scored the most (${best}).`);
  const top = Math.max(...state.order.map((p) => state.totals[p]));
  if (top >= state.opts.target) {
    state.finished = true;
    state.phase = 'finished';
    state.winners = state.order.filter((p) => state.totals[p] === top);
    say(state, `🏆 ${state.winners.map((p) => nameOf(state, p)).join(' & ')} win${state.winners.length > 1 ? '' : 's'} with ${top} points!`);
  }
}

function handle(state, pid, action) {
  if (!state.order.includes(pid)) return { error: "You're not in this game." };
  if (state.finished) return { error: 'The game is over.' };
  const a = action || {};
  switch (a.type) {
    case 'hit':
    case 'stay': {
      if (state.phase !== 'play' || state.pending || state.queue.length) return { error: 'Wait a moment.' };
      if (state.turn !== pid) return { error: "It's not your turn." };
      const s = seat(state, pid);
      if (a.type === 'stay') {
        s.status = 'stayed';
        say(state, `✋ ${nameOf(state, pid)} stays with ${roundScore(s)} points.`);
      } else state.queue.push({ t: 'card', pid, seq: null });
      state.afterTurn = pid;
      run(state);
      return { ok: true };
    }
    case 'target': {
      const P = state.pending;
      if (!P) return { error: 'Nothing to choose.' };
      if (P.by !== pid) return { error: `Waiting for ${nameOf(state, P.by)} to choose.` };
      if (!P.options.includes(a.to)) return { error: 'Pick a player who is still in the round.' };
      applyTarget(state, a.to);
      run(state);
      return { ok: true };
    }
    case 'next': {
      if (state.phase !== 'roundEnd') return { error: 'The round is still going.' };
      for (const s of Object.values(state.seats)) state.discard.push(...s.nums, ...s.mods, ...(s.second ? [s.second] : []));
      for (const s of Object.values(state.seats)) { s.nums = []; s.mods = []; s.second = null; }
      startRound(state);
      return { ok: true };
    }
    default:
      return { error: 'Unknown action.' };
  }
}

function removePlayer(state, pid) {
  const i = state.order.indexOf(pid);
  if (i < 0) return;
  const wasTurn = state.turn === pid;
  const s = state.seats[pid];
  if (s) state.discard.push(...s.nums, ...s.mods, ...(s.second ? [s.second] : []));
  state.order.splice(i, 1);
  delete state.seats[pid];
  delete state.totals[pid];
  dropTasks(state, pid);
  for (const [id, seq] of Object.entries(state.seqs)) if (seq.pid === pid) { state.discard.push(...seq.held); delete state.seqs[id]; }
  if (state.order.length < 1) { state.finished = true; state.phase = 'finished'; state.winners = []; return; }
  if (state.dealer >= state.order.length) state.dealer = 0;
  if (state.pending) {
    if (state.pending.by === pid) { state.discard.push(state.pending.card); state.pending = null; }
    else state.pending.options = state.pending.options.filter((p) => p !== pid);
    if (state.pending && !state.pending.options.length) { state.discard.push(state.pending.card); state.pending = null; }
  }
  if (state.phase === 'roundEnd') return;
  if (state.afterTurn === pid) state.afterTurn = null;
  if (wasTurn) { state.turn = null; const p = state.order[(i - 1 + state.order.length) % state.order.length]; state.afterTurn = p; }
  run(state);
}

function view(state, pid) {
  const P = state.pending;
  return {
    type: 'flip7',
    order: state.order,
    opts: state.opts,
    round: state.round,
    phase: state.phase,
    dealer: state.order[state.dealer],
    turn: state.turn,
    myTurn: state.phase === 'play' && state.turn === pid && !P && !state.queue.length,
    pending: P ? { by: P.by, kind: P.kind, options: P.options } : null,
    mustChoose: !!(P && P.by === pid),
    seats: Object.fromEntries(state.order.map((p) => {
      const s = state.seats[p];
      return [p, { nums: s.nums.map((c) => c.value), mods: s.mods.map(cardText), second: !!s.second, status: s.status, flip7: s.flip7, score: roundScore(s) }];
    })),
    totals: state.totals,
    target: state.opts.target,
    deckCount: state.deck.length,
    discardCount: state.discard.length,
    last: state.last ? { pid: state.last.pid, text: cardText(state.last.card), kind: state.last.card.kind, value: state.last.card.value, what: state.last.what || null, n: state.last.n } : null,
    history: state.history.slice(-10),
    log: state.log.slice(-12),
    finished: state.finished,
    winners: state.winners,
    // What's still out there, for working out the odds of busting
    unseen: unseenCounts(state),
  };
}
// What's left in the deck (number cards by value, and the total) — what a careful card
// counter at the table would know
// (When the deck has just run out, the next card comes from the thrown-away cards, reshuffled.)
function unseenCounts(state) {
  const pile = state.deck.length ? state.deck : state.discard;
  const c = { total: pile.length };
  for (let v = 0; v <= 12; v++) c[v] = 0;
  for (const card of pile) if (card.kind === 'num') c[card.value] += 1;
  return c;
}

// "With a Vengeance" (and its Brutal Mode) lives in flip7v.js; the Version option picks it.
const V = require('./flip7v');
const isV = (state) => !!(state && state.variant);
module.exports = {
  meta,
  create: (ids, options = {}) => (['vengeance', 'brutal'].includes(options.version) ? V.create(ids, options) : create(ids, options)),
  handle: (state, pid, action) => (isV(state) ? V.handle(state, pid, action) : handle(state, pid, action)),
  view: (state, pid) => (isV(state) ? V.view(state, pid) : view(state, pid)),
  removePlayer: (state, pid) => (isV(state) ? V.removePlayer(state, pid) : removePlayer(state, pid)),
  roundScore, newDeck, _startRound: startRound,
  classic: { create, handle, view, removePlayer },
};
