// Mancala (the Kalah rules). 2 players.
// - The board has 6 small pits for each player and a big store at each end. Every pit starts
//   with the same number of seeds (the host picks 3, 4, 5 or 6).
// - On your turn pick up all the seeds from one of your pits and drop them one at a time into
//   the following pits, going counterclockwise — including your own store, but skipping your
//   opponent's store.
// - Last seed in your own store: take another turn.
// - Last seed in one of your own empty pits, with seeds in the pit straight across: capture
//   that seed and everything across, into your store.
// - When one player's six pits are all empty, the game ends; the other player puts the seeds
//   left on their side into their own store. Most seeds in the store wins.
//
// Board indexes: 0–5 are the first player's pits (left to right from their side), 6 is their
// store; 7–12 are the second player's pits, 13 is their store.
// (Sowing by hand, collecting captures and the move preview happen on the player's screen;
// the finished move is sent here as one 'sow' action.)
const meta = {
  id: 'mancala',
  name: 'Mancala',
  minPlayers: 2,
  maxPlayers: 2,
  defaultOptions: { seeds: 4, preview: 'off' },
};
const SEEDS = [3, 4, 5, 6];
const STORE = [6, 13];
const pitsOf = (side) => (side === 0 ? [0, 1, 2, 3, 4, 5] : [7, 8, 9, 10, 11, 12]);
const opposite = (i) => 12 - i;
const sideOfPit = (i) => (i <= 6 ? 0 : 1);

function create(playerIds, options = {}) {
  const seeds = SEEDS.includes(Number(options.seeds)) ? Number(options.seeds) : 4;
  const board = Array(14).fill(seeds);
  board[6] = 0;
  board[13] = 0;
  return {
    type: 'mancala',
    order: [...playerIds],
    opts: { seeds, preview: options.preview === 'on' ? 'on' : 'off' },
    board,
    turn: 0,
    moveNo: 0,
    lastMove: null,
    finished: false,
    log: [],
  };
}

const nameOf = (state, pid) => (state.names && state.names[pid]) || 'Someone';

// Pure move on a board (used by the rules and the bots). Returns { board, extra, capture, path, over }.
function sow(board, side, pit) {
  const b = [...board];
  let seeds = b[pit];
  b[pit] = 0;
  const skip = STORE[1 - side];
  let i = pit;
  const path = [];
  while (seeds > 0) {
    i = (i + 1) % 14;
    if (i === skip) continue;
    b[i] += 1;
    path.push(i);
    seeds -= 1;
  }
  let extra = i === STORE[side];
  let capture = null;
  if (!extra && i !== STORE[1 - side] && sideOfPit(i) === side && b[i] === 1 && b[opposite(i)] > 0) {
    const got = b[opposite(i)] + 1;
    capture = { pit: i, from: opposite(i), seeds: got };
    b[STORE[side]] += got;
    b[i] = 0;
    b[opposite(i)] = 0;
  }
  let over = false;
  const empty0 = pitsOf(0).every((p) => b[p] === 0);
  const empty1 = pitsOf(1).every((p) => b[p] === 0);
  if (empty0 || empty1) {
    over = true;
    extra = false;
    for (const s of [0, 1]) for (const p of pitsOf(s)) { b[STORE[s]] += b[p]; b[p] = 0; }
  }
  return { board: b, extra, capture, path, over };
}

function legal(board, side) {
  return pitsOf(side).filter((p) => board[p] > 0);
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  const side = state.order.indexOf(pid);
  if (side < 0) return { error: "You're not in this game." };
  if (side !== state.turn) return { error: "It's not your turn." };
  const a = action || {};
  if (a.type !== 'sow') return { error: 'Unknown action.' };
  const pit = Number(a.pit);
  if (!pitsOf(side).includes(pit)) return { error: 'Pick one of your own pits.' };
  if (!state.board[pit]) return { error: 'That pit is empty.' };
  const before = [...state.board];
  const r = sow(state.board, side, pit);
  state.board = r.board;
  state.moveNo += 1;
  state.lastMove = { no: state.moveNo, by: pid, side, pit, before, path: r.path, capture: r.capture, extra: r.extra, over: r.over };
  if (r.capture) state.log.push(`${nameOf(state, pid)} captured ${r.capture.seeds} seeds!`);
  if (r.extra) state.log.push(`${nameOf(state, pid)} landed in their store — another turn!`);
  if (state.log.length > 20) state.log.splice(0, state.log.length - 20);
  if (r.over) {
    state.finished = true;
    state.phase = 'finished';
    const [s0, s1] = [state.board[6], state.board[13]];
    state.winners = s0 === s1 ? [...state.order] : [state.order[s0 > s1 ? 0 : 1]];
    return { ok: true };
  }
  if (!r.extra) state.turn = 1 - state.turn;
  return { ok: true };
}

function removePlayer(state, pid) {
  const idx = state.order.indexOf(pid);
  if (idx < 0 || state.finished) return;
  state.finished = true;
  state.aborted = true;
  state.phase = 'finished';
  state.winners = state.order.filter((id) => id !== pid);
}

function view(state, pid) {
  const mySide = state.order.indexOf(pid);
  const current = state.finished ? null : state.order[state.turn];
  return {
    type: 'mancala',
    order: state.order,
    opts: state.opts,
    board: state.board,
    mySide,
    current,
    myTurn: !!current && current === pid,
    legal: current === pid ? legal(state.board, mySide) : [],
    lastMove: state.lastMove,
    log: state.log.slice(-4),
    finished: state.finished,
    aborted: !!state.aborted,
    winners: state.finished ? state.winners : null,
  };
}

module.exports = { meta, create, handle, view, removePlayer, sow, legal, pitsOf, STORE };
