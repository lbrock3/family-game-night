// Boggle. 1–8 players (people and bots) all play at once.
// A grid of letter dice is shaken. Before time runs out, find words by chaining dice that touch
// (sideways or diagonally), using each die at most once per word. "Qu" is one die.
// Words must be in the dictionary (the same list as Scrabble) and at least 3 letters long
// (4 on the big 5×5 board). Points: 3–4 letters 1, 5 letters 2, 6 letters 3, 7 letters 5,
// 8 or more 11.
// Classic rule (host option): a word more than one player found scores for nobody.
// Each round ends when the timer runs out (or everyone presses "I'm done"). Then everyone sees
// all the words, and the next round starts when someone presses Next. Most points wins.
// Options: size 4 | 5, seconds 120 | 180 | 240, rounds 1 | 3 | 5, dupes 'cancel' | 'keep'.
const { shuffle, randInt } = require('./rng');
const words = require('./words');

const meta = {
  id: 'boggle',
  name: 'Boggle',
  minPlayers: 1,
  maxPlayers: 8,
  simultaneous: true,
  defaultOptions: { size: 4, seconds: 180, rounds: 3, dupes: 'cancel' },
};

// The real dice. "Q" stands for the Qu face.
const DICE4 = ['AAEEGN', 'ABBJOO', 'ACHOPS', 'AFFKPS', 'AOOTTW', 'CIMOTU', 'DEILRX', 'DELRVY', 'DISTTY', 'EEGHNW', 'EEINSU', 'EHRTVW', 'EIOSST', 'ELRTTY', 'HIMNQU', 'HLNNRZ'];
const DICE5 = ['AAAFRS', 'AAEEEE', 'AAFIRS', 'ADENNN', 'AEEEEM', 'AEEGMU', 'AEGMNN', 'AFIRSY', 'BJKQXZ', 'CCENST', 'CEIILT', 'CEILPT', 'CEIPST', 'DDHNOT', 'DHHLOR', 'DHLNOR', 'DHLNOR', 'EIIITT', 'EMOTTT', 'ENSSSU', 'FIPRSY', 'GORRVW', 'IPRRRY', 'NOOTUW', 'OOOTTU'];

function shake(size) {
  const dice = shuffle([...(size === 5 ? DICE5 : DICE4)]);
  return dice.map((d) => { const f = d[randInt(6)]; return f === 'Q' ? 'QU' : f; });
}

const POINTS = (len) => (len <= 4 ? 1 : len === 5 ? 2 : len === 6 ? 3 : len === 7 ? 5 : 11);
const minLen = (state) => (state.opts.size === 5 ? 4 : 3);
const clean = (w) => String(w == null ? '' : w).toUpperCase().replace(/[^A-Z]/g, '');

// Is the word on the board? Returns the list of dice used, or null.
function findPath(board, size, word) {
  const used = new Array(board.length).fill(false);
  const path = [];
  const go = (i, at) => {
    const face = board[i];
    if (!word.startsWith(face, at)) return false;
    used[i] = true;
    path.push(i);
    const next = at + face.length;
    if (next === word.length) return true;
    const r = Math.floor(i / size), c = i % size;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const rr = r + dr, cc = c + dc;
      if ((dr || dc) && rr >= 0 && rr < size && cc >= 0 && cc < size && !used[rr * size + cc] && go(rr * size + cc, next)) return true;
    }
    used[i] = false;
    path.pop();
    return false;
  };
  for (let i = 0; i < board.length; i++) if (go(i, 0)) return path;
  return null;
}

// Every dictionary word on a board (for the "words you missed" list and for bots).
let prefixes = null;
function solve(board, size, min) {
  if (!prefixes) {
    prefixes = new Set();
    for (const w of words.load()) for (let k = 1; k < w.length; k++) prefixes.add(w.slice(0, k));
  }
  const dict = words.load();
  const found = new Set();
  const used = new Array(board.length).fill(false);
  const go = (i, sofar) => {
    const s = sofar + board[i].toLowerCase();
    const isPre = prefixes.has(s);
    const isW = s.length >= min && dict.has(s);
    if (!isPre && !isW) return;
    if (isW) found.add(s.toUpperCase());
    if (!isPre) return;
    used[i] = true;
    const r = Math.floor(i / size), c = i % size;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const rr = r + dr, cc = c + dc;
      if ((dr || dc) && rr >= 0 && rr < size && cc >= 0 && cc < size && !used[rr * size + cc]) go(rr * size + cc, s);
    }
    used[i] = false;
  };
  for (let i = 0; i < board.length; i++) go(i, '');
  return [...found].sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
}

function create(playerIds, options = {}) {
  const size = Number(options.size) === 5 ? 5 : 4;
  const seconds = [60, 120, 180, 240].includes(Number(options.seconds)) ? Number(options.seconds) : 180;
  const rounds = Math.max(1, Math.min(10, Math.floor(Number(options.rounds)) || 3));
  const state = {
    type: 'boggle',
    order: [...playerIds],
    opts: { size, seconds, rounds, dupes: options.dupes === 'keep' ? 'keep' : 'cancel' },
    round: 0,
    scores: Object.fromEntries(playerIds.map((p) => [p, 0])),
    finished: false,
  };
  startRound(state);
  return state;
}

