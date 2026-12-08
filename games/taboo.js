// Taboo — a team word-guessing game for 4 or more people (no bots).
// - Players split into two teams. Teams take turns; on a turn one player is the clue-giver.
// - The clue-giver sees a card: a word to get their team to say, plus five "taboo" words they
//   may not say. They give clues (out loud over voice chat) for a timed turn.
// - Teammates guess out loud or type guesses (typed guesses are checked automatically).
//   The clue-giver taps "Got it" when their team says the word, or "Skip" to pass.
// - The other team sees the card too, and taps "Buzz" if the clue-giver says a taboo word
//   (or part of the word itself): the card is lost and the other team gets a point.
// - Got it = +1 for the clue team. Skips are free unless the host turns on "skips cost a point"
//   (then the other team gets a point).
// - Host options: seconds per turn (45/60/90), rounds (every player gives clues 1, 2 or 3
//   times), skip rule. The team with more points at the end wins.
const fs = require('fs');
const path = require('path');
const { shuffle } = require('./rng');

const meta = {
  id: 'taboo',
  name: 'Taboo',
  minPlayers: 4,
  maxPlayers: 12,
  defaultOptions: { seconds: 60, rounds: 2, skips: 'free' },
  noBots: true,
};
const SECONDS = [45, 60, 90];
const ROUNDS = [1, 2, 3];

const CARDS = fs.readFileSync(path.join(__dirname, 'taboo', 'cards.txt'), 'utf8')
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#'))
  .map((l) => l.split('|').map((x) => x.trim()))
  .filter((p) => p.length === 6)
  .map(([word, ...taboo]) => ({ word, taboo }));

// Typed guesses: ignore case, accents, punctuation, a leading "a/an/the" and a plural "s".
function norm(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/^\s*(a|an|the)\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}
function isMatch(guess, word) {
  const g = norm(guess);
  const w = norm(word);
  if (!g) return false;
  const squash = (x) => x.replace(/ /g, '');
  const variants = (x) => [x, `${x}s`, `${x}es`, x.replace(/s$/, ''), x.replace(/es$/, '')];
  return variants(squash(g)).some((v) => v === squash(w));
}

function create(playerIds, options = {}) {
  const opts = {
    seconds: SECONDS.includes(Number(options.seconds)) ? Number(options.seconds) : 60,
    rounds: ROUNDS.includes(Number(options.rounds)) ? Number(options.rounds) : 2,
    skips: options.skips === 'cost' ? 'cost' : 'free',
  };
  const state = {
    type: 'taboo',
    order: [...playerIds],
    opts,
    teams: { A: [], B: [] },
    scores: { A: 0, B: 0 },
    phase: 'teams',
    turnTeam: 'A',
    giverIdx: { A: 0, B: 0 },
    turnsPlayed: 0,
    deck: shuffle(CARDS.map((_, i) => i)),
    deckPos: 0,
    card: null,
    turnStarted: null,
    results: [],
    guesses: [],
    history: [],
    finished: false,
    log: [],
  };
  splitTeams(state);
  return state;
}

const nameOf = (state, pid) => (state.names && state.names[pid]) || 'Someone';
const say = (state, text) => { state.log.push(text); if (state.log.length > 30) state.log.shift(); };
const teamOf = (state, pid) => (state.teams.A.includes(pid) ? 'A' : state.teams.B.includes(pid) ? 'B' : null);
const other = (t) => (t === 'A' ? 'B' : 'A');
const TEAM = { A: 'Blue', B: 'Orange' };
const giver = (state) => {
  const t = state.teams[state.turnTeam];
  return t.length ? t[state.giverIdx[state.turnTeam] % t.length] : null;
};
const totalTurns = (state) => state.opts.rounds * 2 * Math.max(state.teams.A.length, state.teams.B.length, 1);

function splitTeams(state) {
  const ids = shuffle([...state.order]);
  state.teams = { A: ids.filter((_, i) => i % 2 === 0), B: ids.filter((_, i) => i % 2 === 1) };
}

