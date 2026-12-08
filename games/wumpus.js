// Hunt the Wumpus — co-op. 1–6 players (people and bots) explore one cave together.
// The cave has 20 rooms; each has tunnels to 3 others (the classic dodecahedron).
// Hidden in it: the Wumpus, bottomless pits and swarms of super bats. Nobody can see them, but
// in a room next to one you sense it: "I smell a Wumpus", "I feel a draft" (a pit), "I hear
// bats". Everything the team senses goes on the shared map, and anyone can mark rooms
// ("pit?", "Wumpus?", "safe").
// On your turn: move through a tunnel, or shoot one of the team's arrows. An arrow flies through
// up to 5 rooms you name; if a room you name isn't connected to where the arrow is, it goes
// down a random tunnel instead. Hit the Wumpus and the team wins. Miss, and the noise may wake
// it so it moves to another room.
// Walk into a pit or into the Wumpus (if it doesn't run away) and you're knocked out. Bats
// carry you to a random room. With Revive on, a knocked-out player comes back at the cave
// entrance after the team makes some more moves.
// The team loses when everyone is knocked out at once, or the arrows run out.
// Host options:
//   turns:  'order' (take turns) | 'together' (everyone moves whenever they like)
//   revive: 'on' | 'off'
//   level:  'easy'   1 pit, 1 bat swarm, 8 arrows, the Wumpus always runs from you and only
//                    sometimes wakes after a miss, arrows can't hit teammates
//           'normal' the classic game: 2 pits, 2 bat swarms, 5 arrows
//           'hard'   like normal, and the Wumpus also wanders on its own every few moves
const { shuffle, randInt } = require('./rng');

const meta = {
  id: 'wumpus',
  name: 'Hunt the Wumpus',
  minPlayers: 1,
  maxPlayers: 6,
  simultaneous: true,
  defaultOptions: { turns: 'order', revive: 'on', level: 'normal' },
};

// Rooms are numbered 1–20 as in the 1973 original; index 0 is unused.
const CAVE = [null,
  [2, 5, 8], [1, 3, 10], [2, 4, 12], [3, 5, 14], [1, 4, 6],
  [5, 7, 15], [6, 8, 17], [1, 7, 9], [8, 10, 18], [2, 9, 11],
  [10, 12, 19], [3, 11, 13], [12, 14, 20], [4, 13, 15], [6, 14, 16],
  [15, 17, 20], [7, 16, 18], [9, 17, 19], [11, 18, 20], [13, 16, 19]];
const ROOMS = Array.from({ length: 20 }, (_, i) => i + 1);
const adj = (a, b) => !!CAVE[a] && CAVE[a].includes(b);

const LEVELS = {
  easy: { pits: 1, bats: 1, arrows: 8, wake: 0.5, bumpFlee: 1, friendlyFire: false, wander: 0, revive: 4 },
  normal: { pits: 2, bats: 2, arrows: 5, wake: 0.75, bumpFlee: 0.75, friendlyFire: true, wander: 0, revive: 6 },
  hard: { pits: 2, bats: 2, arrows: 5, wake: 0.75, bumpFlee: 0.75, friendlyFire: true, wander: 6, revive: 8 },
};
const L = (state) => LEVELS[state.opts.level] || LEVELS.normal;
const nameOf = (state, pid) => (state.names && state.names[pid]) || 'Someone';

function create(playerIds, options = {}) {
  const opts = {
    turns: options.turns === 'together' ? 'together' : 'order',
    revive: options.revive === 'off' ? 'off' : 'on',
    level: LEVELS[options.level] ? options.level : 'normal',
  };
  const lv = LEVELS[opts.level];
  // Place the hazards, then start the team in a room with nothing in or next to it.
  let hz;
  let start;
  for (let tries = 0; tries < 200; tries++) {
    const r = shuffle([...ROOMS]);
    hz = { wumpus: r[0], pits: r.slice(1, 1 + lv.pits), bats: r.slice(1 + lv.pits, 1 + lv.pits + lv.bats) };
    const bad = new Set([hz.wumpus, ...hz.pits, ...hz.bats]);
    const ok = r.slice(1 + lv.pits + lv.bats).filter((x) => !CAVE[x].some((n) => bad.has(n)));
    if (ok.length) { start = ok[randInt(ok.length)]; break; }
  }
  if (!start) start = ROOMS.find((x) => x !== hz.wumpus && !hz.pits.includes(x) && !hz.bats.includes(x));
  const state = {
    type: 'wumpus',
    order: [...playerIds],
    opts,
    wumpus: hz.wumpus,
    pits: hz.pits,
    bats: hz.bats,
    entrance: start,
    pos: Object.fromEntries(playerIds.map((p) => [p, start])),
    out: {}, // pid -> action count when they come back (or -1: out for good)
    arrows: lv.arrows,
    clock: 0, // team actions so far
    epoch: 0, // goes up whenever the Wumpus moves (old smells may be wrong)
    turn: 0,
    sensed: {}, // room -> { draft, bats, smell, epoch }
    marks: {}, // room -> 'pit' | 'bats' | 'wumpus' | 'safe'
    lastShot: null,
    log: ['The team climbs down into the cave…'],
    finished: false,
    result: null,
  };
  sense(state, start);
  return state;
}

