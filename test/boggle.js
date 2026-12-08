// Boggle, end to end over real connections: words are checked (on the board, in the
// dictionary, long enough), other players' words stay hidden until the round ends, shared words
// cancel, "I'm done" ends a round early, the timer ends it otherwise, and a game finishes.
// Run: npm run test:boggle
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { io } = require('socket.io-client');
const B = require('../games/boggle');

const PORT = 8118;
const URL = `http://localhost:${PORT}`;
const SAVE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fgn-bg-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function client(name) {
  const s = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
  const c = { s, name, token: `tok-${name}-${Math.random()}`, state: null };
  s.on('state', (st) => { c.state = st; });
  c.emit = (ev, data) => new Promise((res) => { s.emit(ev, data, (r) => res(r || {})); setTimeout(() => res({ timeout: true }), 3000); });
  c.act = (a) => c.emit('action', a);
  return c;
}
async function waitFor(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(10); }
  throw new Error('timeout waiting');
}

(async () => {
  // Rules without a server
  assert.deepStrictEqual(B.findPath(['QU', 'I', 'T', 'E', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X'], 4, 'QUITE'), [0, 1, 2, 3]);
  assert.strictEqual(B.findPath(['C', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'A', 'T', 'X', 'X', 'X', 'X'], 4, 'CAT'), null, 'C and A don’t touch');
  assert.ok(B.findPath(['C', 'A', 'X', 'X', 'X', 'X', 'T', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X'], 4, 'CAT'), 'A and T touch diagonally');
  assert.strictEqual(B.findPath(['T', 'O', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X'], 4, 'TOT'), null, 'a die only once');
  assert.deepStrictEqual([3, 4, 5, 6, 7, 8, 12].map(B.POINTS), [1, 1, 2, 3, 5, 11, 11]);
  console.log('✓ Paths: touching dice only, each die once, "Qu" is one die; points by length');

  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), SAVE_DIR, DB_HOST: '', BOGGLE_MS_PER_SECOND: '20' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  server.stderr.on('data', (d) => { errors += d; });
  await new Promise((res) => server.stdout.on('data', (d) => { if (String(d).includes('running at')) res(); }));
  try {
    const a = client('Ann'); const b = client('Bo');
    await waitFor(() => a.s.connected && b.s.connected);
    const r = await a.emit('create', { name: 'Ann', token: a.token });
    assert.ok((await b.emit('join', { code: r.code, name: 'Bo', token: b.token })).ok);
    assert.ok((await a.emit('setGame', { gameType: 'boggle', options: { rounds: 2, seconds: 180, dupes: 'cancel' } })).ok);
    assert.ok((await a.emit('start')).ok);
    await waitFor(() => a.state.game && b.state.game && a.state.game.phase === 'play');
    const g = a.state.game;
    const all = B.solve(g.board, g.size, g.minLen);
    assert.ok(all.length > 0);
    const shared = all[0];
    const own = all[1];
    let res = await a.act({ type: 'word', word: shared.toLowerCase() });
    assert.ok(res.ok && res.word === shared, JSON.stringify(res));
    assert.ok((await a.act({ type: 'word', word: shared })).error.includes('already'));
    assert.ok((await a.act({ type: 'word', word: 'ab' })).error.includes('at least'));
    if (own) assert.ok((await a.act({ type: 'word', word: own })).ok);
    assert.ok((await b.act({ type: 'word', word: shared })).ok);
    await waitFor(() => b.state.game.counts[a.state.me] === (own ? 2 : 1) && b.state.game.myWords.length === 1);
    assert.ok(b.state.game.myWords.length === 1 && !JSON.stringify(b.state.game).includes(`"${own}"`), 'Ann’s words are hidden from Bo');
    // A letter string that's on the board but not a word
    const fake = g.board.slice(0, 3).join('');
    if (!all.includes(fake) && B.findPath(g.board, g.size, fake)) assert.ok((await a.act({ type: 'word', word: fake })).error.includes('dictionary'));
    console.log('✓ Words are checked; other players see only how many words you have');

    assert.ok((await a.act({ type: 'done' })).ok);
    await sleep(100);
    assert.strictEqual(a.state.game.phase, 'play');
    assert.ok((await b.act({ type: 'done' })).ok);
    await waitFor(() => a.state.game.phase === 'review');
    const pr = a.state.game.results.players;
    assert.ok(pr[a.state.me].words.find((w) => w.word === shared).dup);
    assert.strictEqual(pr[b.state.me].points, 0);
    assert.strictEqual(pr[a.state.me].points, own ? B.POINTS(own.length) : 0);
    assert.ok(a.state.game.results.total >= all.length - 2);
    console.log('✓ "I’m done" from everyone ends the round; a word both players found scores for nobody');

    assert.ok((await b.act({ type: 'next' })).ok);
    await waitFor(() => a.state.game.round === 2 && a.state.game.phase === 'play');
    await waitFor(() => a.state.game.phase === 'review', 8000); // 180 "seconds" at 20 ms each
    await waitFor(() => a.state.game.finished, 2000).catch(() => {});
    assert.ok(a.state.game.finished && a.state.game.winners.length >= 1, JSON.stringify({ ph: a.state.game.phase, r: a.state.game.round, f: a.state.game.finished, w: a.state.game.winners }));
    console.log('✓ The timer ends the round; after the last round the game is over');
    assert.ok(!errors, errors);
    console.log('\nBoggle tests passed.');
    a.s.close(); b.s.close();
  } catch (e) {
    console.error(e, errors);
    process.exitCode = 1;
  } finally {
    server.kill();
  }
})();
