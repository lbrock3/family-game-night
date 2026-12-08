// Balderdash — the bluffing dictionary game. 3–10 people (no bots).
// Each round:
//  1. Everyone sees the same strange (but real) word and secretly writes a made-up definition
//     that sounds believable.
//  2. All the fake definitions and the real one are shuffled together. Everyone votes for the
//     one they think is real (you can't vote for your own).
//  3. Reveal: +2 for picking the real definition, and +1 for every vote your fake got.
//     If you happen to write (almost word for word) the real definition, you get +3.
// Host options: number of rounds (5/8/10) and writing time (60/90/120 seconds, or no timer).
// The voting gets a minute when the timer is on. A phase ends early once everyone is done.
const fs = require('fs');
const path = require('path');
const { shuffle } = require('./rng');

const meta = {
  id: 'balderdash',
  name: 'Balderdash',
  minPlayers: 3,
  maxPlayers: 10,
  defaultOptions: { rounds: 8, seconds: 90 },
  noBots: true,
};
const ROUNDS = [5, 8, 10];
const SECONDS = [0, 60, 90, 120];
const VOTE_SECONDS = 60;
const MAX_LEN = 160;

const WORDS = fs.readFileSync(path.join(__dirname, 'balderdash', 'words.txt'), 'utf8')
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#') && l.includes('|'))
  .map((l) => { const i = l.indexOf('|'); return { word: l.slice(0, i).trim(), def: l.slice(i + 1).trim() }; })
  .filter((w) => w.word && w.def);

const norm = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\b(a|an|the|to|of)\b/g, ' ').replace(/\s+/g, ' ').trim();

function create(playerIds, options = {}) {
  const state = {
    type: 'balderdash',
    order: [...playerIds],
    opts: {
      rounds: ROUNDS.includes(Number(options.rounds)) ? Number(options.rounds) : 8,
      seconds: SECONDS.includes(Number(options.seconds)) ? Number(options.seconds) : 90,
    },
    deck: shuffle(WORDS.map((_, i) => i)),
    deckPos: 0,
    round: 0,
    scores: Object.fromEntries(playerIds.map((id) => [id, 0])),
    history: [],
    finished: false,
    log: [],
  };
  newRound(state);
  return state;
}

const nameOf = (state, pid) => (state.names && state.names[pid]) || 'Someone';

function newRound(state) {
  state.round += 1;
  if (state.deckPos >= state.deck.length) { state.deck = shuffle(WORDS.map((_, i) => i)); state.deckPos = 0; }
  state.wordIdx = state.deck[state.deckPos++];
  state.phase = 'writing';
  state.fakes = {};
  state.nailed = [];
  state.entries = [];
  state.votes = {};
  state.points = {};
  state.phaseStarted = Date.now();
}

function startVoting(state) {
  const real = WORDS[state.wordIdx].def;
  const byText = new Map();
  state.nailed = [];
  for (const [pid, text] of Object.entries(state.fakes)) {
    if (!state.order.includes(pid)) continue;
    const key = norm(text);
    if (key === norm(real)) { state.nailed.push(pid); continue; } // wrote the real one!
    if (!byText.has(key)) byText.set(key, { text, authors: [] });
    byText.get(key).authors.push(pid);
  }
  const entries = [...byText.values(), { text: real, authors: [], real: true }];
  shuffle(entries);
  state.entries = entries.map((e, i) => ({ id: `e${i}`, ...e }));
  state.votes = {};
  state.phase = 'voting';
  state.phaseStarted = Date.now();
  if (!voters(state).length) reveal(state);
}

// Everyone votes, except a player whose only option would be their own entry (it can't happen
// with the real one in the list, but keep it safe).
function voters(state) {
  return state.order.filter((pid) => state.entries.some((e) => !e.authors.includes(pid)));
}

