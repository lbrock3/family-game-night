// Scrabble (code name 'jacktionary', so saved games keep working) — a crossword tile game. Server-authoritative rules:
// - 15×15 board with double/triple letter and word squares; the first word covers the center star.
// - 7 tiles each. 2–4 players use the standard 100-tile bag; 5–6 players get a bag and a half.
// - On your turn: play tiles in one line that connect to the board, exchange tiles
//   (only while the bag has at least 7), or pass.
// - Every word formed is scored; using all 7 tiles is a BINGO: +50.
// - Word checking (host's choice):
//     auto       words not in the dictionary are refused right away;
//     challenge  any play is allowed; any other player may challenge it until the next
//                player moves. A wrong word comes off the board (tiles go back) and scores
//                nothing; a wrong challenge makes the challenger lose their next turn.
// - Optional turn timer: when time runs out the turn passes.
// - The game ends when someone uses their last tile with the bag empty (they collect the
//   value of everyone's leftover tiles), or after a long run of scoreless turns.

const { shuffle } = require('./rng');
const { isWord } = require('./words');

const meta = {
  id: 'jacktionary',
  name: 'Scrabble',
  minPlayers: 2,
  maxPlayers: 6,
  defaultOptions: { check: 'auto', timer: 0 },
};

const SIZE = 15;
const CENTER = 7;
const RACK = 7;
const BINGO = 50;

const VALUES = { A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 4, I: 1, J: 8, K: 5, L: 1, M: 3, N: 1, O: 1, P: 3, Q: 10, R: 1, S: 1, T: 1, U: 1, V: 4, W: 4, X: 8, Y: 4, Z: 10, '?': 0 };
const COUNTS = { A: 9, B: 2, C: 2, D: 4, E: 12, F: 2, G: 3, H: 2, I: 9, J: 1, K: 1, L: 4, M: 2, N: 6, O: 8, P: 2, Q: 1, R: 6, S: 4, T: 6, U: 4, V: 2, W: 2, X: 1, Y: 2, Z: 1, '?': 2 };

// Premium squares, standard layout. TW/DW = triple/double word, TL/DL = triple/double letter.
const PREMIUM = (() => {
  const p = Array.from({ length: SIZE }, () => Array(SIZE).fill(''));
  const set = (kind, list) => list.forEach(([r, c]) => { p[r][c] = kind; });
  const sym = (list) => {
    const out = new Set();
    for (const [r, c] of list) for (const [a, b] of [[r, c], [c, r], [SIZE - 1 - r, c], [r, SIZE - 1 - c], [SIZE - 1 - r, SIZE - 1 - c], [c, SIZE - 1 - r], [SIZE - 1 - c, r], [SIZE - 1 - c, SIZE - 1 - r]]) out.add(`${a},${b}`);
    return [...out].map((k) => k.split(',').map(Number));
  };
  set('TW', sym([[0, 0], [0, 7]]));
  set('DW', sym([[1, 1], [2, 2], [3, 3], [4, 4], [7, 7]]));
  set('TL', sym([[1, 5], [5, 5]]));
  set('DL', sym([[0, 3], [2, 6], [3, 7], [6, 6]]));
  return p;
})();

const TIMERS = [0, 60, 120, 180, 300];
// After someone plays their last tile in a challenge game, the others get this long to
// challenge (or tap "Looks good") before the game ends, even with the turn timer off —
// so one player who has wandered off can't hold up the finish.
const LAST_WORD_SECONDS = 60;

function newBag(players) {
  const scale = players >= 5 ? 1.5 : 1;
  const bag = [];
  let n = 0;
  for (const [l, count] of Object.entries(COUNTS)) {
    for (let i = 0; i < Math.round(count * scale); i++) bag.push({ id: `t${n++}`, l });
  }
  return shuffle(bag);
}

function create(playerIds, options = {}) {
  const order = [...playerIds];
  const opts = {
    check: options.check === 'challenge' ? 'challenge' : 'auto',
    timer: TIMERS.includes(Number(options.timer)) ? Number(options.timer) : 0,
  };
  const state = {
    type: 'jacktionary',
    order,
    opts,
    board: Array.from({ length: SIZE }, () => Array(SIZE).fill(null)),
    bag: newBag(order.length),
    racks: {},
    scores: {},
    turn: 0,
    phase: 'playing',
    moves: 0,
    scoreless: 0,
    skip: {},
    pending: null,
    lastMove: null,
    accepts: {},
    log: [],
    turnStarted: Date.now(),
    finished: false,
  };
  order.forEach((id) => { state.racks[id] = []; state.scores[id] = 0; draw(state, id); });
  return state;
}

