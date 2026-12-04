// Wahoo (Aggravation) — server-authoritative rules.
//
// Board: a ring of 14 holes per seat (4-seat board for 2–4 players, 6-seat board for 5–6).
// Each player has a base, a start hole on the ring, and a home stretch that branches off
// the ring just before their start hole.
//
// House rules (Leon's family):
// - One die. Roll a 1 or a 6 to bring a marble out onto your start hole.
// - Rolling a 6 gives you another roll.
// - Landing on another player's marble sends it back to their base.
// - You can never land on your own marble. Whether you may *pass* your own marbles is a host option.
// - Getting home takes an exact roll.
// - Host options:
//     shortcuts: 'none' | 'center' | 'stars'
//       center: land exactly on the center hole by going one step in from any star (corner) hole;
//               leave the center with a 1, which puts you on your own star (the last one before home).
//       stars:  center hole, plus: starting a move on a star hole, you can hop star to star
//               (one pip per hop, never past your own star) and keep moving from there.
//     passing:  'noPassOwn' (you can't jump your own marbles) | 'passAny'
//     marbles:  4 or 5 per player
// - First player with every marble home wins.

const SEG = 14;
const STAR = 7; // offset of the star hole inside each 14-hole segment

const meta = {
  id: 'wahoo',
  name: 'Wahoo',
  minPlayers: 2,
  maxPlayers: 6,
  defaultOptions: { shortcuts: 'center', passing: 'noPassOwn', marbles: 4 },
};

function seatLayout(n) {
  if (n === 2) return { size: 4, seats: [0, 2] };
  if (n <= 4) return { size: 4, seats: [0, 1, 2, 3].slice(0, n) };
  if (n === 5) return { size: 6, seats: [0, 1, 2, 3, 4] };
  return { size: 6, seats: [0, 1, 2, 3, 4, 5] };
}

function create(playerIds, options = {}) {
  const opts = { ...meta.defaultOptions, ...options };
  if (!['none', 'center', 'stars'].includes(opts.shortcuts)) opts.shortcuts = 'center';
  if (!['noPassOwn', 'passAny'].includes(opts.passing)) opts.passing = 'noPassOwn';
  opts.marbles = parseInt(opts.marbles, 10) === 5 ? 5 : 4;
  const order = [...playerIds];
  const { size, seats } = seatLayout(order.length);
  const seatOf = {};
  const marbles = {};
  order.forEach((id, k) => {
    seatOf[id] = seats[k];
    marbles[id] = Array.from({ length: opts.marbles }, () => ({ zone: 'base' }));
  });
  return {
    type: 'wahoo',
    order,
    opts,
    size,
    T: size * SEG,
    M: opts.marbles,
    seatOf,
    marbles,
    turn: 0,
    phase: 'roll',
    die: null,
    rollId: 0,
    moves: [],
    log: [],
    lastMove: null,
    finished: false,
    winners: null,
  };
}

// ---------- geometry ----------
const entry = (seat) => seat * SEG;
const isStar = (i) => i % SEG === STAR;

function rel(state, seat, i) {
  return (((i - entry(seat)) % state.T) + state.T) % state.T;
}

function key(state, pid, pos) {
  switch (pos.zone) {
    case 'base': return 'b';
    case 'track': return `t${pos.i}`;
    case 'home': return `h${state.seatOf[pid]}_${pos.j}`;
    case 'center': return 'c';
    default: return '?';
  }
}

function ownStar(state, seat) {
  return (((entry(seat) - SEG + STAR) % state.T) + state.T) % state.T;
}

// Who is sitting on each shared hole (track + center). Home holes are private.
function occupancy(state) {
  const occ = new Map();
  for (const pid of state.order) {
    state.marbles[pid].forEach((m, k) => {
      if (m.zone === 'track' || m.zone === 'center' || m.zone === 'home') occ.set(key(state, pid, m), { pid, k });
    });
  }
  return occ;
}