function reveal(state) {
  const pts = Object.fromEntries(state.order.map((id) => [id, 0]));
  for (const pid of state.nailed) pts[pid] = (pts[pid] || 0) + 3;
  for (const [pid, eid] of Object.entries(state.votes)) {
    const e = state.entries.find((x) => x.id === eid);
    if (!e || !state.order.includes(pid)) continue;
    if (e.real) pts[pid] += 2;
    else for (const a of e.authors) if (a in pts) pts[a] += 1;
  }
  for (const id of state.order) state.scores[id] += pts[id];
  state.points = pts;
  state.phase = 'reveal';
  state.phaseStarted = null;
  state.history.push({ round: state.round, word: WORDS[state.wordIdx].word, pts });
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  if (!state.order.includes(pid)) return { error: "You're not in this game." };
  const a = action || {};
  switch (a.type) {
    case 'write': {
      if (state.phase !== 'writing') return { error: 'Writing time is over.' };
      const text = String(typeof a.text === 'string' ? a.text : '').replace(/\s+/g, ' ').trim().slice(0, MAX_LEN);
      if (text.length < 3) return { error: 'Write a definition first.' };
      state.fakes[pid] = text;
      if (state.order.every((id) => state.fakes[id])) startVoting(state);
      return { ok: true };
    }
    case 'vote': {
      if (state.phase !== 'voting') return { error: 'It isn’t time to vote.' };
      const e = state.entries.find((x) => x.id === a.id);
      if (!e) return { error: 'Pick a definition.' };
      if (e.authors.includes(pid)) return { error: 'You can’t vote for your own definition!' };
      state.votes[pid] = e.id;
      if (voters(state).every((id) => state.votes[id])) reveal(state);
      return { ok: true };
    }
    case 'next': {
      if (state.phase !== 'reveal') return { error: 'The round isn’t over yet.' };
      if (state.round >= state.opts.rounds) {
        state.finished = true;
        state.phase = 'finished';
        const best = Math.max(...state.order.map((id) => state.scores[id]));
        state.winners = state.order.filter((id) => state.scores[id] === best);
        return { ok: true };
      }
      newRound(state);
      return { ok: true };
    }
    default:
      return { error: 'Unknown action.' };
  }
}

// ---- timers (the server calls these) ----
function deadline(state) {
  if (state.finished || !state.opts.seconds || !state.phaseStarted) return null;
  const second = Number(process.env.BD_MS_PER_SECOND) || 1000;
  if (state.phase === 'writing') return state.phaseStarted + state.opts.seconds * second;
  if (state.phase === 'voting') return state.phaseStarted + VOTE_SECONDS * second;
  return null;
}
function timeout(state) {
  if (state.phase === 'writing') startVoting(state);
  else if (state.phase === 'voting') reveal(state);
}
// A reopened saved game (or a room everyone left) gets a fresh clock.
function resetClock(state) { if (state.phase === 'writing' || state.phase === 'voting') state.phaseStarted = Date.now(); }
function resume(state) { resetClock(state); }

function removePlayer(state, pid) {
  state.order = state.order.filter((x) => x !== pid);
  delete state.fakes[pid];
  delete state.votes[pid];
  delete state.scores[pid];
  for (const e of state.entries) e.authors = e.authors.filter((x) => x !== pid);
  if (state.order.length < 2) {
    state.finished = true;
    state.aborted = true;
    state.phase = 'finished';
    state.winners = [...state.order];
    return;
  }
  if (state.phase === 'writing' && state.order.every((id) => state.fakes[id])) startVoting(state);
  else if (state.phase === 'voting' && voters(state).every((id) => state.votes[id])) reveal(state);
}

function view(state, pid) {
  const w = WORDS[state.wordIdx];
  const showAll = state.phase === 'reveal' || state.phase === 'finished';
  const d = deadline(state);
  return {
    type: 'balderdash',
    order: state.order,
    opts: state.opts,
    phase: state.phase,
    round: state.round,
    word: w.word,
    myFake: state.fakes[pid] || null,
    written: state.order.filter((id) => state.fakes[id]),
    // While voting nobody sees who wrote what — only which one is yours.
    entries: state.phase === 'voting' || showAll
      ? state.entries.map((e) => (showAll
        ? { id: e.id, text: e.text, real: !!e.real, authors: e.authors, voters: Object.keys(state.votes).filter((v) => state.votes[v] === e.id) }
        : { id: e.id, text: e.text, mine: e.authors.includes(pid) }))
      : [],
    myVote: state.votes[pid] || null,
    voted: Object.keys(state.votes),
    voters: state.phase === 'voting' ? voters(state) : [],
    nailed: showAll ? state.nailed : [],
    realDef: showAll ? w.def : null,
    points: showAll ? state.points : {},
    scores: state.scores,
    history: state.history,
    timeLeftMs: d ? Math.max(0, d - Date.now()) : null,
    current: null,
    myTurn: (state.phase === 'writing' && !state.fakes[pid]) || (state.phase === 'voting' && !state.votes[pid] && voters(state).includes(pid)),
    finished: state.finished,
    aborted: !!state.aborted,
    winners: state.finished ? state.winners : null,
  };
}

module.exports = { meta, create, handle, view, removePlayer, deadline, timeout, resetClock, resume, WORDS };
