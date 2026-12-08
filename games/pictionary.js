// Pictionary — draw it, guess it. People only (no bots).
// The host chooses how to play:
//   'everyone' (3–12 players): players take turns drawing; everybody else guesses. Guess sooner
//      for more points (50–100); the drawer gets 25 for each player who guesses. The drawing
//      ends when everyone has guessed or time runs out.
//   'teams' (4+ players): a Blue and an Orange team take turns. Only the drawer's team guesses;
//      a right answer scores a point for the team and ends the turn.
// The drawer picks one of three words. Guessers see blanks for the letters, and one letter is
// revealed halfway through. Typed guesses ignore case, spaces, "a/an/the" and plurals; a guess
// that's one letter off gets a private "so close!". Answers said out loud over voice chat count
// too: the drawer taps "Someone said it!" and picks who.
// Drawings stream live: the server relays each stroke segment to the room (see server.js
// 'draw:seg') and keeps every stroke so anyone joining or reconnecting sees the whole picture.
const fs = require('fs');
const path = require('path');
const { shuffle } = require('./rng');

const meta = {
  id: 'pictionary',
  name: 'Pictionary',
  minPlayers: 3,
  maxPlayers: 12,
  defaultOptions: { mode: 'everyone', seconds: 80, rounds: 2, words: 'mixed' },
  noBots: true,
};
const SECONDS = [60, 80, 100, 120];
const ROUNDS = [1, 2, 3];
const CHOOSE_SECONDS = 20;
const TEAM = { A: 'Blue', B: 'Orange' };

// ---- words ----
const WORDS = { easy: [], medium: [], hard: [] };
{
  let sec = null;
  for (const raw of fs.readFileSync(path.join(__dirname, 'pictionary', 'words.txt'), 'utf8').split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l.startsWith('#')) continue;
    const m = l.match(/^\[(\w+)\]$/);
    if (m) { sec = WORDS[m[1].toLowerCase()] ? m[1].toLowerCase() : null; continue; }
    if (sec && !WORDS[sec].includes(l)) WORDS[sec].push(l);
  }
}
function poolFor(level) {
  if (level === 'easy') return WORDS.easy;
  if (level === 'hard') return [...WORDS.medium, ...WORDS.hard];
  return [...WORDS.easy, ...WORDS.medium, ...WORDS.hard];
}

// ---- guess checking ----
function norm(text) {
  return String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ').replace(/^\s*(a|an|the)\s+/, '').replace(/\s+/g, '');
}
function isMatch(guess, word) {
  const g = norm(guess);
  const w = norm(word);
  if (!g) return false;
  const v = (x) => [x, `${x}s`, `${x}es`, x.replace(/s$/, ''), x.replace(/es$/, '')];
  return v(g).some((x) => x === w);
}
function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}
const isClose = (guess, word) => { const g = norm(guess); const w = norm(word); return w.length >= 4 && editDistance(g, w) === 1; };

// ---- game ----
function create(playerIds, options = {}) {
  const opts = {
    mode: options.mode === 'teams' ? 'teams' : 'everyone',
    seconds: SECONDS.includes(Number(options.seconds)) ? Number(options.seconds) : 80,
    rounds: ROUNDS.includes(Number(options.rounds)) ? Number(options.rounds) : 2,
    words: ['easy', 'mixed', 'hard'].includes(options.words) ? options.words : 'mixed',
  };
  const state = {
    type: 'pictionary',
    order: shuffle([...playerIds]),
    opts,
    scores: Object.fromEntries(playerIds.map((id) => [id, 0])),
    teams: { A: [], B: [] },
    teamScores: { A: 0, B: 0 },
    turnTeam: 'A',
    giverIdx: { A: 0, B: 0 },
    drawerIdx: 0,
    turnsPlayed: 0,
    used: [],
    drawId: Math.floor(Math.random() * 1e6) * 1000, // unique per game
    strokes: [],
    strokeVersion: 0,
    history: [],
    choices: [],
    word: null,
    correct: [],
    guesses: [],
    phaseStarted: null,
    finished: false,
    log: [],
  };
  if (opts.mode === 'teams') {
    const ids = shuffle([...playerIds]);
    state.teams = { A: ids.filter((_, i) => i % 2 === 0), B: ids.filter((_, i) => i % 2 === 1) };
    state.phase = 'teams';
  } else {
    startChoosing(state);
  }
  return state;
}