// Walk `steps` holes forward along the normal route. Returns the holes visited, or null if it overshoots home.
function walk(state, seat, pos, steps) {
  const out = [];
  let cur = pos;
  for (let s = 0; s < steps; s++) {
    if (cur.zone === 'track') {
      if (rel(state, seat, cur.i) === state.T - 1) cur = { zone: 'home', j: 0 };
      else cur = { zone: 'track', i: (cur.i + 1) % state.T };
    } else if (cur.zone === 'home') {
      if (cur.j + 1 >= state.M) return null;
      cur = { zone: 'home', j: cur.j + 1 };
    } else return null;
    out.push(cur);
  }
  return out;
}

function legalMoves(state, pid, d) {
  const seat = state.seatOf[pid];
  const occ = occupancy(state);
  const noPassOwn = state.opts.passing === 'noPassOwn';
  const moves = [];
  const seen = new Set();

  const tryAdd = (k, path, via) => {
    if (!path || path.length === 0) return;
    const keys = path.map((p) => key(state, pid, p));
    const dest = path[path.length - 1];
    const destKey = keys[keys.length - 1];
    if (noPassOwn) {
      for (const kk of keys.slice(0, -1)) {
        const o = occ.get(kk);
        if (o && o.pid === pid) return;
      }
    }
    const o = occ.get(destKey);
    if (o && o.pid === pid) return;
    const id = `${k}:${destKey}`;
    if (seen.has(id)) return;
    seen.add(id);
    moves.push({ k, to: dest, toKey: destKey, from: key(state, pid, state.marbles[pid][k]), path: keys, capture: o ? o.pid : null, captureK: o ? o.k : null, via });
  };

  let baseDone = false;
  state.marbles[pid].forEach((m, k) => {
    if (m.zone === 'base') {
      if (baseDone) return; // all base marbles are alike
      baseDone = true;
      if (d === 1 || d === 6) tryAdd(k, [{ zone: 'track', i: entry(seat) }], 'out');
      return;
    }
    if (m.zone === 'center') {
      if (d === 1) tryAdd(k, [{ zone: 'track', i: ownStar(state, seat) }], 'center-exit');
      return;
    }
    // normal route
    tryAdd(k, walk(state, seat, m, d), 'walk');
    if (m.zone !== 'track' || state.opts.shortcuts === 'none') return;

    // into the center: reach a star hole with exactly one pip left
    const full = walk(state, seat, m, d - 1) || [];
    const atStar = d === 1 ? m : full[full.length - 1];
    if (atStar && atStar.zone === 'track' && isStar(atStar.i) && full.length === d - 1) {
      tryAdd(k, [...full, { zone: 'center' }], 'center');
    }

    // star hops
    if (state.opts.shortcuts === 'stars' && isStar(m.i)) {
      const r0 = rel(state, seat, m.i);
      const lastStarRel = state.T - SEG + STAR;
      const hops = [];
      for (let h = 1; h <= d; h++) {
        const r = r0 + SEG * h;
        if (r > lastStarRel) break;
        const star = { zone: 'track', i: (entry(seat) + r) % state.T };
        hops.push(star);
        const rest = d - h === 0 ? [] : walk(state, seat, star, d - h);
        if (rest) tryAdd(k, [...hops, ...rest], 'stars');
      }
    }
  });
  return moves;
}

function nameOf(state, pid) {
  return (state.names && state.names[pid]) || 'Someone';
}

function say(state, text) {
  state.log.push(text);
  if (state.log.length > 6) state.log.shift();
}

function nextTurn(state) {
  state.turn = (state.turn + 1) % state.order.length;
  state.phase = 'roll';
  state.moves = [];
}