const nameOf = (state, pid) => (state.names && state.names[pid]) || 'Someone';
const current = (state) => state.order[state.turn];
const rackValue = (rack) => rack.reduce((a, t) => a + VALUES[t.l], 0);

function draw(state, pid) {
  const rack = state.racks[pid];
  const got = [];
  while (rack.length < RACK && state.bag.length) { const t = state.bag.pop(); rack.push(t); got.push(t.id); }
  return got;
}

function log(state, text) {
  state.log.push(text);
  if (state.log.length > 60) state.log.shift();
}

// ---------- Placing tiles ----------
// tiles: [{ id, r, c, as }] — `as` is the letter chosen for a blank.
// Returns { error } or { cells, words, score, bingo }.
function evaluate(state, pid, tiles) {
  if (!Array.isArray(tiles) || tiles.length === 0) return { error: 'Put some tiles on the board first.' };
  if (tiles.length > RACK) return { error: 'Too many tiles.' };
  const rack = state.racks[pid] || [];
  const used = new Set();
  const spots = new Set();
  const cells = [];
  for (const t of tiles) {
    if (!t || typeof t !== 'object') return { error: 'Put some tiles on the board first.' };
    const tile = rack.find((x) => x.id === t.id);
    if (!tile || used.has(t.id)) return { error: "That tile isn't on your rack." };
    used.add(t.id);
    const r = Number(t.r); const c = Number(t.c);
    if (!Number.isInteger(r) || !Number.isInteger(c) || r < 0 || c < 0 || r >= SIZE || c >= SIZE) return { error: 'That square is off the board.' };
    if (state.board[r][c]) return { error: 'That square is already taken.' };
    if (spots.has(`${r},${c}`)) return { error: 'Two tiles on one square.' };
    spots.add(`${r},${c}`);
    let l = tile.l;
    const blank = l === '?';
    if (blank) {
      l = String(t.as || '').toUpperCase();
      if (!/^[A-Z]$/.test(l)) return { error: 'Choose a letter for the blank tile.' };
    }
    cells.push({ r, c, l, blank, id: tile.id });
  }
  const sameRow = cells.every((x) => x.r === cells[0].r);
  const sameCol = cells.every((x) => x.c === cells[0].c);
  if (!sameRow && !sameCol) return { error: 'Tiles must go in one straight line — across or down.' };

  const at = (r, c) => {
    if (r < 0 || c < 0 || r >= SIZE || c >= SIZE) return null;
    return state.board[r][c] || cells.find((x) => x.r === r && x.c === c) || null;
  };
  // No gaps between the new tiles (gaps may be filled by tiles already on the board).
  if (cells.length > 1) {
    const horiz = sameRow;
    const fixed = horiz ? cells[0].r : cells[0].c;
    const pos = cells.map((x) => (horiz ? x.c : x.r));
    for (let k = Math.min(...pos); k <= Math.max(...pos); k++) {
      if (!(horiz ? at(fixed, k) : at(k, fixed))) return { error: 'Leave no gaps — the tiles must make one connected word.' };
    }
  }
  const boardEmpty = state.board.every((row) => row.every((x) => !x));
  if (boardEmpty) {
    if (!cells.some((x) => x.r === CENTER && x.c === CENTER)) return { error: 'The first word must cover the center ★ square.' };
    if (cells.length < 2) return { error: 'The first word needs at least 2 letters.' };
  } else {
    const touches = cells.some(({ r, c }) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dr, dc]) => state.board[r + dr] && state.board[r + dr][c + dc]));
    if (!touches) return { error: 'Your word must connect to the tiles already on the board.' };
  }

  // Collect every word of 2+ letters that runs through a new tile, across and down.
  const words = [];
  const seen = new Set();
  for (const cell of cells) {
    for (const [dr, dc] of [[0, 1], [1, 0]]) {
      let r = cell.r; let c = cell.c;
      while (at(r - dr, c - dc)) { r -= dr; c -= dc; }
      const key = `${dr}${dc}:${r},${c}`;
      if (seen.has(key)) continue;
      const run = [];
      while (at(r, c)) { run.push({ r, c, t: at(r, c) }); r += dr; c += dc; }
      if (run.length < 2) continue;
      seen.add(key);
      let sum = 0; let mult = 1;
      for (const x of run) {
        const fresh = cells.includes(x.t);
        let v = x.t.blank ? 0 : VALUES[x.t.l];
        if (fresh) {
          const prem = PREMIUM[x.r][x.c];
          if (prem === 'DL') v *= 2;
          if (prem === 'TL') v *= 3;
          if (prem === 'DW') mult *= 2;
          if (prem === 'TW') mult *= 3;
        }
        sum += v;
      }
      words.push({ word: run.map((x) => x.t.l).join(''), score: sum * mult });
    }
  }
  if (!words.length) return { error: 'Make a word of at least 2 letters.' };
  const bingo = cells.length === RACK;
  const score = words.reduce((a, w) => a + w.score, 0) + (bingo ? BINGO : 0);
  return { cells, words, score, bingo };
}

