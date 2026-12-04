// Plays full games of Yahtzee and Oh Hell with simulated clients against a running server.
// Usage: start the server (npm start) then run: node test/simulate.js [url]
const { io } = require('socket.io-client');
const assert = require('assert');
const yz = require('../games/yahtzee');

const URL = process.argv[2] || 'http://localhost:3000';

// ---- Rule unit checks ----
assert.strictEqual(yz.scoreFor('fullHouse', [2, 2, 3, 3, 3]), 25);
assert.strictEqual(yz.scoreFor('fullHouse', [2, 2, 2, 2, 2]), 0);
assert.strictEqual(yz.scoreFor('smStraight', [1, 2, 3, 4, 6]), 30);
assert.strictEqual(yz.scoreFor('smStraight', [1, 2, 3, 5, 6]), 0);
assert.strictEqual(yz.scoreFor('lgStraight', [2, 3, 4, 5, 6]), 40);
assert.strictEqual(yz.scoreFor('threeKind', [4, 4, 4, 1, 2]), 15);
assert.strictEqual(yz.scoreFor('fourKind', [4, 4, 4, 1, 2]), 0);
assert.strictEqual(yz.scoreFor('yahtzee', [6, 6, 6, 6, 6]), 50);
// Forced joker: Yahtzee box used, matching upper open -> only that box
let lm = yz.legalMoves({ yahtzee: 50 }, [3, 3, 3, 3, 3]);
assert.deepStrictEqual(Object.keys(lm.moves), ['threes']);
// Upper used -> lower boxes with joker values
lm = yz.legalMoves({ yahtzee: 0, threes: 9 }, [3, 3, 3, 3, 3]);
assert.strictEqual(lm.moves.lgStraight, 40);
assert.strictEqual(lm.moves.fullHouse, 25);
assert.strictEqual(yz.totals({ ones: 3, twos: 6, threes: 9, fours: 12, fives: 15, sixes: 18 }, 1).total, 63 + 35 + 100);
console.log('✓ Yahtzee scoring rules');

const { roundSizes } = require('../games/ohhell');
assert.deepStrictEqual(roundSizes(4, { mode: 'updown', maxCards: 10 }).length, 19);
assert.deepStrictEqual(roundSizes(7, { mode: 'down', maxCards: 10 })[0], 7);
console.log('✓ Oh Hell round sizes');

function client(name) {
  const s = io(URL, { transports: ['websocket'], forceNew: true });
  const c = { s, name, token: `tok-${name}-${Math.random()}`, state: null };
  s.on('state', (st) => { c.state = st; });
  c.emit = (ev, data) => new Promise((res) => s.emit(ev, data, (r) => res(r || {})));
  return c;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = fn();
    if (v) return v;
    await sleep(5);
  }
  throw new Error('timeout waiting');
}

async function playYahtzee(clients) {
  const host = clients[0];
  await host.emit('setGame', { gameType: 'yahtzee' });
  const r = await host.emit('start');
  assert.ok(r.ok, r.error);
  let moves = 0;
  while (true) {
    const g = await waitFor(() => host.state && host.state.game);
    if (g.finished) break;
    const cur = clients.find((c) => c.state.me === g.current);
    const gv = await waitFor(() => cur.state.game && cur.state.game.myTurn && cur.state.game);
    const rolls = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < rolls; i++) {
      const before = cur.state.game.rollId;
      const res = await cur.emit('action', { type: 'roll' });
      assert.ok(res.ok, res.error);
      await waitFor(() => cur.state.game.rollId > before);
      if (i < rolls - 1) await cur.emit('action', { type: 'hold', index: Math.floor(Math.random() * 5) });
    }
    const other = clients.find((c) => c !== cur);
    const bad = await other.emit('action', { type: 'roll' });
    assert.ok(bad.error, 'only the current player may roll');
    const mv = cur.state.game.moves;
    const keys = Object.keys(mv);
    const best = keys.sort((a, b) => mv[b] - mv[a])[0];
    const prevLog = cur.state.game.log.length;
    const res = await cur.emit('action', { type: 'score', cat: best });
    assert.ok(res.ok, res.error);
    moves++;
    await waitFor(() => host.state.game.finished || (host.state.game.current !== cur.state.me && cur.state.game.current !== cur.state.me));
    void gv; void prevLog;
    await sleep(2);
  }
  const g = host.state.game;
  assert.strictEqual(moves, 13 * clients.length);
  for (const id of g.order) assert.strictEqual(Object.keys(g.scores[id]).length, 13);
  console.log(`✓ Yahtzee: ${moves} turns played. Totals:`, g.order.map((id) => g.totals[id].total).join(', '), 'winner(s):', g.winners.length);
  await host.emit('endGame');
}