function homeCount(state, pid) {
  return state.marbles[pid].filter((m) => m.zone === 'home').length;
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  if (state.order[state.turn] !== pid) return { error: "It's not your turn." };
  const who = nameOf(state, pid);

  switch (action.type) {
    case 'roll': {
      if (state.phase !== 'roll') return { error: 'Move a marble first.' };
      const d = 1 + Math.floor(Math.random() * 6);
      state.die = d;
      state.rollId += 1;
      state.moves = legalMoves(state, pid, d);
      if (state.moves.length === 0) {
        if (d === 6) {
          say(state, `${who} rolled a 6 but can't move — roll again.`);
          state.phase = 'roll';
        } else {
          say(state, `${who} rolled a ${d} — no moves.`);
          nextTurn(state);
        }
        return { ok: true, noMoves: true };
      }
      state.phase = 'move';
      return { ok: true };
    }

    case 'move': {
      if (state.phase !== 'move') return { error: 'Roll first.' };
      const mv = state.moves.find((m) => m.k === action.k && m.toKey === action.to);
      if (!mv) return { error: "That marble can't go there." };
      if (mv.capture) {
        state.marbles[mv.capture][mv.captureK] = { zone: 'base' };
      }
      state.marbles[pid][mv.k] = mv.to;
      state.lastMove = { pid, from: mv.from, path: mv.path, capture: mv.capture };
      const d = state.die;
      let msg;
      if (mv.via === 'out') msg = `${who} rolled a ${d} and brought a marble out.`;
      else if (mv.via === 'center') msg = `${who} rolled a ${d} and dropped into the center!`;
      else if (mv.via === 'center-exit') msg = `${who} rolled a 1 and left the center.`;
      else if (mv.via === 'stars') msg = `${who} rolled a ${d} and hopped the star holes.`;
      else if (mv.to.zone === 'home') msg = `${who} rolled a ${d} and moved a marble home.`;
      else msg = `${who} rolled a ${d}.`;
      if (mv.capture) msg += ` Wahoo! ${nameOf(state, mv.capture)}'s marble goes back to base.`;
      if (homeCount(state, pid) === state.M) {
        say(state, `${msg} ${who} got every marble home and wins!`);
        state.finished = true;
        state.winners = [pid];
        state.phase = 'finished';
        return { ok: true };
      }
      if (d === 6) {
        say(state, `${msg} Rolled a 6 — roll again!`);
        state.phase = 'roll';
        state.moves = [];
      } else {
        say(state, msg);
        nextTurn(state);
      }
      return { ok: true };
    }

    default:
      return { error: 'Unknown action.' };
  }
}

function view(state, pid) {
  const marbles = {};
  for (const id of state.order) marbles[id] = state.marbles[id].map((m) => key(state, id, m));
  const current = state.finished ? null : state.order[state.turn];
  const home = {};
  for (const id of state.order) home[id] = homeCount(state, id);
  return {
    type: 'wahoo',
    order: state.order,
    seatOf: state.seatOf,
    size: state.size,
    T: state.T,
    M: state.M,
    seg: SEG,
    star: STAR,
    opts: state.opts,
    marbles,
    home,
    current,
    myTurn: current === pid,
    phase: state.phase,
    die: state.die,
    rollId: state.rollId,
    moves: current === pid && state.phase === 'move'
      ? state.moves.map((m) => ({ k: m.k, from: m.from, to: m.toKey, path: m.path, capture: m.capture, via: m.via }))
      : [],
    log: state.log,
    lastMove: state.lastMove,
    finished: state.finished,
    aborted: !!state.aborted,
    winners: state.winners,
  };
}

function removePlayer(state, pid) {
  const idx = state.order.indexOf(pid);
  if (idx < 0) return;
  const wasTurn = idx === state.turn;
  state.order.splice(idx, 1);
  delete state.marbles[pid];
  if (state.order.length < 2) {
    state.finished = true;
    state.aborted = true;
    state.phase = 'finished';
    state.winners = [...state.order];
    return;
  }
  if (idx < state.turn) state.turn -= 1;
  state.turn %= state.order.length;
  if (wasTurn) { state.phase = 'roll'; state.moves = []; }
}

module.exports = { meta, create, handle, view, removePlayer, legalMoves, walk };
