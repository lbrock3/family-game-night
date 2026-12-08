// Mexican Train dominoes. 2–8 players, a double-12 set (91 tiles).
// - Each round starts from an "engine" double in the middle: 12-12 in round 1, then 11-11, …
//   The host picks the length: 13 rounds (12 down to 0), 7 rounds (12 down to 6) or 4 rounds.
// - Tiles each: 15 with 2–4 players, 12 with 5–6, 10 with 7–8. The rest is the boneyard.
// - Everyone has their own train, plus the shared Mexican Train. Every train starts from the
//   engine's number.
// - On your turn, play one tile whose end matches: on your own train, on the Mexican Train,
//   or on anyone's train that is open (has a 🚂 marker).
// - Can't play? Draw one tile. If it fits, you may play it; otherwise pass, and your train
//   opens to everyone until you play on it again.
// - Play a double and you go again. A double must be covered before anyone plays anywhere
//   else — if you can't cover it, draw; if you still can't, pass and your train opens, and the
//   next player has to try.
// - The round ends when someone plays their last tile, or when nobody can play and the
//   boneyard is empty. Everyone adds up the dots left in their hand. Lowest total wins.
const { shuffle } = require('./rng');

const meta = {
  id: 'mexicantrain',
  name: 'Mexican Train',
  minPlayers: 2,
  maxPlayers: 8,
  defaultOptions: { rounds: 13 },
};
const ROUND_CHOICES = [13, 7, 4];
const MAX = 12;
const MEX = 'mexican';
const tileId = (t) => `${Math.min(t[0], t[1])}-${Math.max(t[0], t[1])}`;
const pips = (t) => t[0] + t[1];
const isDouble = (t) => t[0] === t[1];
const handSize = (n) => (n <= 4 ? 15 : n <= 6 ? 12 : 10);

function create(playerIds, options = {}) {
  const rounds = ROUND_CHOICES.includes(Number(options.rounds)) ? Number(options.rounds) : meta.defaultOptions.rounds;
  const state = {
    type: 'mexicantrain',
    order: [...playerIds],
    opts: { rounds },
    round: 0,
    scores: Object.fromEntries(playerIds.map((id) => [id, 0])),
    history: [],
    finished: false,
  };
  deal(state);
  return state;
}

const nameOf = (state, pid) => (state.names && state.names[pid]) || 'Someone';
const say = (state, text) => { state.log.push(text); if (state.log.length > 30) state.log.shift(); };

function deal(state) {
  state.round += 1;
  state.engine = MAX - (state.round - 1);
  const tiles = [];
  for (let a = 0; a <= MAX; a++) for (let b = a; b <= MAX; b++) if (!(a === state.engine && b === state.engine)) tiles.push([a, b]);
  shuffle(tiles);
  const n = state.order.length;
  const k = handSize(n);
  state.hands = {};
  for (const id of state.order) state.hands[id] = sortHand(tiles.splice(0, k));
  state.boneyard = tiles;
  state.trains = {};
  for (const id of state.order) state.trains[id] = { tiles: [], open: false };
  state.trains[MEX] = { tiles: [], open: true };
  state.pending = null; // an uncovered double: { train, value, by }
  state.drew = false;
  state.stuck = 0; // passes in a row with an empty boneyard
  state.lastPlay = null;
  state.log = [];
  state.turn = (state.round - 1) % n;
  state.phase = 'playing';
  say(state, `Round ${state.round}: the engine is ${state.engine}-${state.engine}.`);
}

function sortHand(h) {
  return h.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
}

function endOf(state, key) {
  const t = state.trains[key];
  return t.tiles.length ? t.tiles[t.tiles.length - 1][1] : state.engine;
}

// Every legal play for this player right now: [{ tile: '3-7', train }]
function movesFor(state, pid) {
  const hand = state.hands[pid];
  if (!hand) return [];
  const targets = state.pending
    ? [state.pending.train]
    : Object.keys(state.trains).filter((key) => key === pid || key === MEX || state.trains[key].open);
  const out = [];
  for (const key of targets) {
    if (!state.trains[key]) continue;
    const end = endOf(state, key);
    for (const t of hand) if (t[0] === end || t[1] === end) out.push({ tile: tileId(t), train: key });
  }
  return out;
}

function nextTurn(state) {
  state.turn = (state.turn + 1) % state.order.length;
  state.drew = false;
}