function drawCard(state) {
  if (state.deckPos >= state.deck.length) { state.deck = shuffle(CARDS.map((_, i) => i)); state.deckPos = 0; }
  state.card = state.deck[state.deckPos++];
}

function endTurn(state, why) {
  if (state.phase !== 'turn') return;
  state.phase = 'review';
  state.card = null;
  state.turnStarted = null;
  const got = state.results.filter((r) => r.result === 'got').length;
  state.history.push({ team: state.turnTeam, giver: giver(state), results: [...state.results] });
  say(state, `${why === 'time' ? '⏰ Time’s up! ' : ''}${nameOf(state, giver(state))} got ${got} word${got === 1 ? '' : 's'} for the ${TEAM[state.turnTeam]} team.`);
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  if (!state.order.includes(pid)) return { error: "You're not in this game." };
  const a = action || {};
  const myTeam = teamOf(state, pid);

  switch (a.type) {
    case 'switch': {
      if (state.phase !== 'teams') return { error: 'Teams are set once the game starts.' };
      const who = state.order.includes(a.pid) ? a.pid : pid;
      const t = teamOf(state, who);
      if (!t) return { error: 'Pick a player.' };
      state.teams[t] = state.teams[t].filter((x) => x !== who);
      state.teams[other(t)].push(who);
      return { ok: true };
    }
    case 'shuffle':
      if (state.phase !== 'teams') return { error: 'Teams are set once the game starts.' };
      splitTeams(state);
      return { ok: true };
    case 'begin':
      if (state.phase !== 'teams') return { error: 'The game has already started.' };
      if (state.teams.A.length < 2 || state.teams.B.length < 2) return { error: 'Each team needs at least 2 players.' };
      state.phase = 'ready';
      state.turnTeam = Math.random() < 0.5 ? 'A' : 'B';
      say(state, `The ${TEAM[state.turnTeam]} team goes first!`);
      return { ok: true };

    case 'start':
      if (state.phase !== 'ready') return { error: 'Wait a moment.' };
      if (pid !== giver(state)) return { error: `It's ${nameOf(state, giver(state))}'s turn to give clues.` };
      state.phase = 'turn';
      state.turnStarted = Date.now();
      state.results = [];
      state.guesses = [];
      drawCard(state);
      return { ok: true };

    case 'got':
    case 'skip': {
      if (state.phase !== 'turn') return { error: 'No turn is going on.' };
      if (pid !== giver(state)) return { error: 'Only the clue-giver can do that.' };
      if (a.card !== undefined && a.card !== state.deckPos) return { ok: true, quiet: true }; // a double tap: that card is already done
      const word = CARDS[state.card].word;
      if (a.type === 'got') state.scores[state.turnTeam] += 1;
      else if (state.opts.skips === 'cost') state.scores[other(state.turnTeam)] += 1;
      state.results.push({ word, result: a.type });
      drawCard(state);
      return { ok: true };
    }

    case 'buzz': {
      if (state.phase !== 'turn') return { error: 'No turn is going on.' };
      if (myTeam !== other(state.turnTeam)) return { error: 'Only the other team can buzz.' };
      if (a.card !== undefined && a.card !== state.deckPos) return { ok: true, quiet: true }; // someone already buzzed this card
      const word = CARDS[state.card].word;
      state.scores[myTeam] += 1;
      state.results.push({ word, result: 'buzz', by: pid });
      say(state, `🚨 ${nameOf(state, pid)} buzzed ${nameOf(state, giver(state))} on “${word}”!`);
      drawCard(state);
      return { ok: true };
    }

    case 'guess': {
      if (state.phase !== 'turn') return { error: 'No turn is going on.' };
      if (myTeam !== state.turnTeam || pid === giver(state)) return { error: 'Only the clue-giver’s teammates guess.' };
      const text = String(a.text || '').slice(0, 40).trim();
      if (!text) return { error: 'Type a guess.' };
      const word = CARDS[state.card].word;
      if (isMatch(text, word)) {
        state.scores[state.turnTeam] += 1;
        state.results.push({ word, result: 'got', by: pid });
        state.guesses.push({ pid, text, right: true });
        drawCard(state);
      } else {
        state.guesses.push({ pid, text, right: false });
      }
      if (state.guesses.length > 12) state.guesses.shift();
      return { ok: true };
    }

    case 'next': {
      if (state.phase !== 'review') return { error: 'The turn is still going.' };
      state.turnsPlayed += 1;
      state.giverIdx[state.turnTeam] += 1;
      if (state.turnsPlayed >= totalTurns(state)) {
        state.finished = true;
        state.phase = 'finished';
        const { A, B } = state.scores;
        state.winners = A === B ? ['A', 'B'] : [A > B ? 'A' : 'B'];
        return { ok: true };
      }
      state.turnTeam = other(state.turnTeam);
      state.phase = 'ready';
      state.results = [];
      state.guesses = [];
      return { ok: true };
    }

    default:
      return { error: 'Unknown action.' };
  }
}