async function playOhHell(clients, options) {
  const host = clients[0];
  await host.emit('setGame', { gameType: 'ohhell', options });
  const r = await host.emit('start');
  assert.ok(r.ok, r.error);
  let tricks = 0; let hands = 0;
  let checkedHook = false;
  while (true) {
    await sleep(3);
    const g = host.state.game;
    if (g.finished) break;
    if (g.phase === 'trickEnd') { await waitFor(() => host.state.game.phase !== 'trickEnd', 4000); continue; }
    if (g.phase === 'roundEnd') {
      hands++;
      const sumPts = Object.values(g.history[g.history.length - 1].results).reduce((a, x) => a + x.took, 0);
      assert.strictEqual(sumPts, g.handSize, 'tricks taken should equal hand size');
      const idx = g.roundIdx;
      await clients[1].emit('action', { type: 'next' });
      await waitFor(() => host.state.game.roundIdx > idx || host.state.game.finished);
      continue;
    }
    const cur = clients.find((c) => c.state.me === g.current);
    const cv = await waitFor(() => cur.state.game.myTurn && cur.state.game.current === cur.state.me && cur.state.game);
    if (cv.phase === 'bidding') {
      if (cv.forbiddenBid !== null && !checkedHook) {
        const bad = await cur.emit('action', { type: 'bid', bid: cv.forbiddenBid });
        assert.ok(bad.error, 'hook rule should block dealer bid');
        checkedHook = true;
      }
      let bid;
      do { bid = Math.floor(Math.random() * (cv.handSize + 1)); } while (bid === cv.forbiddenBid);
      const res = await cur.emit('action', { type: 'bid', bid });
      assert.ok(res.ok, res.error);
    } else if (cv.phase === 'playing') {
      // try an illegal card if we can find one
      const illegal = cv.hand.map((c) => `${c.r}${c.s}`).find((id) => !cv.playable.includes(id));
      if (illegal) {
        const bad = await cur.emit('action', { type: 'play', card: illegal });
        assert.ok(bad.error, 'must follow suit');
      }
      const card = cv.playable[Math.floor(Math.random() * cv.playable.length)];
      const res = await cur.emit('action', { type: 'play', card });
      assert.ok(res.ok, res.error);
      tricks++;
    }
    await waitFor(() => host.state.game !== g, 3000).catch(() => {});
  }
  const g = host.state.game;
  assert.strictEqual(g.history.length, g.rounds.length);
  console.log(`✓ Oh Hell (${clients.length}p, ${options.mode}, max ${options.maxCards}): ${g.history.length} hands, ${tricks} cards played. Scores:`, g.order.map((id) => g.scores[id]).join(', '), `hook rule tested: ${checkedHook}`);
  await host.emit('endGame');
}

(async () => {
  const names = ['Dad', 'Mom', 'Olivia', 'Grandpa'];
  const clients = names.map(client);
  await Promise.all(clients.map((c) => waitFor(() => c.s.connected)));
  const created = await clients[0].emit('create', { name: 'Dad', token: clients[0].token });
  assert.ok(created.code);
  for (const c of clients.slice(1)) {
    const r = await c.emit('join', { code: created.code, name: c.name, token: c.token });
    assert.ok(r.ok, r.error);
  }
  await waitFor(() => clients[0].state && clients[0].state.room.players.length === 4);
  console.log('✓ Room', created.code, 'with 4 players');

  // chat
  let got = null;
  clients[2].s.once('chat', (m) => { got = m; });
  clients[1].s.emit('chat', { text: 'hello <b>fam</b>' });
  await waitFor(() => got);
  assert.strictEqual(got.text, 'hello <b>fam</b>');
  console.log('✓ Chat relay');

  // voice signaling relay
  let sig = null;
  clients[3].s.on('voice:signal', (m) => { sig = m; });
  const peersFor2 = new Promise((res) => clients[2].s.once('voice:peers', res));
  clients[3].s.emit('voice:join');
  await waitFor(() => clients[0].state.room.voice.length === 1);
  clients[2].s.emit('voice:join');
  const peers = await peersFor2;
  assert.strictEqual(peers.length, 1);
  clients[2].s.emit('voice:signal', { to: peers[0], data: { sdp: { type: 'offer', sdp: 'x' } } });
  await waitFor(() => sig);
  assert.strictEqual(sig.data.sdp.type, 'offer');
  clients[2].s.emit('voice:leave');
  clients[3].s.emit('voice:leave');
  console.log('✓ Voice signaling relay');

  // reconnect keeps seat
  const oldId = clients[1].state.me;
  clients[1].s.disconnect();
  await waitFor(() => clients[0].state.room.players.find((p) => p.id === oldId && !p.connected));
  clients[1].s.connect();
  await waitFor(() => clients[1].s.connected);
  await clients[1].emit('join', { code: created.code, name: 'Mom', token: clients[1].token });
  await waitFor(() => clients[0].state.room.players.find((p) => p.id === oldId && p.connected));
  console.log('✓ Reconnect keeps the same seat');

  await playYahtzee(clients);
  await playOhHell(clients, { mode: 'down', maxCards: 5 });
  await playOhHell(clients, { mode: 'updown', maxCards: 3 });

  clients.forEach((c) => c.s.close());
  console.log('\nAll tests passed.');
  process.exit(0);
})().catch((e) => { console.error('TEST FAILED', e); process.exit(1); });
