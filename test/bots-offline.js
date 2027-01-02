// Bots play the real game rules directly (no server): every move must be legal, and in head-
// to-head games Hard should beat Normal and Normal should beat Easy.
// Run: node test/bots-offline.js [scale]   (scale 1 = quick, 3 = thorough)
const assert = require('assert');
const bots = require('../games/bots');
const GAMES = Object.fromEntries(bots.games.map((g) => [g, require(`../games/${g}`)]));
const SCALE = Number(process.argv[2] || 1);

// Play one game; returns { game, winnersByLevel } — levels[k] is the level of seat k.
function play(type, levels, options = {}, { rounds = 0 } = {}) {
  const mod = GAMES[type];
  const ids = levels.map((_, k) => `p${k}`);
  const g = mod.create(ids, options);
  g.names = Object.fromEntries(ids.map((id) => [id, id]));
  g.botIds = [...ids];
  const levelOf = (id) => levels[Number(id.slice(1))];
  const roundWins = [];
  let steps = 0;
  while (!g.finished) {
    if (++steps > 60000) throw new Error(`${type}: game did not finish`);
    if (g.phase === 'trickEnd' && mod.resume) { mod.resume(g); continue; }
    if (g.phase === 'roundEnd') {
      if (type === 'uno') { roundWins.push(levelOf(g.roundWinner)); if (roundWins.length >= rounds) break; }
      assert.ok(mod.handle(g, ids[0], { type: 'next' }).ok);
      continue;
    }
    let pick = null;
    for (const id of ids) {
      const a = bots.decide(type, mod.view(g, id), levelOf(id), id);
      if (!a) continue;
      if (a._priority) { pick = { id, a }; break; }
      if (!pick) pick = { id, a };
    }
    if (!pick) {
      if (mod.deadline && mod.deadline(g)) { mod.timeout(g); continue; }
      throw new Error(`${type}: nobody could move in phase ${g.phase}`);
    }
    const { _priority, _fast, ...action } = pick.a;
    const r = mod.handle(g, pick.id, action);
    // Catching / calling Rummy can lose a race to another bot; anything else must be legal.
    if (!r.ok && !['catch', 'callRummy'].includes(action.type)) {
      throw new Error(`${type} ${levelOf(pick.id)} bot made an illegal move ${JSON.stringify(action)}: ${r.error}`);
    }
    if (r.pause && mod.resume) mod.resume(g);
  }
  if (type === 'uno') return { roundWins };
  const winners = g.winners || mod.view(g, ids[0]).winners || (g.winningTeam !== undefined ? g.teams[g.winningTeam] : []);
  return { game: g, winners: (winners || []).map(levelOf) };
}

// Head to head: share of wins for level a (ties split).
function match(type, a, b, players, n, options) {
  let aWins = 0; let total = 0;
  for (let i = 0; i < n; i++) {
    const levels = Array.from({ length: players }, (_, k) => ((k + i) % 2 === 0 ? a : b));
    if (type === 'spades') { levels[0] = levels[2] = a; levels[1] = levels[3] = b; }
    const res = play(type, levels, options, { rounds: 20 });
    if (type === 'uno') { res.roundWins.forEach((w) => { aWins += w === a ? 1 : 0; total++; }); continue; }
    const ws = res.winners;
    if (ws.length) { aWins += ws.filter((w) => w === a).length / ws.length; total++; }
  }
  return Math.round((100 * aWins) / Math.max(1, total));
}

const only = process.argv[3] ? process.argv[3].split(',') : null;
const plan = [
  ['yahtzee', 2, 60, {}],
  ['ohhell', 4, 40, { mode: 'down', maxCards: 7 }],
  ['ohhell', 10, 6, { mode: 'updown' }],
  ['ohhell', 12, 6, { mode: 'updown' }],
  ['uno', 4, 10, {}],
  ['uno', 15, 3, {}],
  ['flip7', 4, 60, {}],
  ['flip7', 4, 60, { version: 'vengeance' }],
  ['flip7', 4, 40, { version: 'brutal' }],
  ['mao', 5, 60, {}],
  ['wahoo', 4, 60, { passing: 'noPassOwn', marbles: 4 }],
  ['spades', 4, 60, { nil: 'nil', target: 300 }],
  ['spades', 4, 20, { nil: 'blind', target: 500, ten200: 'on' }],
  ['hearts', 4, 60, {}],
  ['rummy', 4, 40, { length: 100, callRummy: true }],
  ['jacktionary', 2, 16, { check: 'auto' }],
  ['jacktionary', 2, 8, { check: 'challenge' }],
  ['president', 4, 80, { target: 20 }],
  ['president', 5, 40, { target: 20 }],
  ['mexicantrain', 4, 30, { rounds: 4 }],
  ['mancala', 2, 60, { seeds: 4 }],
  ['chess', 2, 2, {}],
  ['spite', 2, 60, { payoff: 20 }],
  ['spite', 4, 20, { payoff: 13 }],
  ['holdem', 2, 30, { mode: 'tournament', chips: 1000, blindsUp: 10 }],
  ['holdem', 4, 16, { mode: 'tournament', chips: 1000, blindsUp: 10 }],
];
const t0 = Date.now();
for (const [type, players, n0, options] of plan) {
  if (only && !only.includes(type)) continue;
  const n = Math.max(2, Math.round(n0 * SCALE));
  const t = Date.now();
  const r1 = match(type, 'normal', 'easy', players, n, options);
  const r2 = match(type, 'hard', 'normal', players, n, options);
  const r3 = match(type, 'hard', 'easy', players, n, options);
  const label = `${type}${options.check ? ` (${options.check})` : ''}${options.version ? ` (${options.version})` : ''}`.padEnd(24);
  console.log(`${label} Normal beats Easy ${String(r1).padStart(3)}% · Hard beats Normal ${String(r2).padStart(3)}% · Hard beats Easy ${String(r3).padStart(3)}%   (${n} games each, ${((Date.now() - t) / 1000).toFixed(1)} s)`);
}
console.log(`\nEvery move was legal. (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