const nameOf = (state, pid) => (state.names && state.names[pid]) || 'Someone';
const say = (state, t) => { state.log.push(t); if (state.log.length > 30) state.log.shift(); };
const teamOf = (state, pid) => (state.teams.A.includes(pid) ? 'A' : state.teams.B.includes(pid) ? 'B' : null);
const other = (t) => (t === 'A' ? 'B' : 'A');

function drawer(state) {
  if (state.opts.mode === 'teams') {
    const t = state.teams[state.turnTeam];
    return t.length ? t[state.giverIdx[state.turnTeam] % t.length] : null;
  }
  return state.order.length ? state.order[state.drawerIdx % state.order.length] : null;
}
function totalTurns(state) {
  if (state.opts.mode === 'teams') return state.opts.rounds * 2 * Math.max(state.teams.A.length, state.teams.B.length, 1);
  return state.opts.rounds * state.order.length;
}
// Who may guess this turn
function guessers(state) {
  const d = drawer(state);
  if (state.opts.mode === 'teams') return state.teams[state.turnTeam].filter((id) => id !== d);
  return state.order.filter((id) => id !== d);
}

function pickChoices(state) {
  const pool = poolFor(state.opts.words).filter((w) => !state.used.includes(w));
  const src = pool.length >= 3 ? pool : poolFor(state.opts.words);
  return shuffle([...src]).slice(0, 3);
}

function startChoosing(state) {
  state.phase = 'choosing';
  state.choices = pickChoices(state);
  state.word = null;
  state.correct = [];
  state.guesses = [];
  state.hint = [];
  state.strokes = [];
  state.strokeVersion += 1;
  state.drawId += 1;
  state.phaseStarted = Date.now();
}

function startDrawing(state, word) {
  state.word = word;
  state.used.push(word);
  state.choices = [];
  state.phase = 'drawing';
  state.phaseStarted = Date.now();
  // Hint: which letters will be revealed halfway (one, or none for very short words)
  const letters = [...word].map((ch, i) => (/[a-z]/i.test(ch) ? i : -1)).filter((i) => i >= 0);
  state.hintAt = letters.length > 3 ? letters[Math.floor(Math.random() * letters.length)] : -1;
  state.hintShown = false;
}