const badWords = (words) => words.map((w) => w.word).filter((w) => !isWord(w));

// ---------- Turns ----------
function startTurn(state) {
  state.turnStarted = Date.now();
}

function nextTurn(state) {
  const n = state.order.length;
  for (let i = 0; i < n; i++) {
    state.turn = (state.turn + 1) % n;
    const pid = current(state);
    if (state.skip[pid]) {
      delete state.skip[pid];
      log(state, `${nameOf(state, pid)} loses this turn (wrong challenge).`);
      continue;
    }
    break;
  }
  startTurn(state);
}

// The next player moving (or their time running out) accepts the previous play.
function closeChallenge(state) {
  state.pending = null;
}

function scorelessTurn(state) {
  state.scoreless += 1;
  const limit = Math.max(6, state.order.length * 2);
  if (state.scoreless >= limit) {
    log(state, `${state.scoreless} turns in a row without a score — the game is over.`);
    finish(state, null);
    return true;
  }
  return false;
}

function finish(state, outBy) {
  state.phase = 'finished';
  state.finished = true;
  state.pending = null;
  const final = {};
  let collected = 0;
  for (const pid of state.order) {
    const left = rackValue(state.racks[pid]);
    final[pid] = { left: state.racks[pid].map((t) => t.l), adjust: pid === outBy ? 0 : -left };
    if (pid !== outBy) { state.scores[pid] -= left; collected += left; }
  }
  if (outBy) {
    state.scores[outBy] += collected;
    final[outBy].adjust = collected;
  }
  state.final = final;
  state.outBy = outBy;
  const best = Math.max(...state.order.map((p) => state.scores[p]));
  state.winners = state.order.filter((p) => state.scores[p] === best);
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  const me = state.order.indexOf(pid);
  if (me < 0) return { error: "You're not in this game." };
  const myTurn = state.turn === me && state.phase === 'playing';

  switch (action.type) {
    case 'preview': {
      // Score a play without making it. In challenge games, only the score is shown —
      // the dictionary stays secret until someone challenges.
      const ev = evaluate(state, pid, action.tiles);
      if (ev.error) return { ok: true, quiet: true, preview: { error: ev.error } };
      const preview = { words: ev.words, score: ev.score, bingo: ev.bingo };
      if (state.opts.check === 'auto') preview.invalid = badWords(ev.words);
      return { ok: true, quiet: true, preview };
    }

    case 'play': {
      if (!myTurn) return { error: "It's not your turn." };
      const ev = evaluate(state, pid, action.tiles);
      if (ev.error) return { error: ev.error };
      if (state.opts.check === 'auto') {
        const bad = badWords(ev.words);
        if (bad.length) return { error: `${bad.join(', ')} ${bad.length === 1 ? "isn't" : "aren't"} in the dictionary.` };
      }
      closeChallenge(state);
      for (const x of ev.cells) state.board[x.r][x.c] = { l: x.l, blank: x.blank, by: pid, move: state.moves + 1 };
      state.racks[pid] = state.racks[pid].filter((t) => !ev.cells.some((x) => x.id === t.id));
      const placedTiles = ev.cells.map((x) => ({ id: x.id, l: x.blank ? '?' : x.l }));
      const drawn = draw(state, pid);
      state.scores[pid] += ev.score;
      state.moves += 1;
      const prevScoreless = state.scoreless;
      state.scoreless = 0;
      const wordList = ev.words.map((w) => w.word).join(', ');
      state.lastMove = { by: pid, kind: 'play', words: ev.words, score: ev.score, bingo: ev.bingo, cells: ev.cells.map((x) => [x.r, x.c]) };
      log(state, `${nameOf(state, pid)} played ${wordList} for ${ev.score}${ev.bingo ? ' — 🎉 BINGO!' : ''}.`);
      const wentOut = state.racks[pid].length === 0 && state.bag.length === 0;
      if (state.opts.check === 'challenge') {
        state.pending = { by: pid, move: state.moves, words: ev.words, score: ev.score, cells: ev.cells.map((x) => [x.r, x.c]), tiles: placedTiles, drawn, prevScoreless };
      }
      if (wentOut) {
        if (state.opts.check === 'challenge') {
          // Give everyone a chance to challenge the last word before the game ends.
          state.phase = 'lastPlay';
          state.accepts = {};
          startTurn(state);
          return { ok: true };
        }
        finish(state, pid);
        return { ok: true };
      }
      nextTurn(state);
      return { ok: true };
    }

    case 'exchange': {
      if (!myTurn) return { error: "It's not your turn." };
      if (state.bag.length < RACK) return { error: `You can only exchange while the bag has at least ${RACK} tiles.` };
      const ids = Array.isArray(action.ids) ? action.ids : [];
      if (!ids.length || new Set(ids).size !== ids.length) return { error: 'Pick the tiles to exchange.' };
      const rack = state.racks[pid];
      if (!ids.every((id) => rack.some((t) => t.id === id))) return { error: "That tile isn't on your rack." };
      closeChallenge(state);
      const out = rack.filter((t) => ids.includes(t.id));
      state.racks[pid] = rack.filter((t) => !ids.includes(t.id));
      draw(state, pid);
      state.bag.push(...out);
      shuffle(state.bag);
      state.moves += 1;
      state.lastMove = { by: pid, kind: 'exchange', count: out.length };
      log(state, `${nameOf(state, pid)} exchanged ${out.length} tile${out.length === 1 ? '' : 's'}.`);
      if (!scorelessTurn(state)) nextTurn(state);
      return { ok: true };
    }

    case 'pass': {
      if (!myTurn) return { error: "It's not your turn." };
      closeChallenge(state);
      state.moves += 1;
      state.lastMove = { by: pid, kind: 'pass' };
      log(state, `${nameOf(state, pid)} passed.`);
      if (!scorelessTurn(state)) nextTurn(state);
      return { ok: true };
    }

    case 'challenge': {
      const p = state.pending;
      if (state.opts.check !== 'challenge' || !p) return { error: 'There is nothing to challenge right now.' };
      if (p.by === pid) return { error: "You can't challenge your own word." };
      const bad = badWords(p.words);
      state.pending = null;
      state.accepts = {};
      if (bad.length) {
        // The play comes off the board; the player gets their tiles back and the new ones return to the bag.
        for (const [r, c] of p.cells) state.board[r][c] = null;
        const rack = state.racks[p.by];
        const back = rack.filter((t) => p.drawn.includes(t.id));
        state.racks[p.by] = rack.filter((t) => !p.drawn.includes(t.id)).concat(p.tiles);
        state.bag.push(...back);
        shuffle(state.bag);
        state.scores[p.by] -= p.score;
        state.scoreless = p.prevScoreless;
        state.lastMove = { by: p.by, kind: 'challenged', words: p.words, bad, challenger: pid };
        log(state, `${nameOf(state, pid)} challenged — ${bad.join(', ')} ${bad.length === 1 ? 'is' : 'are'} not in the dictionary! ${nameOf(state, p.by)}'s tiles come back off the board.`);
        if (state.phase === 'lastPlay') {
          state.phase = 'playing';
          state.turn = state.order.indexOf(p.by);
          nextTurn(state);
        } else if (!scorelessTurn(state)) {
          startTurn(state);
        }
        return { ok: true, challenge: { success: true, bad } };
      }
      log(state, `${nameOf(state, pid)} challenged ${p.words.map((w) => w.word).join(', ')} — ${p.words.length === 1 ? "it's" : "they're"} all good words! ${nameOf(state, pid)} loses a turn.`);
      if (state.phase === 'lastPlay') {
        finish(state, p.by);
      } else if (current(state) === pid) {
        state.moves += 1;
        nextTurn(state);
      } else {
        state.skip[pid] = true;
      }
      return { ok: true, challenge: { success: false } };
    }

    case 'accept': {
      // Only used after someone plays their last tile in a challenge game.
      if (state.phase !== 'lastPlay' || !state.pending) return { error: 'Nothing to accept.' };
      if (state.pending.by === pid) return { error: 'Waiting for the others.' };
      state.accepts[pid] = true;
      if (state.order.filter((p) => p !== state.pending.by).every((p) => state.accepts[p])) finish(state, state.pending.by);
      return { ok: true };
    }

    default:
      return { error: 'Unknown action.' };
  }
}

