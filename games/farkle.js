// Farkle. 2–8 players, six dice.
// - On your turn roll all six dice. Set aside at least one scoring die, then either roll the
//   dice that are left or bank your points for the turn.
// - Roll with nothing that scores and you FARKLE: you lose the points from this turn.
// - If every die has scored ("hot dice"), you may roll all six again.
// - Scoring (only dice from the same roll count together):
//     single 1 = 100, single 5 = 50
//     three of a kind = 100 × the number (three 1s = 1000)
//     four of a kind = 1000, five of a kind = 2000, six of a kind = 3000
//     1-2-3-4-5-6 straight = 1500, three pairs = 1500, four of a kind + a pair = 1500,
//     two sets of three = 2500
// - Host options: the target (5,000 or 10,000) and whether you need 500 in one turn to get
//   on the board. When someone reaches the target, everyone else gets one last turn.
//   Highest score wins.
const { rollDie } = require('./rng');

const meta = {
  id: 'farkle',
  name: 'Farkle',
  minPlayers: 2,
  maxPlayers: 8,
  defaultOptions: { target: 10000, opening: 500 },
};
const TARGETS = [5000, 10000];

// Points for exactly these dice (every die must score), or null if some don't.
function scoreDice(values) {
  if (!values.length) return null;
  const c = [0, 0, 0, 0, 0, 0, 0];
  for (const v of values) c[v] += 1;
  let best = null;
  if (values.length === 6) {
    const counts = c.slice(1).filter((n) => n > 0).sort((a, b) => b - a);
    if (counts.length === 6) best = 1500; // straight
    else if (counts.length === 3 && counts.every((n) => n === 2)) best = 1500; // three pairs
    else if (counts.length === 2 && counts[0] === 4 && counts[1] === 2) best = 1500; // 4 + pair
    else if (counts.length === 2 && counts[0] === 3) best = 2500; // two triplets
  }
  let total = 0;
  for (let f = 1; f <= 6; f++) {
    const n = c[f];
    if (!n) continue;
    let face = null;
    // Try every "k of a kind" plus leftover singles (only 1s and 5s score alone).
    for (let k = 0; k <= n; k++) {
      if (k > 0 && k < 3) continue;
      const left = n - k;
      if (left && f !== 1 && f !== 5) continue;
      const kind = k === 0 ? 0 : k === 3 ? (f === 1 ? 1000 : f * 100) : k === 4 ? 1000 : k === 5 ? 2000 : 3000;
      const singles = left * (f === 1 ? 100 : f === 5 ? 50 : 0);
      face = Math.max(face ?? 0, kind + singles);
    }
    if (face === null) { total = null; break; }
    total += face;
  }
  if (total !== null) best = Math.max(best ?? 0, total);
  return best;
}

// Does this roll have anything that scores?
function canScore(values) {
  const c = [0, 0, 0, 0, 0, 0, 0];
  for (const v of values) c[v] += 1;
  if (c[1] || c[5]) return true;
  if (c.some((n) => n >= 3)) return true;
  return values.length === 6 && scoreDice(values) !== null;
}

function create(playerIds, options = {}) {
  const target = TARGETS.includes(Number(options.target)) ? Number(options.target) : meta.defaultOptions.target;
  const opening = Number(options.opening) === 0 ? 0 : 500;
  const state = {
    type: 'farkle',
    order: [...playerIds],
    opts: { target, opening },
    scores: Object.fromEntries(playerIds.map((id) => [id, 0])),
    farkles: Object.fromEntries(playerIds.map((id) => [id, 0])),
    turn: 0,
    finalFrom: null, // who first reached the target (everyone else gets one more turn)
    finished: false,
    log: [],
    rollId: 0,
  };
  startTurn(state);
  return state;
}

const nameOf = (state, pid) => (state.names && state.names[pid]) || 'Someone';
const say = (state, text) => { state.log.push(text); if (state.log.length > 30) state.log.shift(); };

function startTurn(state) {
  state.phase = 'start';
  state.dice = [];
  state.kept = []; // [{ dice: [..], points }]
  state.turnPoints = 0;
  state.left = 6;
  state.hot = false;
  state.farkled = null;
}

function nextPlayer(state) {
  const n = state.order.length;
  state.turn = (state.turn + 1) % n;
  if (state.finalFrom !== null && state.order[state.turn] === state.finalFrom) {
    finish(state);
    return;
  }
  startTurn(state);
}

