// Saved-games test: starts its own server, plays part of a game, restarts the server,
// resumes, and checks seat claims, Leave, crash recovery and clean-up.
// Run: node test/saves.js   (uses a JSON file)
// Or against MySQL: DB_HOST=... DB_NAME=... DB_USER=... DB_PASSWORD=... node test/saves.js
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { io } = require('socket.io-client');

const PORT = 8093;
const URL = `http://localhost:${PORT}`;
const SAVE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fgn-saves-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let server = null;
async function startServer() {
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), SAVE_DIR, DB_HOST: process.env.DB_HOST || '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((res, rej) => {
    server.stdout.on('data', (d) => { if (String(d).includes('running at')) res(); });
    server.on('exit', (c) => rej(new Error(`server exited ${c}`)));
  });
}
async function stopServer(signal = 'SIGTERM') {
  const p = new Promise((r) => server.once('exit', r));
  server.kill(signal);
  await p;
}

const clients = [];
function client(name, token) {
  const s = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
  const c = { s, name, token: token || `tok-${name}-${Math.random()}`, state: null };
  s.on('state', (st) => { c.state = st; });
  c.emit = (ev, data) => new Promise((res) => s.emit(ev, data, (r) => res(r || {})));
  clients.push(c);
  return c;
}
async function waitFor(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(10); }
  throw new Error('timeout waiting');
}
const closeAll = () => { clients.splice(0).forEach((c) => c.s.close()); };

async function yahtzeeTurn(c) {
  await waitFor(() => c.state.game && c.state.game.myTurn);
  const before = c.state.game.rollId;
  assert.ok((await c.emit('action', { type: 'roll' })).ok);
  await waitFor(() => c.state.game.rollId > before);
  const mv = c.state.game.moves;
  const cat = Object.keys(mv).sort((a, b) => mv[b] - mv[a])[0];
  const r = await c.emit('action', { type: 'score', cat });
  assert.ok(r.ok, r.error);
  await waitFor(() => !c.state.game.myTurn);
}