// ---------- Turn timer (called by the server) ----------
function deadline(state) {
  if (state.finished) return null;
  // (Tests speed the clock up with JK_MS_PER_SECOND; normally a second is 1000 ms.)
  const second = Number(process.env.JK_MS_PER_SECOND) || 1000;
  if (state.phase === 'lastPlay') return state.turnStarted + (state.opts.timer || LAST_WORD_SECONDS) * second;
  if (state.phase !== 'playing' || !state.opts.timer) return null;
  return state.turnStarted + state.opts.timer * second;
}

function timeout(state) {
  if (state.finished) return;
  if (state.phase === 'lastPlay') {
    log(state, 'No challenge — the last word stands.');
    finish(state, state.pending ? state.pending.by : null);
    return;
  }
  const pid = current(state);
  closeChallenge(state);
  state.moves += 1;
  state.lastMove = { by: pid, kind: 'timeout' };
  log(state, `⏰ ${nameOf(state, pid)} ran out of time.`);
  if (!scorelessTurn(state)) nextTurn(state);
}

// After a saved game reopens, or everyone comes back, give the current player a full turn.
function resetClock(state) {
  state.turnStarted = Date.now();
}

function removePlayer(state, pid) {
  const idx = state.order.indexOf(pid);
  if (idx < 0) return;
  state.bag.push(...state.racks[pid]);
  shuffle(state.bag);
  delete state.racks[pid];
  const wasTurn = idx === state.turn;
  state.order.splice(idx, 1);
  delete state.skip[pid];
  if (state.pending && state.pending.by === pid) state.pending = null;
  log(state, `${nameOf(state, pid)} left the game; their tiles went back in the bag.`);
  if (state.order.length < 2) {
    state.aborted = true;
    finish(state, null);
    return;
  }
  if (idx < state.turn) state.turn -= 1;
  if (state.turn >= state.order.length) state.turn = 0;
  if (state.phase === 'lastPlay') {
    if (!state.pending) { state.phase = 'playing'; startTurn(state); return; }
    if (state.order.filter((p) => p !== state.pending.by).every((p) => state.accepts[p])) finish(state, state.pending.by);
    return;
  }
  if (wasTurn) startTurn(state);
}