function startRound(state) {
  state.round += 1;
  state.board = shake(state.opts.size);
  state.found = Object.fromEntries(state.order.map((p) => [p, []]));
  state.done = [];
  state.phase = 'play';
  state.roundStarted = Date.now();
  state.results = null;
}

function endRound(state) {
  if (state.phase !== 'play') return;
  const count = {};
  for (const p of state.order) for (const w of state.found[p]) count[w] = (count[w] || 0) + 1;
  const players = {};
  for (const p of state.order) {
    let pts = 0;
    const list = state.found[p].map((w) => {
      const dup = count[w] > 1;
      const points = dup && state.opts.dupes === 'cancel' ? 0 : POINTS(w.length);
      pts += points;
      return { word: w, points, dup };
    }).sort((a, b) => b.points - a.points || b.word.length - a.word.length || (a.word < b.word ? -1 : 1));
    state.scores[p] += pts;
    players[p] = { words: list, points: pts };
  }
  const all = solve(state.board, state.opts.size, minLen(state));
  const anyone = new Set(Object.keys(count));
  state.results = {
    players,
    total: all.length,
    missed: all.filter((w) => !anyone.has(w)).slice(0, 30),
  };
  state.phase = 'review';
  if (state.round >= state.opts.rounds) {
    state.finished = true;
    const best = Math.max(...state.order.map((p) => state.scores[p]));
    state.winners = state.order.filter((p) => state.scores[p] === best);
  }
}

function handle(state, pid, action) {
  if (!state.order.includes(pid)) return { error: "You're not in this game." };
  const a = action || {};
  switch (a.type) {
    case 'word': {
      if (state.phase !== 'play') return { error: 'The round is over.', quiet: true };
      const w = clean(a.word);
      if (w.length < minLen(state)) return { error: `Words need at least ${minLen(state)} letters.` };
      if (w.length > 25) return { error: 'That’s too long.' };
      if (state.found[pid].includes(w)) return { error: `You already have ${w}.` };
      if (!findPath(state.board, state.opts.size, w)) return { error: `${w} isn’t on the board.` };
      if (!words.isWord(w)) return { error: `${w} isn’t in the dictionary.` };
      state.found[pid].push(w);
      return { ok: true, word: w, points: POINTS(w.length) };
    }
    case 'done':
      if (state.phase !== 'play') return { error: 'The round is over.' };
      if (!state.done.includes(pid)) state.done.push(pid);
      if (state.order.every((p) => state.done.includes(p))) endRound(state);
      return { ok: true };
    case 'undone':
      state.done = (state.done || []).filter((p) => p !== pid);
      return { ok: true };
    case 'next':
      if (state.phase !== 'review' || state.finished) return { error: 'Not yet.' };
      startRound(state);
      return { ok: true };
    default:
      return { error: 'Unknown action.' };
  }
}

// The round clock (the server calls these).
function deadline(state) {
  if (state.phase !== 'play' || state.finished) return null;
  const second = Number(process.env.BOGGLE_MS_PER_SECOND) || 1000;
  return state.roundStarted + state.opts.seconds * second;
}
function timeout(state) { endRound(state); }
// A reopened saved game (or a room everyone left and came back to) gets a fresh round clock.
function resetClock(state) { if (state.phase === 'play') state.roundStarted = Date.now(); }

function removePlayer(state, pid) {
  if (!state.order.includes(pid)) return;
  state.order = state.order.filter((p) => p !== pid);
  if (!state.order.length) { state.finished = true; state.aborted = true; state.winners = []; return; }
  if (state.phase === 'play' && state.order.every((p) => state.done.includes(p))) endRound(state);
}

function view(state, pid) {
  const dl = deadline(state);
  return {
    type: 'boggle',
    order: state.order,
    opts: state.opts,
    round: state.round,
    phase: state.phase,
    board: state.board,
    size: state.opts.size,
    minLen: minLen(state),
    scores: state.scores,
    myWords: state.found[pid] ? state.found[pid].map((w) => ({ word: w, points: POINTS(w.length) })) : [],
    counts: Object.fromEntries(state.order.map((p) => [p, state.found[p] ? state.found[p].length : 0])),
    done: state.done,
    iAmDone: state.done.includes(pid),
    timeLeftMs: dl ? Math.max(0, dl - Date.now()) : null,
    secondsLeft: dl ? Math.max(0, Math.round((dl - Date.now()) / (Number(process.env.BOGGLE_MS_PER_SECOND) || 1000))) : null,
    results: state.results,
    finished: state.finished,
    aborted: !!state.aborted,
    winners: state.finished ? state.winners : null,
  };
}

module.exports = { meta, create, handle, view, removePlayer, deadline, timeout, resetClock, findPath, solve, POINTS };