(async () => {
  if (process.env.DB_HOST) {
    // start from an empty table
    const mysql = require('mysql2/promise');
    const conn = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, allowPublicKeyRetrieval: true });
    await conn.query('DROP TABLE IF EXISTS fgn_saved_games');
    await conn.end();
    console.log('(testing with MySQL)');
  }
  await startServer();

  // --- 1. Play a few Yahtzee turns ---
  let a = client('Grandma');
  let b = client('Dad');
  const made = await a.emit('create', { name: 'Grandma', token: a.token });
  const code = made.code;
  await b.emit('join', { code, name: 'Dad', token: b.token });
  await waitFor(() => a.state && a.state.room.players.length === 2);
  assert.ok((await a.emit('start')).ok);
  for (let i = 0; i < 4; i++) {
    const g = await waitFor(() => a.state.game);
    await yahtzeeTurn(g.current === a.state.me ? a : b);
  }
  await sleep(900); // let the auto-save land
  const scoresBefore = JSON.stringify(a.state.game.scores);
  const turnBefore = a.state.game.current;
  const aId = a.state.me; const bId = b.state.me;

  // --- 2. Leave keeps the seat ---
  b.s.emit('leave');
  await waitFor(() => a.state.room.players.some((p) => p.id === bId && !p.connected));
  assert.ok(a.state.game.order.includes(bId), 'leaving mid-game keeps the seat');
  console.log('✓ Leave mid-game keeps the seat');

  // --- 3. Restart the server (like publishing an update) ---
  closeAll();
  await stopServer('SIGTERM');
  await startServer();
  console.log('✓ Server restarted');

  a = client('Grandma', a.token);
  await waitFor(() => a.s.connected);
  const list = await a.emit('saves:list', { token: a.token });
  assert.ok(list.ok, list.error);
  assert.strictEqual(list.games.length, 1);
  assert.strictEqual(list.games[0].code, code);
  assert.strictEqual(list.games[0].gameType, 'yahtzee');
  assert.ok(list.games[0].mine);
  assert.deepStrictEqual(list.games[0].players.map((p) => p.name).sort(), ['Dad', 'Grandma']);
  console.log('✓ Saved games list shows the game after a restart');

  const outsider = client('Visitor');
  await waitFor(() => outsider.s.connected);
  const theirList = await outsider.emit('saves:list', { token: outsider.token });
  assert.ok(theirList.ok);
  assert.strictEqual(theirList.games.length, 0, 'a visitor sees none of the family games');
  const noToken = await outsider.emit('saves:list', {});
  assert.strictEqual(noToken.games.length, 0);
  console.log("✓ Visitors don't see other people's saved games");
  const del = await outsider.emit('saves:delete', { code, token: outsider.token });
  assert.ok(del.error, 'someone who did not play cannot delete it');
  outsider.s.close();

  const j = await a.emit('join', { code, name: 'Grandma', token: a.token });
  assert.ok(j.ok, j.error);
  await waitFor(() => a.state && a.state.game);
  assert.strictEqual(JSON.stringify(a.state.game.scores), scoresBefore);
  assert.strictEqual(a.state.game.current, turnBefore);
  assert.strictEqual(a.state.room.hostId, aId, 'first one back is host');
  assert.deepStrictEqual(a.state.room.openSeats.map((s) => s.id), [bId]);
  console.log('✓ Resumed with the same scores and turn');

  // --- 4. Dad comes back on a new device and claims his seat ---
  const b2 = client('Dad');
  await b2.emit('join', { code, name: 'Dad', token: b2.token });
  await waitFor(() => b2.state && b2.state.game);
  assert.ok(!b2.state.game.order.includes(b2.state.me));
  const cl = await b2.emit('claimSeat', { seat: bId });
  assert.ok(cl.pending, 'non-host has to wait for approval');
  await waitFor(() => a.state.room.claims.length === 1);
  const ans = await a.emit('answerClaim', { from: b2.state.me, allow: true });
  assert.ok(ans.ok, ans.error);
  await waitFor(() => b2.state.game.order.includes(b2.state.me));
  assert.ok(!a.state.game.order.includes(bId));
  assert.strictEqual(a.state.room.players.length, 2);
  assert.strictEqual(a.state.room.openSeats.length, 0);
  console.log('✓ Host approved Dad taking his seat on a new device');

  // keep playing a turn each
  for (let i = 0; i < 2; i++) {
    const g = a.state.game;
    await yahtzeeTurn(g.current === a.state.me ? a : b2);
  }
  console.log('✓ Game continues after the seat change');
  await sleep(900);
  const dadList = await b2.emit('saves:list', { token: b2.token });
  assert.ok(dadList.games.some((x) => x.code === code && x.mine), "the game now shows on Dad's new device");
  console.log("✓ After taking a seat, the game is listed on that device");

  // --- 5. Crash (no clean shutdown) loses at most the last moment ---
  await sleep(900);
  const scoresMid = JSON.stringify(a.state.game.scores);
  closeAll();
  await stopServer('SIGKILL');
  await startServer();
  a = client('Grandma', a.token);
  await waitFor(() => a.s.connected);
  assert.ok((await a.emit('join', { code, name: 'Grandma', token: a.token })).ok);
  await waitFor(() => a.state && a.state.game);
  assert.strictEqual(JSON.stringify(a.state.game.scores), scoresMid);
  console.log('✓ Survives a crash');

  // --- 6. Ending the game deletes the save ---
  assert.ok((await a.emit('endGame')).ok);
  await sleep(300);
  const after = await a.emit('saves:list', { token: a.token });
  assert.strictEqual(after.games.length, 0);
  console.log('✓ Ending the game removes it from saved games');

  // --- 7. A trick game reopens while a trick was on display ---
  const players = [a, client('P2'), client('P3'), client('P4')];
  for (const c of players.slice(1)) await c.emit('join', { code, name: c.name, token: c.token });
  await waitFor(() => a.state.room.players.filter((p) => p.connected).length === 4);
  await a.emit('setGame', { gameType: 'spades' });
  assert.ok((await a.emit('start')).ok);
  const me = (c) => c.state.me;
  // bid
  while (true) {
    const g = await waitFor(() => a.state.game);
    if (g.phase !== 'bidding') break;
    const cur = players.find((c) => c.state.game && c.state.game.myTurn);
    if (!cur) { await sleep(20); continue; }
    if (!cur.state.game.revealed) await cur.emit('action', { type: 'reveal' });
    const r = await cur.emit('action', { type: 'bid', bid: 3 });
    assert.ok(r.ok, r.error);
    await sleep(20);
  }
  // play one full trick so it is on display (trickEnd), then crash right away
  for (let k = 0; k < 4; k++) {
    const cur = await waitFor(() => players.find((c) => c.state.game && c.state.game.myTurn && c.state.game.phase === 'playing'));
    const card = cur.state.game.playable[0];
    const r = await cur.emit('action', { type: 'play', card });
    assert.ok(r.ok, r.error);
    await sleep(30);
  }
  await waitFor(() => a.state.game.phase === 'trickEnd');
  await sleep(700); // saved while the trick is on display
  const order = a.state.game.order.slice();
  closeAll();
  await stopServer('SIGKILL');
  await startServer();
  const back = [];
  for (const c of players) {
    const n = client(c.name, c.token);
    await waitFor(() => n.s.connected);
    assert.ok((await n.emit('join', { code, name: c.name, token: c.token })).ok);
    back.push(n);
  }
  const g2 = await waitFor(() => back[0].state && back[0].state.game);
  assert.strictEqual(g2.phase, 'playing', 'the trick on display is finished after reopening');
  assert.deepStrictEqual(g2.order, order);
  const cur = await waitFor(() => back.find((c) => c.state.game && c.state.game.myTurn));
  assert.ok((await cur.emit('action', { type: 'play', card: cur.state.game.playable[0] })).ok);
  void me;
  console.log('✓ Spades reopens mid-hand and play continues');

  closeAll();
  await stopServer('SIGTERM');
  fs.rmSync(SAVE_DIR, { recursive: true, force: true });
  console.log('\nSaved-game tests passed.');
  process.exit(0);
})().catch(async (e) => {
  console.error('TEST FAILED', e);
  try { closeAll(); server.kill('SIGKILL'); } catch { /* ignore */ }
  process.exit(1);
});