function view(state, pid) {
  const me = state.order.indexOf(pid);
  const cur = current(state);
  const p = state.pending;
  const d = deadline(state);
  return {
    type: 'jacktionary',
    order: state.order,
    opts: state.opts,
    board: state.board.map((row) => row.map((x) => (x ? { l: x.l, blank: x.blank, move: x.move } : null))),
    premium: PREMIUM,
    values: VALUES,
    myRack: me >= 0 ? state.racks[pid] : null,
    rackCounts: Object.fromEntries(state.order.map((id) => [id, state.racks[id].length])),
    bagCount: state.bag.length,
    scores: state.scores,
    current: state.phase === 'playing' ? cur : null,
    myTurn: me >= 0 && state.phase === 'playing' && cur === pid,
    phase: state.phase,
    moves: state.moves,
    pending: p ? { by: p.by, words: p.words, score: p.score, cells: p.cells } : null,
    canChallenge: !!p && me >= 0 && p.by !== pid,
    accepts: state.accepts,
    skip: Object.keys(state.skip),
    lastMove: state.lastMove,
    log: state.log.slice(-30),
    timeLeftMs: d ? Math.max(0, d - Date.now()) : null,
    canExchange: state.bag.length >= RACK,
    finished: state.finished,
    aborted: !!state.aborted,
    winners: state.finished ? state.winners : null,
    final: state.finished ? state.final : null,
    outBy: state.finished ? state.outBy || null : null,
  };
}

module.exports = { meta, create, handle, view, removePlayer, deadline, timeout, resetClock, evaluate, PREMIUM, VALUES, COUNTS, SIZE };
