// Bots play the real game rules directly (no server), many games, to check that every
// move is legal and that Hard > Normal > Easy. Run: node test/bots-offline.js [games]
const assert = require('assert');
const bots = require('../games/bots');
const GAMES = { hearts: require('../games/hearts'), spades: require('../games/spades') };
const N = Number(process.argv[2] || 200);

function playGame(type, levels, options = {}) {
  const mod = GAMES[type];
  const ids = ['p0', 'p1', 'p2', 'p3'];
  const g = mod.create(ids, options);
  g.names = Object.fromEntries(ids.map((id) => [id, id]));
  let steps = 0;
  while (!g.finished) {
    if (++steps > 20000) throw new Error('game did not finish');
    if (g.phase === 'trickEnd') { mod.resume(g); continue; }
    if (g.phase === 'roundEnd') { assert.ok(mod.handle(g, 'p0', { type: 'next' }).ok); continue; }
    let acted = false;
    for (const [k, id] of ids.entries()) {
      const a = bots.decide(type, mod.view(g, id), levels[k], id);
      if (!a) continue;
      const r = mod.handle(g, id, a);
      assert.ok(r.ok, `${type} ${levels[k]} made an illegal move ${JSON.stringify(a)}: ${r.error}`);
      acted = true;
      break;
    }
    if (!acted) throw new Error(`${type}: nobody could move in phase ${g.phase}`);
  }
  return g;
}

function heartsMatch(a, b) {
  // seats alternate levels a,b,a,b; lower score is better
  let aPts = 0; let bPts = 0; let aWins = 0; let games = 0;
  for (let i = 0; i < N; i++) {
    const swap = i % 2;
    const lv = swap ? [b, a, b, a] : [a, b, a, b];
    const g = playGame('hearts', lv);
    const isA = (k) => lv[k] === a;
    g.order.forEach((id) => { const k = Number(id.slice(1)); if (isA(k)) aPts += g.scores[id]; else bPts += g.scores[id]; });
    if (g.winners.some((id) => isA(Number(id.slice(1))))) aWins++;
    games++;
  }
  return { aAvg: (aPts / (games * 2)).toFixed(1), bAvg: (bPts / (games * 2)).toFixed(1), aWinPct: Math.round((100 * aWins) / games) };
}

function spadesMatch(a, b, options) {
  // team 0 (seats 0 & 2 in order) is level a, team 1 is level b
  let aWins = 0;
  for (let i = 0; i < N; i++) {
    const lv = [a, b, a, b];
    const g = playGame('spades', lv, options);
    // order is not shuffled here: p0,p2 = team 0
    if (g.winningTeam === 0) aWins++;
  }
  return Math.round((100 * aWins) / N);
}

const t0 = Date.now();
console.log(`Hearts, ${N} games each (average final score per player; lower is better)`);
for (const [a, b] of [['normal', 'easy'], ['hard', 'easy'], ['hard', 'normal']]) {
  const r = heartsMatch(a, b);
  console.log(`  ${a.padEnd(6)} vs ${b.padEnd(6)}: ${a} ${r.aAvg} pts, ${b} ${r.bAvg} pts — ${a} has a winner in ${r.aWinPct}% of games`);
}
console.log(`Spades, ${N} games each (team win rate)`);
for (const opts of [{ nil: 'nil', target: 300 }, { nil: 'blind', target: 300 }, { nil: 'none', target: 300 }]) {
  for (const [a, b] of [['normal', 'easy'], ['hard', 'easy'], ['hard', 'normal']]) {
    console.log(`  [nil: ${opts.nil.padEnd(5)}] ${a.padEnd(6)} team vs ${b.padEnd(6)} team: ${a} wins ${spadesMatch(a, b, opts)}%`);
  }
}
console.log(`All moves legal. (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