function sense(state, room) {
  const n = CAVE[room];
  state.sensed[room] = {
    draft: n.some((x) => state.pits.includes(x)),
    bats: n.some((x) => state.bats.includes(x)),
    smell: n.includes(state.wumpus),
    epoch: state.epoch,
  };
}
const alive = (state, pid) => !(pid in state.out);
const aliveList = (state) => state.order.filter((p) => alive(state, p));
const currentPid = (state) => {
  if (state.finished || state.opts.turns !== 'order') return null;
  const live = aliveList(state);
  if (!live.length) return null;
  for (let k = 0; k < state.order.length; k++) {
    const p = state.order[(state.turn + k) % state.order.length];
    if (alive(state, p)) return p;
  }
  return null;
};
function advanceTurn(state, pid) {
  if (state.opts.turns !== 'order') return;
  state.turn = (state.order.indexOf(pid) + 1) % state.order.length;
}

function knockOut(state, pid, how) {
  if (!alive(state, pid)) return;
  const lv = L(state);
  state.out[pid] = state.opts.revive === 'on' ? state.clock + 1 + lv.revive : -1; // +1: this move counts first
  state.log.push(`💥 ${nameOf(state, pid)} ${how}${state.opts.revive === 'on' ? ` — back at the entrance after ${lv.revive} more team moves.` : '.'}`);
}

function wumpusMoves(state, why) {
  const to = CAVE[state.wumpus][randInt(3)];
  state.wumpus = to;
  state.epoch += 1;
  if (why) state.log.push(why);
  for (const p of aliveList(state)) if (state.pos[p] === to) knockOut(state, p, 'was eaten by the Wumpus 😱');
  // Everyone still standing notices whether the smell changed
  for (const p of aliveList(state)) sense(state, state.pos[p]);
}

// Someone arrives in a room: deal with whatever is there.
function arrive(state, pid, room, depth = 0) {
  state.pos[pid] = room;
  const lv = L(state);
  if (room === state.wumpus) {
    if (Math.random() < lv.bumpFlee) {
      state.log.push(`😮 ${nameOf(state, pid)} bumped into the Wumpus! It ran off into the dark.`);
      wumpusMoves(state, null);
      if (!alive(state, pid)) return;
    } else {
      knockOut(state, pid, 'walked right into the Wumpus and got eaten 😱');
      return;
    }
  }
  if (state.pits.includes(room)) {
    knockOut(state, pid, `fell into a bottomless pit in room ${room} 🕳️`);
    state.sensed[room] = { ...(state.sensed[room] || {}), pit: true, epoch: state.epoch };
    return;
  }
  if (state.bats.includes(room) && depth < 3) {
    const to = ROOMS[randInt(20)];
    state.log.push(`🦇 Super bats grabbed ${nameOf(state, pid)} in room ${room} and dropped them in room ${to}!`);
    state.sensed[room] = { ...(state.sensed[room] || {}), batsHere: true, epoch: state.epoch };
    arrive(state, pid, to, depth + 1);
    return;
  }
  sense(state, room);
}

function afterAction(state) {
  state.clock += 1;
  const lv = L(state);
  if (!state.finished && lv.wander && state.clock % lv.wander === 0) wumpusMoves(state, '👣 You hear heavy footsteps… the Wumpus is on the move.');
  // Revive
  for (const p of state.order) {
    if (p in state.out && state.out[p] >= 0 && state.clock >= state.out[p]) {
      delete state.out[p];
      state.log.push(`✨ ${nameOf(state, p)} is back on their feet at the cave entrance (room ${state.entrance}).`);
      arrive(state, p, state.entrance);
    }
  }
  checkEnd(state);
}

function checkEnd(state) {
  if (state.finished) return;
  if (!aliveList(state).length) return finish(state, false, 'Everyone is knocked out. The Wumpus wins this time.');
  if (state.arrows <= 0) return finish(state, false, 'Out of arrows! The Wumpus wins this time.');
}
function finish(state, won, text) {
  state.finished = true;
  state.phase = 'finished';
  state.won = won;
  state.result = text;
  state.winners = won ? [...state.order] : [];
  state.log.push(won ? `🏆 ${text}` : `☠️ ${text}`);
}

