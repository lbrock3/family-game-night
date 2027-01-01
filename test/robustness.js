// Robustness: malformed messages to every event must never crash the server, and the
// server must keep working normally afterwards. Run: node test/robustness.js
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { io } = require('socket.io-client');
const jk = require('../games/jacktionary');

const PORT = 8112;
const URL = `http://localhost:${PORT}`;
const SAVE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fgn-rb-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let exited = null;

function client(name) {
  const s = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
  const c = { s, name, token: `tok-${name}-${Math.random()}`, state: null };
  s.on('state', (st) => { c.state = st; });
  c.emit = (ev, data) => new Promise((res) => { s.emit(ev, data, (r) => res(r || {})); setTimeout(() => res({ timeout: true }), 1500); });
  return c;
}
async function waitFor(fn, ms = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(10); }
  throw new Error('timeout waiting');
}

(async () => {
  // Scrabble: the last word in a challenge game can't hang forever
  const g = jk.create(['a', 'b'], { check: 'challenge', timer: 0 });
  g.phase = 'lastPlay'; g.pending = { by: 'a', words: [{ word: 'CAT', score: 5 }], cells: [] };
  assert.ok(jk.deadline(g) > Date.now() + 59000 && jk.deadline(g) < Date.now() + 61000);
  jk.timeout(g);
  assert.ok(g.finished);
  assert.deepStrictEqual(jk.evaluate(jk.create(['a', 'b']), 'a', [null]).error, 'Put some tiles on the board first.');
  console.log('✓ Scrabble: last-word window closes after a minute; bad tiles are refused');

  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), SAVE_DIR, DB_HOST: '' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  server.stderr.on('data', (d) => { errors += d; });
  server.on('exit', (c) => { exited = c; });
  await new Promise((res) => server.stdout.on('data', (d) => { if (String(d).includes('running at')) res(); }));

  const events = ['create', 'join', 'rename', 'leave', 'claimSeat', 'answerClaim', 'setGame', 'start', 'endGame', 'action', 'kick',
    'saves:list', 'saves:delete', 'chat', 'react', 'voice:join', 'voice:leave', 'voice:signal', 'voice:state', 'draw:seg', 'draw:sync'];
  const junk = [null, undefined, 5, 'text', [], [1, 2], true, { type: null }, { tiles: 'x' }, { code: { a: 1 } }, { token: {} }];

  // 1) outside any room
  const x = client('x');
  await waitFor(() => x.s.connected);
  for (const ev of events) for (const j of junk) { x.s.emit(ev, j); x.s.emit(ev, j, () => {}); }
  x.s.emit('create'); x.s.emit('join');
  await sleep(500);
  assert.strictEqual(exited, null, `server crashed:\n${errors}`);
  console.log('✓ Malformed messages outside a room: server stays up');

  // 2) inside a room, during every game
  const a = client('Ann'); const b = client('Bob'); const c = client('Cy'); const d = client('Di');
  const made = await a.emit('create', { name: 'Ann', token: a.token });
  assert.ok(made.ok);
  for (const p of [b, c, d]) assert.ok((await p.emit('join', { code: made.code, name: p.name, token: p.token })).ok);
  const gameJunk = [null, 7, 'roll', [], { type: 'play' }, { type: 'play', tiles: [null, 5] }, { type: 'play', tiles: 'abc' },
    { type: 'play', card: {} }, { type: 'bid', bid: 'x' }, { type: 'pass', ids: 'q' }, { type: 'exchange', ids: [null] },
    { type: 'meld', ids: {} }, { type: 'move', marble: null }, { type: 'score', cat: '__proto__' }, { type: 'hold', index: -9 },
    { type: 'challenge' }, { type: 'accept' }, { type: 'preview', tiles: [{ id: null, r: 'a', c: [] }] }, { type: 'constructor' }, { type: 'play', tile: {}, train: '__proto__' }, { type: 'play', tile: '1-2', train: ['x'] }, { type: 'draw' }, { type: 'raise', to: 'lots' }, { type: 'raise', to: -50 }, { type: 'raise', to: 1e12 }, { type: 'call' }, { type: 'fold' }, { type: 'play', from: { type: 'discard', pile: 99 }, to: 0 }, { type: 'play', from: 'x', to: 'y' }, { type: 'discard', id: null, pile: -1 }, { type: 'switch', pid: {} }, { type: 'guess', text: { toString: 1 } }, { type: 'guess', text: 'x'.repeat(5000) }, { type: 'begin' }, { type: 'start' }, { type: 'buzz' }, { type: 'got' }, { type: 'write', text: ['x'] }, { type: 'write', text: 'y'.repeat(9000) }, { type: 'vote', id: '__proto__' }, { type: 'next' }, { type: 'choose', word: {} }, { type: 'undo' }, { type: 'clear' }, { type: 'giveup' }, { type: 'sow', pit: 6 }, { type: 'sow', pit: '__proto__' }, { type: 'sow', pit: -1 }, { type: 'word', word: { length: 9 } }, { type: 'word', word: 'q'.repeat(9000) }, { type: 'word' }, { type: 'done' }, { type: 'next' }, { type: 'shoot', path: [99, '__proto__'] }, { type: 'shoot', path: 'abc' }, { type: 'shoot', path: [1, 2, 3, 4, 5, 6] }, { type: 'mark', room: '__proto__', mark: 'pit' }, { type: 'mark', room: 3, mark: { x: 1 } }, { type: 'move', to: '__proto__' }, { type: 'pick', t: -1 }, { type: 'pick', t: '__proto__' }, { type: 'place', t: 0, n: 1e9 }, { type: 'place', t: 0, n: -5 }, { type: 'trade', cards: [0, 0, 0] }, { type: 'trade', cards: 'x' }, { type: 'attack', from: 0, to: 1, blitz: true, keep: -1 }, { type: 'fortify', from: 0, to: 0, n: 1 }, { type: 'move', n: 'lots' }, { type: 'endAttack' }, { type: 'endTurn' }, { type: 'setup', month: '__proto__', occ: 'constructor' }, { type: 'setup', month: 'apr', occ: 'banker' }, { type: 'cart', item: '__proto__', qty: 5 }, { type: 'cart', item: 'food', qty: 'lots' }, { type: 'cart', item: 'oxen', qty: -4 }, { type: 'suggest' }, { type: 'ready', on: true }, { type: 'continue', n: {} }, { type: 'stop' }, { type: 'vote', key: '__proto__' }, { type: 'vote', key: 'go' }, { type: 'cross', key: ['ford'] }, { type: 'rations', level: 'toString' }, { type: 'buy', item: 'food', qty: 1e15 }, { type: 'trade' }, { type: 'tradeAnswer', yes: true }, { type: 'give', to: '__proto__', item: 'money', qty: 1e9 }, { type: 'give', to: 'w1', item: 'hasOwnProperty', qty: 1 }, { type: 'shoot', x: 'a', y: null, animal: {} }, { type: 'huntDone' }, { type: 'wait' }, { type: 'hit' }, { type: 'stay' }, { type: 'target', to: '__proto__' }, { type: 'target', to: { x: 1 } }, { type: 'next' }, { type: 'play', card: 'x', say: 'Mao' }, { type: 'play', card: [], say: [{}, null, '__proto__'] }, { type: 'draw', say: {} }, { type: 'pickRule', id: '__proto__' }, { type: 'pickRule', id: ['spades'] }];
  for (const gameType of ['yahtzee', 'ohhell', 'uno', 'wahoo', 'spades', 'hearts', 'rummy', 'jacktionary', 'president', 'mexicantrain', 'holdem', 'spite', 'taboo', 'balderdash', 'pictionary', 'boggle', 'wumpus', 'risk', 'oregon', 'flip7', 'mao']) {
    assert.ok((await a.emit('setGame', { gameType })).ok);
    const st = await a.emit('start');
    assert.ok(st.ok, `${gameType}: ${st.error}`);
    await sleep(100);
    for (const p of [a, b, c, d]) for (const j of gameJunk) { p.s.emit('action', j); p.s.emit('action', j, () => {}); }
    await sleep(300);
    assert.strictEqual(exited, null, `server crashed during ${gameType}:\n${errors}`);
    const r = await a.emit('endGame');
    assert.ok(r.ok, `${gameType} endGame: ${JSON.stringify(r)}`);
  }
  // Two-player-only games get their own room
  for (const gameType of ['mancala', 'chess']) {
    const m = await c.emit('create', { name: 'Cy', token: c.token });
    assert.ok((await d.emit('join', { code: m.code, name: 'Di', token: d.token })).ok);
    assert.ok((await c.emit('setGame', { gameType })).ok);
    const st = await c.emit('start');
    assert.ok(st.ok, `${gameType}: ${st.error}`);
    await sleep(100);
    for (const p of [c, d]) for (const j of gameJunk) { p.s.emit('action', j); p.s.emit('action', j, () => {}); }
    await sleep(300);
    assert.strictEqual(exited, null, `server crashed during ${gameType}:\n${errors}`);
    assert.ok((await c.emit('endGame')).ok);
  }
  for (const ev of events) for (const j of junk) b.s.emit(ev, j);
  await sleep(500);
  assert.strictEqual(exited, null, `server crashed:\n${errors}`);
  console.log('✓ Malformed game actions in all 23 games: server stays up');

  // 3) still works normally
  const fresh = client('Fresh');
  const r2 = await fresh.emit('create', { name: 'Fresh', token: fresh.token });
  assert.ok(r2.ok && r2.code);
  console.log('✓ Server still works normally afterwards');

  // 4) creating a new room while in another leaves the old one cleanly (no ghost)
  const ghost = client('Gus');
  const rg = await ghost.emit('create', { name: 'Gus', token: ghost.token });
  const gid = await waitFor(() => ghost.state && ghost.state.me);
  const watcher = client('Wes');
  await watcher.emit('join', { code: rg.code, name: 'Wes', token: watcher.token });
  await ghost.emit('create', { name: 'Gus', token: ghost.token });
  await waitFor(() => watcher.state && watcher.state.room.players.some((p) => p.id === gid && !p.connected));
  console.log('✓ Moving to a new room leaves the old one (no ghost player)');

  [x, a, b, c, d, fresh, ghost, watcher].forEach((cl) => cl.s.close());
  server.kill('SIGTERM');
  await new Promise((r) => server.once('exit', r));
  fs.rmSync(SAVE_DIR, { recursive: true, force: true });
  const logged = (errors.match(/Error handling/g) || []).length;
  console.log(`(${logged} bad messages were caught and logged instead of crashing)`);
  console.log('\nRobustness tests passed.');
  process.exit(0);
})().catch((e) => { console.error('TEST FAILED', e); process.exit(1); });