function endTurn(state, why) {
  if (state.phase !== 'drawing' && state.phase !== 'choosing') return;
  const d = drawer(state);
  if (state.phase === 'choosing') {
    // Drawer never picked: just move on without a drawing
    state.word = state.choices[0];
  }
  state.phase = 'reveal';
  state.phaseStarted = null;
  state.history.push({ drawer: d, word: state.word, correct: [...state.correct], team: state.opts.mode === 'teams' ? state.turnTeam : null });
  if (why === 'time') say(state, `⏰ Time’s up! The word was “${state.word}”.`);
  else if (why === 'left') say(state, `The drawer left. The word was “${state.word}”.`);
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  if (!state.order.includes(pid)) return { error: "You're not in this game." };
  const a = action || {};
  const d = drawer(state);
  switch (a.type) {
    // ---- team setup ----
    case 'switch': {
      if (state.phase !== 'teams') return { error: 'Teams are set once the game starts.' };
      const who = state.order.includes(a.pid) ? a.pid : pid;
      const t = teamOf(state, who);
      if (!t) return { error: 'Pick a player.' };
      state.teams[t] = state.teams[t].filter((x) => x !== who);
      state.teams[other(t)].push(who);
      return { ok: true };
    }
    case 'shuffle': {
      if (state.phase !== 'teams') return { error: 'Teams are set once the game starts.' };
      const ids = shuffle([...state.order]);
      state.teams = { A: ids.filter((_, i) => i % 2 === 0), B: ids.filter((_, i) => i % 2 === 1) };
      return { ok: true };
    }
    case 'begin':
      if (state.phase !== 'teams') return { error: 'The game has already started.' };
      if (state.teams.A.length < 2 || state.teams.B.length < 2) return { error: 'Each team needs at least 2 players.' };
      state.turnTeam = Math.random() < 0.5 ? 'A' : 'B';
      say(state, `The ${TEAM[state.turnTeam]} team draws first!`);
      startChoosing(state);
      return { ok: true };

    // ---- a turn ----
    case 'choose': {
      if (state.phase !== 'choosing') return { error: 'Not choosing now.' };
      if (pid !== d) return { error: 'Only the drawer picks the word.' };
      if (!state.choices.includes(a.word)) return { error: 'Pick one of the words.' };
      startDrawing(state, a.word);
      return { ok: true };
    }
    case 'undo': {
      if (state.phase !== 'drawing' || pid !== d) return { error: 'Only the drawer can do that.' };
      state.strokes.pop();
      state.strokeVersion += 1;
      return { ok: true };
    }
    case 'clear': {
      if (state.phase !== 'drawing' || pid !== d) return { error: 'Only the drawer can do that.' };
      state.strokes = [];
      state.strokeVersion += 1;
      return { ok: true };
    }
    case 'giveup': {
      if (state.phase !== 'drawing' || pid !== d) return { error: 'Only the drawer can do that.' };
      say(state, `${nameOf(state, pid)} gave up on “${state.word}”.`);
      endTurn(state, 'giveup');
      return { ok: true };
    }
    case 'guess': {
      if (state.phase !== 'drawing') return { error: 'No drawing to guess right now.' };
      if (pid === d) return { error: 'You’re the one drawing!' };
      if (!guessers(state).includes(pid)) return { error: 'It’s the other team’s turn to guess.' };
      if (state.correct.includes(pid)) return { error: 'You already got it!' };
      const text = String(typeof a.text === 'string' ? a.text : '').slice(0, 40).trim();
      if (!text) return { error: 'Type a guess.' };
      if (isMatch(text, state.word)) {
        gotIt(state, pid, false);
      } else {
        state.guesses.push({ pid, text, close: isClose(text, state.word) });
      }
      if (state.guesses.length > 40) state.guesses.shift();
      return { ok: true };
    }
    // The drawer heard someone say it out loud (voice chat) and gives them credit.
    case 'award': {
      if (state.phase !== 'drawing') return { error: 'No drawing going on.' };
      if (pid !== d) return { error: 'Only the drawer can do that.' };
      if (!guessers(state).includes(a.pid)) return { error: 'Pick someone who is guessing.' };
      if (state.correct.includes(a.pid)) return { ok: true, quiet: true }; // already counted
      gotIt(state, a.pid, true);
      return { ok: true };
    }
    case 'next': {
      if (state.phase !== 'reveal') return { error: 'The turn is still going.' };
      state.turnsPlayed += 1;
      if (state.opts.mode === 'teams') state.giverIdx[state.turnTeam] += 1;
      else state.drawerIdx += 1;
      if (state.turnsPlayed >= totalTurns(state)) {
        state.finished = true;
        state.phase = 'finished';
        if (state.opts.mode === 'teams') {
          const { A, B } = state.teamScores;
          state.winners = A === B ? ['A', 'B'] : [A > B ? 'A' : 'B'];
        } else {
          const best = Math.max(...state.order.map((id) => state.scores[id]));
          state.winners = state.order.filter((id) => state.scores[id] === best);
        }
        return { ok: true };
      }
      if (state.opts.mode === 'teams') state.turnTeam = other(state.turnTeam);
      startChoosing(state);
      return { ok: true };
    }
    default:
      return { error: 'Unknown action.' };
  }
}

