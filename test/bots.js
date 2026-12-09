// Bots over the network: people and bots play Hearts and Spades together, bots pause when
// everyone leaves, games with bots survive a restart, and the lobby rules hold.
// Run: node test/bots.js
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { io } = require('socket.io-client');
const bots = require('../games/bots');
const GAME_NAMES = { yahtzee: 'Yahtzee', ohhell: 'Oh Hell', uno: 'Uno', wahoo: 'Wahoo', rummy: 'Rummy', jacktionary: 'Scrabble', spades: 'Spades', hearts: 'Hearts', president: 'President', mexicantrain: 'Mexican Train', holdem: "Texas Hold 'Em", spite: 'Spite and Malice', mancala: 'Mancala', chess: 'Chess', boggle: 'Boggle', wumpus: 'Hunt the Wumpus', risk: 'Risk', oregon: 'The Oregon Trail' };

const PORT = 8113;
const URL = `http://localhost:${PORT}`;
const SAVE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fgn-bots-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server;
async function startServer() {
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), SAVE_DIR, DB_HOST: '', BOT_DELAY_MS: '15', PAUSE_SCALE: '0.01', OREGON_DAY_MS: '5', OREGON_HUNT_MS: '1500' }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((res, rej) => { server.stdout.on('data', (d) => { if (String(d).includes('running at')) res(); }); server.on('exit', rej); });
}
async function stopServer(sig = 'SIGTERM') { const p = new Promise((r) => server.once('exit', r)); server.kill(sig); await p; }
function client(name, token) {
  const s = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
  const c = { s, name, token: token || `tok-${name}-${Math.random()}`, state: null };
  s.on('state', (st) => { c.state = st; });
  c.emit = (ev, data) => new Promise((res) => s.emit(ev, data, (r) => res(r || {})));
  return c;
}
async function waitFor(fn, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(5); }
  throw new Error('timeout waiting');
}
// People play with the Normal bot's brain, through the normal action messages.
async function personMoves(people, type) {
  for (const p of people) {
    const g = p.state && p.state.game;
    if (!g || !g.order.includes(p.state.me)) continue;
    if (g.phase === 'roundEnd' && p === people[0]) { await p.emit('action', { type: 'next' }); return true; }
    const a = bots.decide(type, g, 'normal', p.state.me);
    if (a) { const r = await p.emit('action', a); if (r.ok) return true; }
  }
  return false;
}
async function playToEnd(people, type, { maxHands = 3, onHand } = {}) {
  const host = people[0];
  let hands = 0; let lastHand = null; let idle = 0;
  while (true) {
    const g = host.state.game;
    if (!g) throw new Error('game vanished');
    if (g.finished) return g;
    if (g.hand !== lastHand) { lastHand = g.hand; hands++; if (onHand) await onHand(hands); if (hands > maxHands) return g; }
    const moved = await personMoves(people, type);
    if (!moved) { idle++; await sleep(10); if (idle > 3000) throw new Error(`stuck in phase ${g.phase}`); } else idle = 0;
  }
}

