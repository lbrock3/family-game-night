// Chess, end to end over real connections: moves, undo against a bot (instant, takes back the
// bot's reply too), undo against a person (they're asked), turning undo off, swapping colors,
// draw offers and resigning. Run: npm run test:chess
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { io } = require('socket.io-client');

const PORT = 8117;
const URL = `http://localhost:${PORT}`;
const SAVE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fgn-cs-'));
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
// Play any legal move for this client (prefers a quiet pawn/knight move)
const anyMove = (c) => { const l = c.state.game.legal; const m = l[Math.floor(Math.random() * l.length)]; return c.act({ type: 'move', from: m.from, to: m.to, promotion: m.promotion || undefined }); };

(async () => {
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), SAVE_DIR, DB_HOST: '', BOT_DELAY_MS: '60' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  server.stderr.on('data', (d) => { errors += d; });
  await new Promise((res) => server.stdout.on('data', (d) => { if (String(d).includes('running at')) res(); }));
  try {
    // --- Against a bot ---
    const a = client('Ann');
    await waitFor(() => a.s.connected);
    const r = await a.emit('create', { name: 'Ann', token: a.token });
    assert.ok(r.ok);
    assert.ok((await a.emit('setGame', { gameType: 'chess' })).ok);
    assert.ok((await a.emit('addBot', { level: 'normal' })).ok);
    assert.ok((await a.emit('start')).ok);
    await waitFor(() => a.state.game && a.state.game.type === 'chess');
    // Make sure Ann is White (swap if needed, before the first move)
    if (a.state.game.myColor !== 'w') {
      assert.ok((await a.act({ type: 'swap' })).ok);
      await waitFor(() => a.state.game.myColor === 'w');
    }
    await waitFor(() => a.state.game.myTurn);
    assert.ok((await a.act({ type: 'move', from: 'e2', to: 'e4' })).ok);
    await waitFor(() => a.state.game.moves.length === 2 && a.state.game.myTurn);
    assert.ok(a.state.game.canUndo);
    assert.ok((await a.act({ type: 'undo' })).ok);
    await waitFor(() => a.state.game.moves.length === 0 && !a.state.game.undoRequest);
    assert.ok(a.state.game.myTurn);
    console.log('✓ Against a bot, Undo takes back your move and the bot’s reply right away');
    // Undo while the bot is still thinking: just your move goes back
    assert.ok((await a.act({ type: 'move', from: 'd2', to: 'd4' })).ok);
    const u = await a.act({ type: 'undo' });
    assert.ok(u.ok, JSON.stringify(u));
    await waitFor(() => a.state.game.moves.length === 0 && a.state.game.myTurn && !a.state.game.undoRequest);
    console.log('✓ Undo before the bot answers takes back just your move');
    // Play a few moves, then resign
    // (random moves can get mated quickly, so stop if the game ends)
    for (let i = 0; i < 4; i++) { await waitFor(() => a.state.game.finished || (a.state.game.myTurn && a.state.game.moves.length === 2 * i)); if (a.state.game.finished) break; const mr = await anyMove(a); assert.ok(mr.ok, JSON.stringify(mr)); }
    if (!a.state.game.finished) assert.ok((await a.act({ type: 'resign' })).ok);
    await waitFor(() => a.state.game.finished);
    assert.ok(a.state.game.winners.length >= 1);
    assert.ok((await a.emit('endGame')).ok);
    console.log('✓ Resigning ends the game');

    // --- Two people ---
    const b = client('Bo');
    for (const x of a.state.room.players.filter((p) => p.bot)) await a.emit('kick', { id: x.id });
    assert.ok((await b.emit('join', { code: r.code, name: 'Bo', token: b.token })).ok);
    await waitFor(() => a.state.room.players.length === 2);
    assert.ok((await a.emit('start')).ok);
    await waitFor(() => a.state.game && b.state.game && !a.state.game.finished);
    const [W, B] = a.state.game.myColor === 'w' ? [a, b] : [b, a];
    assert.ok((await W.act({ type: 'move', from: 'e2', to: 'e4' })).ok);
    await waitFor(() => B.state.game.myTurn);
    assert.ok((await W.act({ type: 'undo' })).ok);
    await waitFor(() => B.state.game.undoRequest);
    assert.ok(B.state.game.legal.length === 0, 'no moves while a take-back is pending');
    assert.ok((await B.act({ type: 'move', from: 'e7', to: 'e5' })).error);
    assert.ok((await B.act({ type: 'declineUndo' })).ok);
    await waitFor(() => !W.state.game.undoRequest && W.state.game.log.some((l) => /said no/.test(l)));
    assert.ok((await B.act({ type: 'move', from: 'e7', to: 'e5' })).ok);
    await waitFor(() => W.state.game.myTurn);
    assert.ok((await W.act({ type: 'undo' })).ok);
    await waitFor(() => B.state.game.undoRequest && B.state.game.undoRequest.plies === 2);
    assert.ok((await B.act({ type: 'acceptUndo' })).ok);
    await waitFor(() => W.state.game.moves.length === 0 && W.state.game.myTurn);
    console.log('✓ Against a person, Undo asks first: "No" keeps the move, "OK" takes it back');
    assert.ok((await W.act({ type: 'move', from: 'g1', to: 'f3' })).ok);
    await waitFor(() => B.state.game.myTurn);
    assert.ok((await B.act({ type: 'move', from: 'g8', to: 'f6' })).ok);
    assert.ok((await W.act({ type: 'offerDraw' })).ok);
    await waitFor(() => B.state.game.drawOffer);
    assert.ok((await B.act({ type: 'acceptDraw' })).ok);
    await waitFor(() => W.state.game.finished && W.state.game.winners.length === 2);
    assert.ok((await a.emit('endGame')).ok);
    console.log('✓ A draw can be offered and accepted');

    // --- Undo turned off ---
    assert.ok((await a.emit('setGame', { gameType: 'chess', options: { undo: 'off' } })).ok);
    assert.ok((await a.emit('start')).ok);
    await waitFor(() => a.state.game && !a.state.game.finished && a.state.game.moves.length === 0);
    const W2 = a.state.game.myColor === 'w' ? a : b;
    await waitFor(() => W2.state.game && W2.state.game.myTurn);
    assert.ok((await W2.act({ type: 'move', from: 'e2', to: 'e4' })).ok);
    const off = await W2.act({ type: 'undo' });
    assert.ok(off.error && /off/.test(off.error));
    assert.ok(!W2.state.game.canUndo);
    console.log('✓ The host can turn Undo off');
    assert.ok(!errors, errors);
    console.log('\nChess tests passed.');
    a.s.close(); b.s.close();
  } catch (e) {
    console.error(e, errors);
    process.exitCode = 1;
  } finally {
    server.kill();
  }
})();
