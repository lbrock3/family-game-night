// Scrabble over the network: bots play full games (automatic and challenge word
// checking), use the turn timer, and reopen a saved game part-way through.
// Run: node test/jacktionary.js
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { io } = require('socket.io-client');
const jk = require('../games/jacktionary');
const { isWord } = require('../games/words');

const PORT = 8097;
const URL = `http://localhost:${PORT}`;
const SAVE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fgn-jk-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server;
async function startServer() {
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), SAVE_DIR, DB_HOST: '', JK_MS_PER_SECOND: '10' }, // 1-minute timer = 0.6 s
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((res, rej) => { server.stdout.on('data', (d) => { if (String(d).includes('running at')) res(); }); server.on('exit', rej); });
}
async function stopServer() { const p = new Promise((r) => server.once('exit', r)); server.kill('SIGTERM'); await p; }

function client(name, token) {
  const s = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
  const c = { s, name, token: token || `tok-${name}-${Math.random()}`, state: null };
  s.on('state', (st) => { c.state = st; });
  c.emit = (ev, data) => new Promise((res) => s.emit(ev, data, (r) => res(r || {})));
  return c;
}
async function waitFor(fn, ms = 10000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(5); }
  throw new Error('timeout waiting');
}

// A simple bot: tries 1- and 2-tile plays next to existing tiles (or a short first word
// through the center) and keeps the best-scoring real one.
function findMove(g, pid, { allowBogus = false } = {}) {
  const state = { board: g.board, racks: { [pid]: g.myRack } };
  const rack = g.myRack;
  const empty = g.board.every((row) => row.every((x) => !x));
  const tries = [];
  const as = (t) => (t.l === '?' ? 'E' : undefined);
  if (empty) {
    for (const a of rack) for (const b of rack) if (a !== b) {
      tries.push([{ id: a.id, r: 7, c: 7, as: as(a) }, { id: b.id, r: 7, c: 8, as: as(b) }]);
      for (const c of rack) if (c !== a && c !== b) tries.push([{ id: a.id, r: 7, c: 6, as: as(a) }, { id: b.id, r: 7, c: 7, as: as(b) }, { id: c.id, r: 7, c: 8, as: as(c) }]);
    }
  } else {
    for (let r = 0; r < 15; r++) for (let c = 0; c < 15; c++) {
      if (g.board[r][c]) continue;
      const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dr, dc]) => g.board[r + dr] && g.board[r + dr][c + dc]);
      if (!near) continue;
      for (const a of rack) {
        tries.push([{ id: a.id, r, c, as: as(a) }]);
        for (const [dr, dc] of [[0, 1], [1, 0]]) {
          const r2 = r + dr; const c2 = c + dc;
          if (r2 > 14 || c2 > 14 || g.board[r2][c2]) continue;
          for (const b of rack) if (b !== a) tries.push([{ id: a.id, r, c, as: as(a) }, { id: b.id, r: r2, c: c2, as: as(b) }]);
        }
      }
    }
  }
  let best = null;
  for (const tiles of tries) {
    const ev = jk.evaluate(state, pid, tiles);
    if (ev.error) continue;
    const real = ev.words.every((w) => isWord(w.word));
    if (!real && !allowBogus) continue;
    if (allowBogus && real) continue;
    if (!best || ev.score > best.ev.score) best = { tiles, ev };
    if (allowBogus) break;
  }
  return best;
}