(async () => {
  await startServer();
  const leon = client('Leon'); const jackie = client('Jackie');
  const made = await leon.emit('create', { name: 'Leon', token: leon.token });
  const code = made.code;
  await jackie.emit('join', { code, name: 'Jackie', token: jackie.token });
  await waitFor(() => leon.state && leon.state.room.players.length === 2);

  // --- lobby rules ---
  assert.ok((await leon.emit('setGame', { gameType: 'hearts' })).ok);
  assert.ok((await jackie.emit('addBot', { level: 'easy' })).error, 'only the host adds bots');
  assert.ok((await leon.emit('addBot', { level: 'genius' })).error, 'level must be easy/normal/hard');
  assert.ok((await leon.emit('addBot', { level: 'hard' })).ok);
  assert.ok((await leon.emit('addBot', { level: 'normal' })).ok);
  assert.ok((await leon.emit('addBot', { level: 'easy' })).error, 'table of 4 is full');
  await waitFor(() => leon.state.room.players.filter((p) => p.bot).length === 2);
  const botIds = leon.state.room.players.filter((p) => p.bot).map((p) => p.id);
  assert.deepStrictEqual(leon.state.room.players.filter((p) => p.bot).map((p) => p.bot).sort(), ['hard', 'normal']);
  assert.ok(leon.state.room.players.filter((p) => p.bot).every((p) => p.name.startsWith('🤖')));
  // too many for the game: 4 at the table but Spades needs exactly 4, Yahtzee allows 8 — fine;
  // adding a bot beyond a game's maximum is refused (checked above with Hearts).
  console.log('✓ Lobby: host-only, levels, full table');

  // --- Hearts: 2 people + Hard + Normal bot, to the end of the game ---
  await leon.emit('setGame', { gameType: 'hearts' });
  assert.ok((await leon.emit('start')).ok);
  await waitFor(() => leon.state.game && jackie.state.game);
  const gh = await playToEnd([leon, jackie], 'hearts', { maxHands: 100 });
  assert.ok(gh.finished && gh.winners.length);
  console.log(`✓ Hearts with 2 bots played to the end: ${gh.history.length} hands, scores ${gh.order.map((id) => `${leon.state.room.players.find((p) => p.id === id).name} ${gh.scores[id]}`).join(', ')}`);
  await leon.emit('endGame');

  // --- Spades: people are partners ---
  await leon.emit('setGame', { gameType: 'spades', options: { nil: 'nil', target: 250 } });
  assert.ok((await leon.emit('start')).ok);
  const gs0 = await waitFor(() => leon.state.game);
  const team = gs0.teams.find((t) => t.includes(leon.state.me));
  assert.ok(team.includes(jackie.state.me), 'Leon and Jackie are partners');
  console.log('✓ Spades: the two people are partners against the bots');

  // --- the host picks their partner ---
  await leon.emit('endGame');
  const botA = leon.state.room.players.find((p) => p.bot);
  for (let i = 0; i < 6; i++) {
    assert.ok((await leon.emit('setGame', { gameType: 'spades', options: { partner: botA.id } })).ok);
    assert.ok((await leon.emit('start')).ok);
    const g = await waitFor(() => leon.state.game && leon.state.game.type === 'spades' && leon.state.game);
    const t = g.teams.find((x) => x.includes(leon.state.me));
    assert.ok(t.includes(botA.id), 'host is partnered with the chosen bot');
    assert.ok(!t.includes(jackie.state.me));
    await leon.emit('endGame');
    await waitFor(() => !leon.state.game);
  }
  assert.ok((await leon.emit('setGame', { options: { partner: jackie.state.me } })).ok);
  assert.ok((await leon.emit('start')).ok);
  const gj = await waitFor(() => leon.state.game);
  assert.ok(gj.teams.find((x) => x.includes(leon.state.me)).includes(jackie.state.me), 'host picked Jackie');
  await leon.emit('endGame');
  await waitFor(() => !leon.state.game);
  assert.ok((await leon.emit('setGame', { options: { partner: 'someone-who-left' } })).ok);
  assert.ok((await leon.emit('start')).ok, 'an unknown partner falls back to automatic');
  const ga = await waitFor(() => leon.state.game);
  assert.ok(ga.teams.find((x) => x.includes(leon.state.me)).includes(jackie.state.me), 'automatic: people together');
  assert.ok(!('partner' in ga.opts), 'the partner choice is not part of the game rules');
  console.log('✓ Spades: the host chooses their partner (a bot or a person); unknown partner → automatic');

  // --- bots pause when every person leaves, continue when one comes back ---
  await waitFor(() => leon.state.game.phase === 'playing' || leon.state.game.phase === 'bidding');
  leon.s.close(); jackie.s.close();
  await sleep(300);
  const watcherState = await (async () => {
    // peek at the saved state without joining: nothing should move while nobody is there
    await sleep(500);
    return fs.readFileSync(path.join(SAVE_DIR, 'saved-games.json'), 'utf8');
  })();
  await sleep(500);
  assert.strictEqual(fs.readFileSync(path.join(SAVE_DIR, 'saved-games.json'), 'utf8'), watcherState, 'bots wait while nobody is in the room');
  console.log('✓ Bots wait while no person is in the room');

  // --- restart the server mid-game; bots come back with the game ---
  await stopServer();
  await startServer();
  const leon2 = client('Leon', leon.token); const jackie2 = client('Jackie', jackie.token);
  await waitFor(() => leon2.s.connected && jackie2.s.connected);
  assert.ok((await leon2.emit('join', { code, name: 'Leon', token: leon.token })).ok);
  assert.ok((await jackie2.emit('join', { code, name: 'Jackie', token: jackie.token })).ok);
  await waitFor(() => leon2.state && leon2.state.game);
  const restoredBots = leon2.state.room.players.filter((p) => p.bot);
  assert.strictEqual(restoredBots.length, 2);
  assert.ok(restoredBots.every((p) => p.connected));
  assert.deepStrictEqual(restoredBots.map((p) => p.id).sort(), botIds.sort());
  assert.strictEqual(leon2.state.room.openSeats.length, 0);
  const gsEnd = await playToEnd([leon2, jackie2], 'spades', { maxHands: 100 });
  assert.ok(gsEnd.finished);
  console.log(`✓ Spades with bots survived a restart and finished: ${gsEnd.history.length} hands, ${gsEnd.score.join(' to ')}`);
  await leon2.emit('endGame');

  // --- one person + 3 bots (each level) ---
  await leon2.emit('kick', { id: jackie2.state.me });
  await leon2.emit('setGame', { gameType: 'hearts' });
  assert.ok((await leon2.emit('addBot', { level: 'easy' })).ok);
  await waitFor(() => leon2.state.room.players.length === 4);
  assert.ok((await leon2.emit('start')).ok);
  await waitFor(() => leon2.state.game && leon2.state.game.type === 'hearts');
  const solo = await playToEnd([leon2], 'hearts', { maxHands: 2 });
  assert.ok(solo.hand >= 2);
  console.log('✓ One person can play Hearts against Easy, Normal and Hard bots');
  await leon2.emit('endGame');

  // --- every other game: one person and bots of all three levels ---
  const others = [
    ['yahtzee', {}, 3], ['ohhell', { mode: 'down', maxCards: 4 }, 4], ['uno', {}, 4], ['wahoo', { passing: 'noPassOwn', marbles: 4 }, 4],
    ['rummy', { length: 100, callRummy: true }, 4], ['jacktionary', { check: 'challenge', timer: 0 }, 3], ['jacktionary', { check: 'auto', timer: 0 }, 2], ['president', { target: 10 }, 5], ['mexicantrain', { rounds: 4 }, 6], ['holdem', { mode: 'tournament', chips: 1000, blindsUp: 5 }, 4], ['spite', { payoff: 13 }, 3], ['mancala', { seeds: 4 }, 2], ['chess', {}, 2], ['boggle', { rounds: 2, seconds: 60 }, 3], ['wumpus', { level: 'normal' }, 3], ['wumpus', { level: 'hard', turns: 'together', revive: 'off' }, 2], ['risk', { map: 'europe', goal: 'turns', rounds: 6 }, 3], ['risk', { map: 'duel', goal: 'missions', setup: 'pick' }, 2], ['oregon', { mode: 'family', level: 'normal' }, 3], ['oregon', { mode: 'train', level: 'easy' }, 3],
  ];
  for (const [type, options, seats] of others) {
    for (const b of leon2.state.room.players.filter((p) => p.bot)) await leon2.emit('kick', { id: b.id });
    await leon2.emit('setGame', { gameType: type, options });
    for (let k = 1; k < seats; k++) assert.ok((await leon2.emit('addBot', { level: ['easy', 'normal', 'hard'][(k - 1) % 3] })).ok);
    await waitFor(() => leon2.state.room.players.length === seats);
    assert.ok((await leon2.emit('start')).ok);
    await waitFor(() => leon2.state.game && leon2.state.game.type === type);
    let steps = 0; let idle = 0; let rounds = 0; let lastRound = null;
    while (!leon2.state.game.finished && steps < 4000) {
      const g = leon2.state.game;
      if (type === 'uno') { if (g.round !== lastRound) { lastRound = g.round; rounds++; } if (rounds > 2) break; }
      if (g.phase === 'roundEnd' || (type === 'boggle' && g.phase === 'review')) { await leon2.emit('action', { type: 'next' }); steps++; continue; }
      const a = g.order.includes(leon2.state.me) ? bots.decide(type, g, 'normal', leon2.state.me) : null;
      if (a) {
        const { _fast, _priority, _wait, ...action } = a;
        const before = leon2.state;
        const r = await leon2.emit('action', action);
        if (r.ok) await waitFor(() => leon2.state !== before, 3000).catch(() => {});
        if (r.error && !['catch', 'callRummy', 'challenge', 'accept'].includes(action.type) && !(type === 'boggle' && /already have|round is over/.test(r.error))) throw new Error(`${type}: ${r.error} ${JSON.stringify(action)}`);
        steps++; idle = 0;
      } else { idle++; await sleep(10); if (idle > 3000) throw new Error(`${type} stuck in phase ${g.phase}`); }
    }
    const g = leon2.state.game;
    console.log(`✓ ${GAME_NAMES[type]}${options.check ? ` (${options.check})` : ''} with ${seats - 1} bot${seats > 2 ? 's' : ''}: ${g.finished ? 'played to the end' : `${type === 'uno' ? `${rounds - 1} rounds` : `${steps} moves`} played`}`);
    await leon2.emit('endGame');
  }
  for (const b of leon2.state.room.players.filter((p) => p.bot)) await leon2.emit('kick', { id: b.id });
  await leon2.emit('setGame', { gameType: 'hearts' });
  assert.ok((await leon2.emit('addBot', { level: 'easy' })).ok);

  // --- when the last person leaves, a room with only bots closes ---
  leon2.s.emit('leave');
  await sleep(200);
  const again = client('Leon3');
  await waitFor(() => again.s.connected);
  const j = await again.emit('join', { code, name: 'Leon', token: again.token });
  assert.ok(j.error, 'room with only bots was closed');
  console.log('✓ A room left with only bots closes');

  [leon2, jackie2, again].forEach((c) => c.s.close());
  await stopServer();
  fs.rmSync(SAVE_DIR, { recursive: true, force: true });
  console.log('\nBot tests passed.');
  process.exit(0);
})().catch(async (e) => { console.error('TEST FAILED', e); try { server.kill('SIGKILL'); } catch { /* */ } process.exit(1); });