function endRound(state, outPid) {
  const pts = {};
  for (const id of state.order) {
    pts[id] = state.hands[id].reduce((s, t) => s + pips(t), 0);
    state.scores[id] += pts[id];
  }
  state.history.push({ round: state.round, engine: state.engine, out: outPid || null, pts, totals: { ...state.scores } });
  state.pending = null;
  if (state.round >= state.opts.rounds) {
    state.finished = true;
    state.phase = 'finished';
    const best = Math.min(...state.order.map((id) => state.scores[id]));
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

  if (a.type === 'next') {
    if (state.phase !== 'roundEnd') return { error: 'The round is still going.' };
    deal(state);
    return { ok: true };
  }
  if (state.phase !== 'playing') return { error: 'Wait for the next round.' };
  if (state.turn !== me) return { error: "It's not your turn." };
  const hand = state.hands[pid];

  switch (a.type) {
    case 'play': {
      const key = typeof a.train === 'string' ? a.train : '';
      const idx = hand.findIndex((t) => tileId(t) === a.tile);
      if (idx < 0) return { error: "That tile isn't in your hand." };
      if (!state.trains[key]) return { error: 'Pick a train.' };
      if (!movesFor(state, pid).some((m) => m.tile === a.tile && m.train === key)) {
        if (state.pending) return { error: `The ${state.pending.value}-${state.pending.value} double has to be covered first.` };
        if (key !== pid && key !== MEX && !state.trains[key].open) return { error: "That train isn't open." };
        return { error: "That tile doesn't match the end of the train." };
      }
      const t = hand.splice(idx, 1)[0];
      const end = endOf(state, key);
      const placed = t[0] === end ? [t[0], t[1]] : [t[1], t[0]];
      state.trains[key].tiles.push(placed);
      if (key === pid) state.trains[pid].open = false;
      state.lastPlay = { pid, train: key, tile: tileId(t) };
      state.stuck = 0;
      if (state.pending && state.pending.train === key) state.pending = null;
      const where = key === MEX ? 'the Mexican Train' : key === pid ? 'their own train' : `${nameOf(state, key)}'s train`;
      say(state, `${nameOf(state, pid)} played ${t[0]}-${t[1]} on ${where}.`);
      if (!hand.length) {
        say(state, `${nameOf(state, pid)} played their last tile!`);
        endRound(state, pid);
        return { ok: true };
      }
      if (isDouble(t)) {
        // A double: cover it next (this player goes again).
        state.pending = { train: key, value: t[0], by: pid };
        state.drew = false;
        return { ok: true };
      }
      nextTurn(state);
      return { ok: true };
    }

    case 'draw': {
      if (state.drew) return { error: "You've already drawn this turn." };
      if (!state.boneyard.length) return { error: 'The boneyard is empty.' };
      if (movesFor(state, pid).length) return { error: 'You have a tile you can play.' };
      const t = state.boneyard.pop();
      hand.push(t);
      sortHand(hand);
      state.drew = true;
      state.drawn = tileId(t);
      say(state, `${nameOf(state, pid)} drew a tile.`);
      return { ok: true };
    }

    case 'pass': {
      if (movesFor(state, pid).length) return { error: 'You have a tile you can play.' };
      if (!state.drew && state.boneyard.length) return { error: 'Draw a tile first.' };
      if (!state.trains[pid].open) say(state, `${nameOf(state, pid)} couldn't play — their train is open.`);
      else say(state, `${nameOf(state, pid)} passed.`);
      state.trains[pid].open = true;
      if (!state.boneyard.length) state.stuck += 1;
      if (state.stuck >= state.order.length) {
        say(state, 'Nobody can play — the round is over.');
        endRound(state, null);
        return { ok: true };
      }
      nextTurn(state);
      return { ok: true };
    }

    default:
      return { error: 'Unknown action.' };
  }
}

function removePlayer(state, pid) {
  const idx = state.order.indexOf(pid);
  if (idx < 0) return;
  state.order.splice(idx, 1);
  delete state.hands[pid];
  delete state.scores[pid];
  // Their train stays on the table, open to everyone.
  if (state.trains && state.trains[pid]) {
    state.trains[`gone:${pid}`] = { ...state.trains[pid], open: true, gone: nameOf(state, pid) };
    delete state.trains[pid];
    if (state.pending && state.pending.train === pid) state.pending.train = `gone:${pid}`;
  }
  if (state.order.length < meta.minPlayers) {
    state.finished = true;
    state.aborted = true;
    state.phase = 'finished';
    state.winners = [...state.order];
    return;
  }
  if (idx < state.turn) state.turn -= 1;
  else if (idx === state.turn) state.drew = false;
  if (state.turn >= state.order.length) state.turn = 0;
  state.stuck = 0;
}

function view(state, pid) {
  const playing = state.phase === 'playing';
  const current = playing ? state.order[state.turn] : null;
  const mine = state.order.includes(pid) ? state.hands[pid] : null;
  const myTurn = !!current && current === pid;
  const moves = myTurn ? movesFor(state, pid) : [];
  const trainView = (key) => ({ key, owner: state.trains[key].gone ? null : key === MEX ? null : key, gone: state.trains[key].gone || null,
    tiles: state.trains[key].tiles, end: endOf(state, key), open: state.trains[key].open });
  return {
    type: 'mexicantrain',
    order: state.order,
    opts: state.opts,
    round: state.round,
    engine: state.engine,
    phase: state.phase,
    trains: [...state.order.map(trainView), ...Object.keys(state.trains).filter((k) => k.startsWith('gone:')).map(trainView), trainView(MEX)],
    handCounts: Object.fromEntries(state.order.map((id) => [id, state.hands[id].length])),
    handPips: state.phase !== 'playing' ? Object.fromEntries(state.order.map((id) => [id, state.hands[id].reduce((s, t) => s + pips(t), 0)])) : null,
    revealed: state.phase !== 'playing' ? Object.fromEntries(state.order.map((id) => [id, state.hands[id]])) : null,
    myTiles: mine,
    moves,
    canDraw: myTurn && !moves.length && !state.drew && state.boneyard.length > 0,
    canPass: myTurn && !moves.length && (state.drew || !state.boneyard.length),
    drawn: myTurn && state.drew ? state.drawn : null,
    current,
    myTurn,
    pending: state.pending,
    boneyard: state.boneyard.length,
    lastPlay: state.lastPlay,
    log: state.log.slice(-6),
    scores: state.scores,
    history: state.history,
    finished: state.finished,
    aborted: !!state.aborted,
    winners: state.finished ? state.winners : null,
  };
}

module.exports = { meta, create, handle, view, removePlayer, movesFor, tileId, MEX };