// Someone got the word — typed (said = false) or said out loud and confirmed by the drawer.
function gotIt(state, pid, said) {
  const d = drawer(state);
  state.correct.push(pid);
  state.guesses.push({ pid, right: true, said });
  if (state.opts.mode === 'teams') {
    state.teamScores[state.turnTeam] += 1;
    say(state, `${nameOf(state, pid)} ${said ? 'said' : 'got'} it — “${state.word}”! +1 for the ${TEAM[state.turnTeam]} team.`);
    endTurn(state, 'got');
    return;
  }
  const left = Math.max(0, endsAt(state) - Date.now());
  const total = state.opts.seconds * secondMs();
  const pts = 50 + Math.round((50 * left) / total / 5) * 5;
  state.scores[pid] += pts;
  state.scores[d] += 25;
  if (guessers(state).every((id) => state.correct.includes(id))) {
    say(state, `Everyone guessed “${state.word}”!`);
    endTurn(state, 'all');
  }
}

// ---- live drawing (called by server.js; these don't trigger a full state broadcast) ----
const MAX_STROKES = 1500;
const MAX_POINTS = 60000;
// seg = { id, c, w, pts: [x, y, x, y, ...] } in a 1000 × 700 drawing space
function drawSegment(state, pid, seg) {
  if (state.phase !== 'drawing' || pid !== drawer(state)) return null;
  if (!seg || typeof seg !== 'object' || !Array.isArray(seg.pts)) return null;
  const pts = [];
  for (let i = 0; i + 1 < seg.pts.length && pts.length < 400; i += 2) {
    const x = Math.round(Number(seg.pts[i]));
    const y = Math.round(Number(seg.pts[i + 1]));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    pts.push(Math.max(0, Math.min(1000, x)), Math.max(0, Math.min(700, y)));
  }
  if (!pts.length) return null;
  const id = String(seg.id || '').slice(0, 24);
  const color = /^#[0-9a-fA-F]{6}$/.test(seg.c) ? seg.c : '#222222';
  const width = Math.max(2, Math.min(60, Math.round(Number(seg.w) || 6)));
  const total = state.strokes.reduce((n, s) => n + s.pts.length, 0);
  if (total + pts.length > MAX_POINTS * 2) return null;
  const last = state.strokes[state.strokes.length - 1];
  if (last && last.id === id) last.pts.push(...pts);
  else {
    if (state.strokes.length >= MAX_STROKES) return null;
    state.strokes.push({ id, c: color, w: width, pts });
  }
  return { drawId: state.drawId, id, c: last && last.id === id ? last.c : color, w: last && last.id === id ? last.w : width, pts };
}
function drawing(state) {
  return { drawId: state.drawId, version: state.strokeVersion, strokes: state.strokes };
}

// ---- timers ----
function secondMs() { return Number(process.env.PIC_MS_PER_SECOND) || 1000; }
// When the drawing ends (shown as the clock)
function endsAt(state) {
  if (state.finished || !state.phaseStarted) return null;
  if (state.phase === 'drawing') return state.phaseStarted + state.opts.seconds * secondMs();
  if (state.phase === 'choosing') return state.phaseStarted + CHOOSE_SECONDS * secondMs();
  return null;
}
// The next time the server has to act: halfway (to show a letter), then the end.
function deadline(state) {
  if (state.finished || !state.phaseStarted) return null;
  if (state.phase === 'drawing' && !state.hintShown && state.hintAt >= 0) return state.phaseStarted + (state.opts.seconds * secondMs()) / 2;
  if (state.phase === 'drawing') return state.phaseStarted + state.opts.seconds * secondMs();
  if (state.phase === 'choosing') return state.phaseStarted + CHOOSE_SECONDS * secondMs();
  return null;
}
function timeout(state) {
  if (state.phase === 'drawing' && !state.hintShown && state.hintAt >= 0) { state.hintShown = true; return; }
  if (state.phase === 'choosing') { startDrawing(state, state.choices[Math.floor(Math.random() * state.choices.length)]); return; }
  if (state.phase === 'drawing') endTurn(state, 'time');
}
function resetClock(state) { if (state.phase === 'drawing' || state.phase === 'choosing') { state.phaseStarted = Date.now(); state.hintShown = false; } }
function resume(state) { resetClock(state); }