async function playGame(players, options, { restartAt = null, expect } = {}) {
  let host = players[0];
  assert.ok((await host.emit('setGame', { gameType: 'jacktionary', options })).ok);
  const st = await host.emit('start');
  assert.ok(st.ok, st.error);
  const stats = { plays: 0, passes: 0, exchanges: 0, bogus: 0, goodChallenges: 0, badChallenges: 0, timeouts: 0, bingos: 0 };
  let turns = 0;
  let restarted = false;
  while (true) {
    const g = await waitFor(() => host.state && host.state.game);
    if (g.finished) break;
    if (turns > 400) throw new Error('game did not end');
    if (restartAt && !restarted && turns === restartAt) {
      // close everything, restart the server, everyone comes back
      const code = host.state.room.code;
      const before = JSON.stringify([g.scores, g.board, g.bagCount]);
      players.forEach((c) => c.s.close());
      await stopServer(); await startServer();
      for (let i = 0; i < players.length; i++) {
        const old = players[i];
        const n = client(old.name, old.token);
        await waitFor(() => n.s.connected);
        assert.ok((await n.emit('join', { code, name: old.name, token: old.token })).ok);
        players[i] = n;
      }
      const g2 = await waitFor(() => players[0].state && players[0].state.game);
      assert.strictEqual(JSON.stringify([g2.scores, g2.board, g2.bagCount]), before);
      restarted = true;
      host = players[0];
      console.log(`  …reopened after a server restart at turn ${turns}, board and scores intact`);
      continue;
    }
    // challenge window: someone may challenge
    if (g.pending && options.check === 'challenge') {
      const p = g.pending;
      const bogus = p.words.some((w) => !isWord(w.word));
      const others = players.filter((c) => c.state.me !== p.by);
      if (g.phase === 'lastPlay') {
        for (const c of others) { const r = await c.emit('action', bogus ? { type: 'challenge' } : { type: 'accept' }); if (bogus) { assert.ok(r.challenge.success); stats.goodChallenges++; break; } }
        await sleep(20);
        continue;
      }
      if (bogus || Math.random() < 0.05) {
        const ch = others[Math.floor(Math.random() * others.length)];
        const r = await ch.emit('action', { type: 'challenge' });
        if (r.ok) { assert.strictEqual(r.challenge.success, bogus); bogus ? stats.goodChallenges++ : stats.badChallenges++; }
        await sleep(20);
        const g3 = host.state.game;
        if (g3.finished) break;
      }
    }
    const cur = await waitFor(() => players.find((c) => c.state.game && c.state.game.myTurn) || (host.state.game.finished && 'done'));
    if (cur === 'done') break;
    const gv = cur.state.game;
    const pid = cur.state.me;
    turns++;
    // Sometimes let the clock run out (timer games) or play a made-up word (challenge games).
    if (options.timer && Math.random() < 0.08) {
      const moves = gv.moves;
      await waitFor(() => host.state.game.moves > moves || host.state.game.finished, 5000);
      stats.timeouts++;
      continue;
    }
    let mv = null;
    if (options.check === 'challenge' && Math.random() < 0.12) { mv = findMove(gv, pid, { allowBogus: true }); if (mv) stats.bogus++; }
    if (!mv) mv = findMove(gv, pid);
    const moves = gv.moves;
    let res;
    if (mv) {
      res = await cur.emit('action', { type: 'play', tiles: mv.tiles });
      // With the sped-up test clock a turn can run out just as the move is sent.
      if (options.timer && res.error === "It's not your turn.") { stats.timeouts++; continue; }
      assert.ok(res.ok, res.error);
      stats.plays++;
      if (mv.ev.bingo) stats.bingos++;
    } else if (gv.canExchange) {
      res = await cur.emit('action', { type: 'exchange', ids: gv.myRack.slice(0, 4).map((t) => t.id) });
      assert.ok(res.ok, res.error); stats.exchanges++;
    } else {
      res = await cur.emit('action', { type: 'pass' });
      assert.ok(res.ok, res.error); stats.passes++;
    }
    await waitFor(() => host.state.game.moves > moves || host.state.game.finished || host.state.game.phase === 'lastPlay');
  }
  const g = host.state.game;
  assert.ok(g.finished);
  assert.ok(g.winners.length >= 1);
  if (expect) expect(g, stats);
  console.log(`✓ Scrabble ${players.length}p, ${options.check}${options.timer ? `, timer ${options.timer}s` : ''}: ${turns} turns`, JSON.stringify(stats), 'scores', g.order.map((id) => g.scores[id]).join(', '), g.outBy ? '(someone went out)' : '(ended by passes)');
  await host.emit('endGame');
  return players;
}

(async () => {
  await startServer();
  let players = ['Jackie', 'Leon', 'Mom'].map((n) => client(n));
  const made = await players[0].emit('create', { name: 'Jackie', token: players[0].token });
  for (const c of players.slice(1)) await c.emit('join', { code: made.code, name: c.name, token: c.token });
  await waitFor(() => players[0].state && players[0].state.room.players.length === 3);

  // previews are quiet: no broadcast to others
  await players[0].emit('setGame', { gameType: 'jacktionary', options: { check: 'auto', timer: 0 } });
  await players[0].emit('start');
  const g0 = await waitFor(() => players[0].state.game);
  const cur = players.find((c) => c.state.me === g0.current);
  const other = players.find((c) => c !== cur);
  let pushes = 0; other.s.on('state', () => { pushes++; });
  await waitFor(() => cur.state.game && other.state.game);
  // let the game-start updates settle before counting
  for (let quiet = 0; quiet < 3;) { const before = pushes; await sleep(150); quiet = pushes === before ? quiet + 1 : 0; }
  pushes = 0;
  const pv = await cur.emit('action', { type: 'preview', tiles: [{ id: cur.state.game.myRack[0].id, r: 7, c: 7 }] });
  assert.ok(pv.preview && pv.preview.error, 'single first tile is not allowed');
  await sleep(150);
  assert.strictEqual(pushes, 0, 'preview does not broadcast');
  console.log('✓ Score previews are private and quiet');
  await players[0].emit('endGame');

  players = await playGame(players, { check: 'auto', timer: 0 }, { restartAt: 8 });
  players = await playGame(players, { check: 'challenge', timer: 0 }, { expect: (g, s) => assert.ok(s.bogus > 0 && s.goodChallenges > 0) });
  players = await playGame(players, { check: 'auto', timer: 60 }, { expect: (g, s) => assert.ok(s.timeouts > 0) });

  // 6 players, bag and a half
  const more = ['Dad', 'Aunt Sue', 'Olivia'].map((n) => client(n));
  for (const c of more) await c.emit('join', { code: made.code, name: c.name, token: c.token });
  players = players.concat(more);
  await waitFor(() => players[0].state.room.players.filter((p) => p.connected).length === 6);
  await players[0].emit('setGame', { gameType: 'jacktionary', options: { check: 'challenge', timer: 0 } });
  await players[0].emit('start');
  const g6 = await waitFor(() => players[0].state.game);
  assert.strictEqual(g6.bagCount + 6 * 7, 154);
  await players[0].emit('endGame');
  await playGame(players, { check: 'challenge', timer: 0 });

  players.forEach((c) => c.s.close());
  await stopServer();
  fs.rmSync(SAVE_DIR, { recursive: true, force: true });
  console.log('\nScrabble tests passed.');
  process.exit(0);
})().catch(async (e) => { console.error('TEST FAILED', e); try { server.kill('SIGKILL'); } catch { /* */ } process.exit(1); });