function finish(state) {
  state.finished = true;
  state.phase = 'finished';
  const best = Math.max(...state.order.map((id) => state.scores[id]));
  state.winners = state.order.filter((id) => state.scores[id] === best);
}

function roll(state) {
  state.dice = Array.from({ length: state.left }, () => rollDie());
  state.rollId += 1;
  state.hot = false;
  if (!canScore(state.dice)) {
    const pid = state.order[state.turn];
    state.farkled = { pid, lost: state.turnPoints };
    state.farkles[pid] += 1;
    say(state, `${nameOf(state, pid)} FARKLED${state.turnPoints ? ` and lost ${state.turnPoints}` : ''}!`);
    state.phase = 'farkle';
    return { pause: 2200 };
  }
  state.phase = 'choose';
  return {};
}

function resume(state) {
  if (state.phase === 'farkle') nextPlayer(state);
}

// Pick dice from the current roll by index; returns { values, points } or an error string.
function takeDice(state, idx) {
  if (!Array.isArray(idx) || !idx.length) return 'Pick at least one scoring die.';
  const seen = new Set();
  for (const i of idx) {
    if (!Number.isInteger(i) || i < 0 || i >= state.dice.length || seen.has(i)) return 'Pick dice from this roll.';
    seen.add(i);
  }
  const values = idx.map((i) => state.dice[i]);
  const points = scoreDice(values);
  if (points === null) return 'Every die you keep has to score (1s, 5s, three of a kind…).';
  return { values, points };
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  const me = state.order.indexOf(pid);
  if (me < 0) return { error: "You're not in this game." };
  if (state.turn !== me) return { error: "It's not your turn." };
  const a = action || {};

  switch (a.type) {
    case 'roll': {
      if (state.phase === 'start') return { ok: true, ...roll(state) };
      if (state.phase !== 'choose') return { error: 'Wait a moment.' };
      const t = takeDice(state, a.keep);
      if (typeof t === 'string') return { error: t };
      state.turnPoints += t.points;
      state.kept.push({ dice: t.values, points: t.points });
      state.left -= t.values.length;
      if (state.left === 0) {
        state.left = 6;
        say(state, `${nameOf(state, pid)} has HOT DICE — rolling all six again!`);
      }
      return { ok: true, ...roll(state) };
    }

    case 'bank': {
      if (state.phase !== 'choose') return { error: 'Roll first.' };
      const t = takeDice(state, a.keep);
      if (typeof t === 'string') return { error: t };
      const total = state.turnPoints + t.points;
      if (state.scores[pid] === 0 && total < state.opts.opening) {
        return { error: `You need ${state.opts.opening} in one turn to get on the board — keep rolling!` };
      }
      state.scores[pid] += total;
      state.farkles[pid] = 0;
      say(state, `${nameOf(state, pid)} banked ${total}.`);
      if (state.finalFrom === null && state.scores[pid] >= state.opts.target) {
        state.finalFrom = pid;
        say(state, `${nameOf(state, pid)} reached ${state.opts.target}! Everyone else gets one last turn.`);
      }
      nextPlayer(state);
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
  state.order.splice(idx, 1);
  delete state.scores[pid];
  delete state.farkles[pid];
  if (state.order.length < meta.minPlayers) {
    finish(state);
    state.aborted = true;
    return;
  }
  if (state.finalFrom === pid) state.finalFrom = state.order[idx % state.order.length];
  if (idx < state.turn) state.turn -= 1;
  if (state.turn >= state.order.length) state.turn = 0;
  if (wasTurn) {
    if (state.finalFrom !== null && state.order[state.turn] === state.finalFrom) finish(state);
    else startTurn(state);
  }
}

function view(state, pid) {
  const current = state.finished ? null : state.order[state.turn];
  return {
    type: 'farkle',
    order: state.order,
    opts: state.opts,
    phase: state.phase,
    current,
    myTurn: !!current && current === pid,
    dice: state.dice,
    rollId: state.rollId,
    kept: state.kept,
    turnPoints: state.turnPoints,
    left: state.left,
    farkled: state.farkled,
    scores: state.scores,
    farkles: state.farkles,
    finalFrom: state.finalFrom,
    log: state.log.slice(-6),
    finished: state.finished,
    aborted: !!state.aborted,
    winners: state.finished ? state.winners : null,
  };
}

module.exports = { meta, create, handle, view, resume, removePlayer, scoreDice, canScore };