function removePlayer(state, pid) {
  const wasDrawer = pid === drawer(state);
  if (wasDrawer && (state.phase === 'drawing' || state.phase === 'choosing')) endTurn(state, 'left');
  const idx = state.order.indexOf(pid);
  if (idx >= 0) {
    state.order.splice(idx, 1);
    if (state.opts.mode !== 'teams' && idx < state.drawerIdx % (state.order.length + 1)) state.drawerIdx = Math.max(0, state.drawerIdx - 1);
  }
  const t = teamOf(state, pid);
  if (t) state.teams[t] = state.teams[t].filter((x) => x !== pid);
  delete state.scores[pid];
  const teamsBroken = state.opts.mode === 'teams' && state.phase !== 'teams' && (!state.teams.A.length || !state.teams.B.length);
  if (state.order.length < 2 || teamsBroken) {
    state.finished = true;
    state.aborted = true;
    state.phase = 'finished';
    state.winners = state.opts.mode === 'teams' ? ['A', 'B'] : [...state.order];
    return;
  }
  if (state.phase === 'drawing' && state.opts.mode === 'everyone' && guessers(state).length && guessers(state).every((id) => state.correct.includes(id))) endTurn(state, 'all');
}

function view(state, pid) {
  const d = drawer(state);
  const isDrawer = pid === d;
  const done = state.phase === 'reveal' || state.phase === 'finished';
  const halfway = state.phase === 'drawing' && state.hintShown;
  let blanks = null;
  if (state.word && !isDrawer && !done) {
    blanks = [...state.word].map((ch, i) => (!/[a-z]/i.test(ch) ? ch : halfway && i === state.hintAt ? ch : '_'));
  }
  const dl = endsAt(state);
  return {
    type: 'pictionary',
    order: state.order,
    opts: state.opts,
    phase: state.phase,
    drawer: d,
    amDrawer: isDrawer,
    choices: isDrawer && state.phase === 'choosing' ? state.choices : [],
    word: isDrawer || done || state.correct.includes(pid) ? state.word : null,
    blanks,
    canGuess: state.phase === 'drawing' && !isDrawer && guessers(state).includes(pid) && !state.correct.includes(pid),
    correct: state.correct,
    guessers: state.phase === 'drawing' ? guessers(state) : [],
    // Wrong guesses are shown to everyone; "so close!" only to the person who typed it.
    guesses: state.guesses.filter((g) => g.right || !g.close || g.pid === pid).slice(-12),
    scores: state.scores,
    teams: state.teams,
    teamScores: state.teamScores,
    turnTeam: state.turnTeam,
    myTeam: teamOf(state, pid),
    drawId: state.drawId,
    strokeVersion: state.strokeVersion,
    strokeCount: state.strokes.length,
    turnsPlayed: state.turnsPlayed,
    totalTurns: totalTurns(state),
    history: state.history,
    timeLeftMs: dl ? Math.max(0, dl - Date.now()) : null,
    log: state.log.slice(-4),
    current: state.phase === 'choosing' || state.phase === 'drawing' ? d : null,
    myTurn: (state.phase === 'choosing' && isDrawer),
    finished: state.finished,
    aborted: !!state.aborted,
    winners: state.finished ? state.winners : null,
  };
}

module.exports = { meta, create, handle, view, removePlayer, deadline, timeout, resetClock, resume, drawSegment, drawing, isMatch, isClose, WORDS };