function handle(state, pid, action) {
  if (!state.order.includes(pid)) return { error: "You're not in this game." };
  const a = action || {};
  if (a.type === 'mark') {
    const room = Number(a.room);
    if (!CAVE[room]) return { error: 'No such room.' };
    if (a.mark == null || a.mark === '') delete state.marks[room];
    else if (['pit', 'bats', 'wumpus', 'safe'].includes(a.mark)) state.marks[room] = a.mark;
    else return { error: 'Unknown mark.' };
    return { ok: true };
  }
  if (state.finished) return { error: 'The game is over.' };
  if (!alive(state, pid)) return { error: 'You’re knocked out — wait to come back.' };
  if (state.opts.turns === 'order' && currentPid(state) !== pid) return { error: "It's not your turn." };

  switch (a.type) {
    case 'move': {
      const to = Number(a.to);
      if (!adj(state.pos[pid], to)) return { error: 'There’s no tunnel to that room from here.' };
      state.lastShot = null;
      state.log.push(`🚶 ${nameOf(state, pid)} moved to room ${to}.`);
      arrive(state, pid, to);
      advanceTurn(state, pid);
      afterAction(state);
      return { ok: true };
    }
    case 'shoot': {
      if (!Array.isArray(a.path) || !a.path.length || a.path.length > 5) return { error: 'Name 1 to 5 rooms for the arrow.' };
      const path = a.path.map(Number);
      if (path.some((r) => !CAVE[r])) return { error: 'No such room.' };
      for (let i = 2; i < path.length; i++) if (path[i] === path[i - 2]) return { error: 'Arrows aren’t that crooked — it can’t go back to the room it just left.' };
      if (state.arrows <= 0) return { error: 'No arrows left.' };
      state.arrows -= 1;
      const lv = L(state);
      let at = state.pos[pid];
      let prev = null;
      const flew = [];
      let hit = null;
      for (const want of path) {
        let next;
        if (adj(at, want)) next = want;
        else {
          const opts = CAVE[at].filter((x) => x !== prev);
          next = opts[randInt(opts.length)];
        }
        prev = at;
        at = next;
        flew.push(at);
        if (at === state.wumpus) { hit = 'wumpus'; break; }
        const victim = lv.friendlyFire ? aliveList(state).find((p) => state.pos[p] === at) : null;
        if (victim) { hit = victim; break; }
      }
      state.lastShot = { by: pid, from: state.pos[pid], path: flew, asked: path };
      const crooked = flew.some((r, i) => r !== path[i]);
      state.log.push(`🏹 ${nameOf(state, pid)} shot an arrow: ${flew.join(' → ')}${crooked ? ' (it went down a different tunnel!)' : ''}.`);
      advanceTurn(state, pid);
      if (hit === 'wumpus') {
        state.clock += 1;
        finish(state, true, `${nameOf(state, pid)}’s arrow got the Wumpus in room ${at}! The team wins!`);
        return { ok: true };
      }
      if (hit) knockOut(state, hit, hit === pid ? 'was hit by their own arrow 🤦' : `was hit by ${nameOf(state, pid)}’s arrow 🤦`);
      else state.log.push(`The arrow missed. ${state.arrows} left.`);
      if (Math.random() < lv.wake) wumpusMoves(state, '😠 The noise woke the Wumpus — it moved to another room!');
      afterAction(state);
      return { ok: true };
    }
    default:
      return { error: 'Unknown action.' };
  }
}

function removePlayer(state, pid) {
  if (!state.order.includes(pid)) return;
  const cur = currentPid(state);
  const idx = state.order.indexOf(pid);
  state.order = state.order.filter((p) => p !== pid);
  delete state.out[pid];
  delete state.pos[pid];
  if (!state.order.length) { state.finished = true; state.aborted = true; state.winners = []; return; }
  if (cur === pid) state.turn = idx % state.order.length;
  else if (idx < state.turn) state.turn -= 1;
  checkEnd(state);
}

function view(state, pid) {
  const cur = currentPid(state);
  const meAlive = state.order.includes(pid) && alive(state, pid) && !state.finished;
  const sensed = {};
  for (const [r, s] of Object.entries(state.sensed)) sensed[r] = { ...s, smellOld: s.epoch !== state.epoch };
  const myRoom = state.pos[pid] || null;
  return {
    type: 'wumpus',
    order: state.order,
    opts: state.opts,
    level: L(state),
    cave: CAVE,
    entrance: state.entrance,
    pos: state.pos,
    out: Object.fromEntries(Object.entries(state.out).map(([p, until]) => [p, until < 0 ? -1 : Math.max(0, until - state.clock)])),
    arrows: state.arrows,
    current: cur,
    myTurn: meAlive && (state.opts.turns === 'together' || cur === pid),
    myRoom,
    here: myRoom ? state.sensed[myRoom] || null : null,
    sensed,
    marks: state.marks,
    lastShot: state.lastShot,
    nextWander: L(state).wander ? L(state).wander - (state.clock % L(state).wander) : null,
    log: state.log.slice(-6),
    finished: state.finished,
    won: !!state.won,
    result: state.result,
    aborted: !!state.aborted,
    winners: state.finished ? state.winners : null,
    // When it's over, show where everything was
    reveal: state.finished ? { wumpus: state.wumpus, pits: state.pits, bats: state.bats } : null,
  };
}

module.exports = { meta, create, handle, view, removePlayer, CAVE, LEVELS };