// The turn clock (the server calls these).
function deadline(state) {
  if (state.phase !== 'turn' || !state.turnStarted) return null;
  const second = Number(process.env.TABOO_MS_PER_SECOND) || 1000;
  return state.turnStarted + state.opts.seconds * second;
}
function timeout(state) { endTurn(state, 'time'); }
// A reopened saved game (or a room everyone left) doesn't keep a turn running.
function resetClock(state) { if (state.phase === 'turn') endTurn(state, 'stopped'); }
function resume(state) { resetClock(state); }

function removePlayer(state, pid) {
  const t = teamOf(state, pid);
  const wasGiver = pid === giver(state);
  if (wasGiver && state.phase === 'turn') endTurn(state, 'left');
  state.order = state.order.filter((x) => x !== pid);
  if (t) {
    const idx = state.teams[t].indexOf(pid);
    state.teams[t].splice(idx, 1);
    if (idx < state.giverIdx[t] % (state.teams[t].length + 1)) state.giverIdx[t] = Math.max(0, state.giverIdx[t] - 1);
  }
  if (state.phase !== 'teams' && (state.teams.A.length < 1 || state.teams.B.length < 1 || state.order.length < 3)) {
    state.finished = true;
    state.aborted = true;
    state.phase = 'finished';
    const { A, B } = state.scores;
    state.winners = A === B ? ['A', 'B'] : [A > B ? 'A' : 'B'];
  }
}

function view(state, pid) {
  const g = giver(state);
  const myTeam = teamOf(state, pid);
  // The clue team (except the clue-giver) must not see the card.
  const canSee = state.phase === 'turn' && (pid === g || myTeam !== state.turnTeam);
  const card = canSee && state.card !== null ? CARDS[state.card] : null;
  return {
    type: 'taboo',
    order: state.order,
    opts: state.opts,
    phase: state.phase,
    teams: state.teams,
    scores: state.scores,
    turnTeam: state.turnTeam,
    giver: g,
    myTeam,
    amGiver: pid === g,
    card,
    cardNo: state.deckPos,
    timeLeftMs: deadline(state) ? Math.max(0, deadline(state) - Date.now()) : null,
    results: state.results,
    guesses: state.guesses,
    turnsPlayed: state.turnsPlayed,
    totalTurns: totalTurns(state),
    history: state.history,
    log: state.log.slice(-6),
    current: state.phase === 'ready' || state.phase === 'turn' ? g : null,
    myTurn: (state.phase === 'ready' || state.phase === 'turn') && pid === g,
    finished: state.finished,
    aborted: !!state.aborted,
    winners: state.finished ? state.winners : null,
  };
}

module.exports = { meta, create, handle, view, removePlayer, deadline, timeout, resetClock, resume, isMatch, norm, CARDS };
