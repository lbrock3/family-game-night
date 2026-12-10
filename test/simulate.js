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

// ---- Uno rules: random games straight against the module, checking all 108 cards stay accounted for ----
{
  const uno = require('../games/uno');
  for (const n of [2, 3, 5, 10]) {
    const ids = Array.from({ length: n }, (_, i) => `p${i}`);
    const st = uno.create(ids);
    st.names = Object.fromEntries(ids.map((id) => [id, id]));
    let rounds = 0; let moves = 0; let catches = 0;
    while (rounds < 25 && moves < 200000) {
      moves++;
      const total = st.deck.length + st.discard.length + ids.reduce((a, id) => a + st.hands[id].length, 0);
      assert.strictEqual(total, 108, 'card count');
      if (st.phase === 'roundEnd') { rounds++; assert.strictEqual(uno.handle(st, ids[0], { type: 'next' }).ok, true); continue; }
      const cur = st.order[st.turn];
      if (st.phase === 'chooseColor') { assert.ok(uno.handle(st, cur, { type: 'chooseStartColor', color: 'G' }).ok); continue; }
      // somebody catches a forgetful player half the time
      if (st.vulnerable && Math.random() < 0.5) {
        const catcher = ids.find((id) => id !== st.vulnerable);
        const before = st.hands[st.vulnerable].length;
        const v = st.vulnerable;
        const avail = st.deck.length + Math.max(0, st.discard.length - 1);
        assert.ok(uno.handle(st, catcher, { type: 'catch', target: v }).caught);
        assert.strictEqual(st.hands[v].length, before + Math.min(2, avail));
        catches++;
        continue;
      }
      const v = uno.view(st, cur);
      if (v.canUno && Math.random() < 0.6) { uno.handle(st, cur, { type: 'uno' }); continue; }
      // out-of-turn play is rejected
      const other = ids.find((id) => id !== cur);
      assert.ok(uno.handle(st, other, { type: 'draw' }).error);
      if (v.playable.length) {
        const cid = v.playable[Math.floor(Math.random() * v.playable.length)];
        const card = st.hands[cur].find((c) => c.id === cid);
        const res = uno.handle(st, cur, { type: 'play', card: cid, color: card.color === 'W' ? 'R' : undefined });
        assert.ok(res.ok, res.error);
      } else if (v.drawnId) {
        assert.ok(uno.handle(st, cur, { type: 'pass' }).ok);
      } else {
        // a non-matching card must be rejected
        const bad = st.hands[cur].find((c) => !uno.canPlay(st, c));
        if (bad) assert.ok(uno.handle(st, cur, { type: 'play', card: bad.id }).error);
        assert.ok(uno.handle(st, cur, { type: 'draw' }).ok);
      }
    }
    assert.strictEqual(rounds, 25, `uno ${n}p finished rounds`);
    console.log(`✓ Uno rules (${n} players): 25 rounds, ${moves} actions, ${catches} UNO catches, wins:`, ids.map((id) => st.wins[id]).join(','));
  }
}

// ---- Uno: drawing is one card at a time ----
{
  const uno = require('../games/uno');
  const st = uno.create(['a', 'b'], {});
  st.names = { a: 'A', b: 'B' };
  if (st.phase === 'chooseColor') uno.handle(st, st.order[st.turn], { type: 'chooseStartColor', color: 'R' });
  const cur = st.order[st.turn];
  // Make sure nothing in the hand fits and the deck has three misses before a match
  st.color = 'R';
  st.discard.push({ id: 'topR5', color: 'R', value: '5' });
  st.hands[cur] = [{ id: 'h1', color: 'B', value: '1' }, { id: 'h2', color: 'G', value: '2' }];
  st.deck.push({ id: 'match', color: 'R', value: '9' }, { id: 'm3', color: 'Y', value: '3' }, { id: 'm2', color: 'G', value: '7' }, { id: 'm1', color: 'B', value: '8' });
  for (let i = 1; i <= 3; i++) {
    assert.ok(uno.handle(st, cur, { type: 'draw' }).ok);
    const v = uno.view(st, cur);
    assert.strictEqual(v.hand.length, 2 + i, 'one card per draw');
    assert.strictEqual(v.drawCount, i);
    assert.ok(v.myTurn && !v.drawnId && !v.playable.length, 'still your turn, keep drawing');
    assert.ok(uno.handle(st, cur, { type: 'pass' }).error, 'can’t pass before finding a match');
  }
  assert.ok(uno.handle(st, cur, { type: 'draw' }).ok);
  const v = uno.view(st, cur);
  assert.strictEqual(v.drawnId, 'match');
  assert.deepStrictEqual(v.playable, ['match']);
  assert.ok(uno.handle(st, cur, { type: 'draw' }).error, 'stop once you have a match');
  assert.ok(st.log[st.log.length - 1].includes('drew 4 cards'), st.log[st.log.length - 1]);
  assert.ok(uno.handle(st, cur, { type: 'play', card: 'match' }).ok);
  assert.strictEqual(uno.view(st, st.order[st.turn]).drawCount, 0);
  console.log('✓ Uno: draw one card at a time until one fits (one log line: "drew 4 cards")');
}

// ---- Wahoo rules: random full games for every option combination ----
{
  const wahoo = require('../games/wahoo');
  let games = 0;
  for (const n of [2, 3, 4, 5, 6]) {
    for (const shortcuts of ['none']) {
      for (const passing of ['noPassOwn', 'noPassOthers', 'passAny']) {
        const marbles = n % 2 ? 5 : 4;
        const ids = Array.from({ length: n }, (_, i) => `p${i}`);
        const st = wahoo.create(ids, { passing, marbles });
        st.names = Object.fromEntries(ids.map((id) => [id, id]));
        let turns = 0; let captures = 0; let centers = 0; let hops = 0;
        while (!st.finished && turns < 200000) {
          turns++;
          const cur = st.order[st.turn];
          const other = ids.find((id) => id !== cur);
          assert.ok(wahoo.handle(st, other, { type: 'roll' }).error, 'out of turn');
          const r = wahoo.handle(st, cur, { type: 'roll' });
          assert.ok(r.ok, r.error);
          if (st.phase !== 'move') continue;
          const ms = st.moves;
          // prefer captures / progress sometimes
          const m = ms.find((x) => x.capture) && Math.random() < 0.7 ? ms.find((x) => x.capture) : ms[Math.floor(Math.random() * ms.length)];
          if (m.capture) captures++;
          if (m.via === 'center') centers++;
          if (m.via === 'stars') hops++;
          assert.ok(wahoo.handle(st, cur, { type: 'move', k: 99, to: 'zz' }).error, 'bad move rejected');
          const res = wahoo.handle(st, cur, { type: 'move', k: m.k, to: m.toKey });
          assert.ok(res.ok, res.error);
          // invariants: no two marbles share a hole
          const seen = new Set();
          for (const id of ids) {
            assert.strictEqual(st.marbles[id].length, marbles);
            st.marbles[id].forEach((mm) => {
              if (mm.zone === 'base') return;
              const k = mm.zone === 'home' ? `h${id}_${mm.j}` : mm.zone === 'center' ? 'c' : `t${mm.i}`;
              assert.ok(!seen.has(k), 'two marbles in one hole ' + k);
              seen.add(k);
            });
          }
          assert.ok(m.via === 'out' || m.via === 'walk', 'no shortcuts');
        }
        assert.ok(st.finished, 'game should finish');
        assert.strictEqual(st.marbles[st.winners[0]].filter((x) => x.zone === 'home').length, marbles);
        games++;
        if (n === 4 || n === 6) console.log(`  Wahoo ${n}p ${passing}: ${turns} rolls, ${captures} captures`);
      }
    }
  }
  console.log(`✓ Wahoo rules: ${games} full games played to a win`);
}

// ---- Spades rules ----
{
  const sp = require('../games/spades');
  // scoring unit checks
  const mk = (bids, tricks, blind = {}) => {
    const st = sp.create(['a', 'b', 'c', 'd'], { nil: 'blind' });
    st.bids = bids; st.tricks = tricks; st.blind = { a: false, b: false, c: false, d: false, ...blind };
    return st;
  };
  let st = mk({ a: 4, b: 2, c: 3, d: 3 }, { a: 5, b: 2, c: 3, d: 3 });
  let r = sp.scoreHand(st);
  assert.strictEqual(r.teams[0].points, 71); // bid 7, took 8: 70 + 1 bag
  assert.strictEqual(r.teams[1].points, 50); // bid 5, took 5
  st = mk({ a: 4, b: 2, c: 3, d: 3 }, { a: 5, b: 1, c: 3, d: 4 });
  r = sp.scoreHand(st);
  assert.strictEqual(r.teams[0].points, 71);
  assert.strictEqual(r.teams[1].points, 50); // bid 5, took 5
  st = mk({ a: 0, b: 4, c: 5, d: 4 }, { a: 0, b: 3, c: 6, d: 4 });
  r = sp.scoreHand(st);
  assert.strictEqual(r.teams[0].points, 100 + 51); // nil made + bid 5 took 6
  assert.strictEqual(r.teams[1].points, -80); // bid 8 took 7
  st = mk({ a: 0, b: 4, c: 5, d: 4 }, { a: 2, b: 3, c: 4, d: 4 }, { a: true });
  r = sp.scoreHand(st);
  assert.strictEqual(r.teams[0].points, -200 - 50 + 2); // blind nil failed, bid 5 took 4 (set), nil's 2 tricks are bags
  st = mk({ a: 3, b: 3, c: 3, d: 3 }, { a: 5, b: 1, c: 4, d: 3 });
  st.bags = [8, 0];
  r = sp.scoreHand(st);
  assert.strictEqual(r.teams[0].points, 60 + 3 - 100); // 3 bags pushes 8 -> 11: -100, 1 left
  assert.strictEqual(st.bags[0], 1);
  console.log('✓ Spades scoring rules');

  // random full games
  for (const nil of ['none', 'nil', 'blind']) {
    const ids = ['a', 'b', 'c', 'd'];
    const g = sp.create(ids, { nil, target: 250 });
    let hands = 0; let guard = 0;
    while (!g.finished && guard++ < 100000) {
      if (g.phase === 'trickEnd') { sp.resume(g); continue; }
      if (g.phase === 'roundEnd') {
        hands++;
        const last = g.history[g.history.length - 1];
        assert.strictEqual(Object.values(last.tricks).reduce((a, b) => a + b, 0), 13);
        assert.ok(sp.handle(g, 'b', { type: 'next' }).ok);
        continue;
      }
      const cur = g.order[g.turn];
      if (g.phase === 'bidding') {
        if (nil === 'blind' && !g.revealed[cur] && Math.random() < 0.1) { assert.ok(sp.handle(g, cur, { type: 'bid', bid: 0, blind: true }).ok); continue; }
        if (!g.revealed[cur]) {
          assert.ok(sp.handle(g, cur, { type: 'bid', bid: 3 }).error, 'must look first');
          sp.handle(g, cur, { type: 'reveal' });
        }
        if (nil === 'none') assert.ok(sp.handle(g, cur, { type: 'bid', bid: 0 }).error, 'nil off');
        const sp_ = g.hands[cur].filter((c) => c.s === 'S' || c.r >= 13).length;
        const bid = nil !== 'none' && sp_ === 0 ? 0 : Math.max(1, sp_);
        const res = sp.handle(g, cur, { type: 'bid', bid });
        assert.ok(res.ok, res.error);
        continue;
      }
      const legal = sp.playable(g, cur);
      if (g.trick.length === 0 && !g.spadesBroken && g.hands[cur].some((c) => c.s !== 'S')) {
        const sc = g.hands[cur].find((c) => c.s === 'S');
        if (sc) assert.ok(sp.handle(g, cur, { type: 'play', card: `${sc.r}${sc.s}` }).error, 'spades not broken');
      }
      const res = sp.handle(g, cur, { type: 'play', card: legal[Math.floor(Math.random() * legal.length)] });
      assert.ok(res.ok, res.error);
    }
    assert.ok(g.finished);
    assert.ok(g.score[g.winningTeam] > g.score[1 - g.winningTeam]);
    console.log(`✓ Spades random game (nil: ${nil}): ${hands + 1} hands, final ${g.score[0]} – ${g.score[1]}`);
  }
}

// ---- Hearts rules ----
{
  const hz = require('../games/hearts');
  const cid = (c) => `${c.r}${c.s}`;
  let moons = 0; let hands = 0;
  for (let game = 0; game < 30; game++) {
    const ids = ['a', 'b', 'c', 'd'];
    const g = hz.create(ids);
    let guard = 0;
    while (!g.finished && guard++ < 100000) {
      if (g.phase === 'trickEnd') { hz.resume(g); continue; }
      if (g.phase === 'roundEnd') {
        const last = g.history[g.history.length - 1];
        const sum = Object.values(last.pts).reduce((x, y) => x + y, 0);
        assert.ok(sum === 26 || (last.shooter && sum === 78), `points per hand ${sum}`);
        if (last.shooter) moons++;
        hands++;
        hz.handle(g, 'c', { type: 'next' });
        continue;
      }
      if (g.phase === 'passing') {
        const dir = g.passDir;
        const before = Object.fromEntries(ids.map((id) => [id, g.hands[id].slice(0, 3).map(cid)]));
        assert.ok(hz.handle(g, 'a', { type: 'pass', cards: before.a.slice(0, 2) }).error, 'must pass 3');
        for (const id of ids) assert.ok(hz.handle(g, id, { type: 'pass', cards: before[id] }).ok);
        // a's three cards must now be in the right neighbour's hand
        const to = { left: 'b', right: 'd', across: 'c' }[dir];
        assert.ok(before.a.every((x) => g.hands[to].some((c) => cid(c) === x)), 'pass went to the right player');
        assert.ok(ids.every((id) => g.hands[id].length === 13));
        continue;
      }
      const cur = g.order[g.turn];
      const legal = hz.playable(g, cur);
      if (g.firstTrick && g.trick.length === 0) assert.deepStrictEqual(legal, ['2C']);
      if (g.firstTrick && g.trick.length > 0) {
        const hand = g.hands[cur];
        const canFollow = hand.some((c) => c.s === g.trick[0].card.s);
        const hasSafe = hand.some((c) => c.s !== 'H' && !(c.s === 'S' && c.r === 12));
        if (!canFollow && hasSafe) assert.ok(legal.every((x) => !x.endsWith('H') && x !== '12S'), 'no points on first trick');
      }
      // play to try to shoot the moon sometimes: lead/follow high
      const cards = legal.map((x) => g.hands[cur].find((c) => cid(c) === x));
      cards.sort((p, q) => (game % 3 === 0 ? q.r - p.r : Math.random() - 0.5));
      assert.ok(hz.handle(g, cur, { type: 'play', card: cid(cards[0]) }).ok);
    }
    assert.ok(g.finished);
    const min = Math.min(...Object.values(g.scores));
    assert.ok(g.winners.every((w) => g.scores[w] === min));
    assert.ok(Math.max(...Object.values(g.scores)) >= 100);
  }
  console.log(`✓ Hearts rules: 30 games, ${hands} hands, ${moons} moon shots`);
  // forced moon check
  const g = hz.create(['a', 'b', 'c', 'd']);
  g.phase = 'trickEnd'; g.trick = []; g.trickWinner = 'a';
  g.order.forEach((id) => { g.hands[id] = []; g.taken[id] = []; });
  for (let r = 2; r <= 14; r++) g.taken.a.push({ s: 'H', r });
  g.taken.a.push({ s: 'S', r: 12 });
  hz.resume(g);
  assert.deepStrictEqual(g.history[0].pts, { a: 0, b: 26, c: 26, d: 26 });
  console.log('✓ Hearts shoot-the-moon scoring');
}

function client(name) {
  // TRANSPORTS=polling tests the fallback used when a host blocks WebSockets
  const s = io(URL, { transports: (process.env.TRANSPORTS || 'websocket').split(','), forceNew: true });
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

async function playUno(clients) {
  const host = clients[0];
  await host.emit('setGame', { gameType: 'uno' });
  const r = await host.emit('start');
  assert.ok(r.ok, r.error);
  let rounds = 0; let actions = 0;
  while (rounds < 3) {
    await sleep(2);
    const g = host.state.game;
    if (g.phase === 'roundEnd') {
      rounds++;
      const rnd = g.round;
      await clients[2].emit('action', { type: 'next' });
      await waitFor(() => host.state.game.round > rnd);
      continue;
    }
    const cur = clients.find((c) => c.state.me === g.current);
    const v = await waitFor(() => cur.state.game.current === cur.state.me && cur.state.game);
    let res;
    if (v.phase === 'chooseColor') res = await cur.emit('action', { type: 'chooseStartColor', color: 'B' });
    else if (v.canUno) res = await cur.emit('action', { type: 'uno' });
    else if (v.playable.length) {
      const id = v.playable[0];
      const card = v.hand.find((c) => c.id === id);
      res = await cur.emit('action', { type: 'play', card: id, color: card.color === 'W' ? 'Y' : undefined });
    } else if (v.drawnId) res = await cur.emit('action', { type: 'pass' });
    else res = await cur.emit('action', { type: 'draw' });
    assert.ok(res.ok, res.error);
    actions++;
    const snap = host.state.game;
    await waitFor(() => host.state.game !== snap, 3000).catch(() => {});
  }
  const g = host.state.game;
  console.log(`✓ Uno over the network (4p): 3 rounds, ${actions} actions, wins:`, g.order.map((id) => g.wins[id]).join(', '));
  assert.ok(g.log.length > 0 && !g.log.some((l) => l.includes('Someone')), 'log uses real names');
  await host.emit('endGame');
}

async function playWahoo(clients) {
  const host = clients[0];
  await host.emit('setGame', { gameType: 'wahoo', options: { passing: 'noPassOwn', marbles: 4 } });
  const r = await host.emit('start');
  assert.ok(r.ok, r.error);
  await waitFor(() => clients.every((c) => c.state.game && c.state.game.type === 'wahoo'));
  let actions = 0;
  while (!host.state.game.finished && actions < 20000) {
    await sleep(1);
    const g = host.state.game;
    const cur = clients.find((c) => c.state.me === g.current);
    const v = await waitFor(() => cur.state.game.current === cur.state.me && cur.state.game);
    const snapRoll = v.rollId;
    let res;
    if (v.phase === 'roll') {
      res = await cur.emit('action', { type: 'roll' });
      assert.ok(res.ok, res.error);
      await waitFor(() => cur.state.game.rollId > snapRoll);
    } else {
      const m = v.moves.find((x) => x.to.startsWith('h')) || v.moves.find((x) => x.capture) || v.moves[0];
      res = await cur.emit('action', { type: 'move', k: m.k, to: m.to });
      assert.ok(res.ok, res.error);
      await waitFor(() => cur.state.game.phase !== 'move' || cur.state.game.current !== cur.state.me || cur.state.game.rollId !== snapRoll, 3000).catch(() => {});
      await waitFor(() => host.state.game.phase !== 'move' || host.state.game.finished, 3000).catch(() => {});
    }
    actions++;
  }
  const g = host.state.game;
  assert.ok(g.finished, 'wahoo network game finished');
  console.log(`✓ Wahoo over the network (4p): ${actions} actions, winner home ${g.home[g.winners[0]]}/${g.M}`);
  await host.emit('endGame');
}

async function playSpades(clients) {
  const host = clients[0];
  await host.emit('setGame', { gameType: 'spades', options: { nil: 'blind', target: 250 } });
  const r = await host.emit('start');
  assert.ok(r.ok, r.error);
  await waitFor(() => clients.every((c) => c.state.game && c.state.game.type === 'spades'));
  let actions = 0; let hands = 0;
  while (!host.state.game.finished && actions < 20000) {
    await sleep(2);
    const g = host.state.game;
    if (g.phase === 'trickEnd') { await waitFor(() => host.state.game.phase !== 'trickEnd', 4000); continue; }
    if (g.phase === 'roundEnd') {
      hands++;
      const h0 = g.hand;
      await clients[3].emit('action', { type: 'next' });
      await waitFor(() => host.state.game.hand > h0);
      continue;
    }
    const cur = clients.find((c) => c.state.me === g.current);
    const v = await waitFor(() => cur.state.game.current === cur.state.me && cur.state.game);
    let res;
    if (v.phase === 'bidding') {
      if (!v.revealed) {
        // the cards are hidden from everyone until they look
        assert.strictEqual(v.myCards, null);
        res = await cur.emit('action', { type: 'reveal' });
        await waitFor(() => cur.state.game.revealed);
        continue;
      }
      const vv = cur.state.game;
      const n = vv.myCards.filter((c) => c.s === 'S' || c.r >= 13).length;
      res = await cur.emit('action', { type: 'bid', bid: Math.max(1, n) });
    } else {
      res = await cur.emit('action', { type: 'play', card: v.playable[0] });
    }
    assert.ok(res.ok, res.error);
    actions++;
    const snap = host.state.game;
    await waitFor(() => host.state.game !== snap, 3000).catch(() => {});
  }
  const g = host.state.game;
  assert.ok(g.finished, 'spades finished');
  // other players never see your cards
  assert.ok(clients.every((c) => !('hands' in c.state.game)));
  console.log(`✓ Spades over the network (4p, to 250): ${hands + 1} hands, ${actions} actions, final ${g.score[0]} – ${g.score[1]}`);
  await host.emit('endGame');
}

async function playHearts(clients) {
  const host = clients[0];
  await host.emit('setGame', { gameType: 'hearts' });
  const r = await host.emit('start');
  assert.ok(r.ok, r.error);
  await waitFor(() => clients.every((c) => c.state.game && c.state.game.type === 'hearts'));
  let hands = 0; let actions = 0;
  while (hands < 4 && actions < 20000) {
    await sleep(2);
    const g = host.state.game;
    if (g.finished) break;
    if (g.phase === 'trickEnd') { await waitFor(() => host.state.game.phase !== 'trickEnd', 4000); continue; }
    if (g.phase === 'roundEnd') {
      hands++;
      const h0 = g.hand;
      await clients[1].emit('action', { type: 'next' });
      await waitFor(() => host.state.game.hand > h0);
      continue;
    }
    if (g.phase === 'passing') {
      for (const c of clients) {
        const v = c.state.game;
        if (v.myPass) continue;
        const res = await c.emit('action', { type: 'pass', cards: v.myCards.slice(-3).map((x) => `${x.r}${x.s}`) });
        assert.ok(res.ok, res.error);
      }
      await waitFor(() => host.state.game.phase !== 'passing');
      // everyone sees the 3 cards they received
      await waitFor(() => clients.every((c) => c.state.game.received.length === 3));
      continue;
    }
    const cur = clients.find((c) => c.state.me === g.current);
    const v = await waitFor(() => cur.state.game.current === cur.state.me && cur.state.game);
    const res = await cur.emit('action', { type: 'play', card: v.playable[0] });
    assert.ok(res.ok, res.error);
    actions++;
    const snap = host.state.game;
    await waitFor(() => host.state.game !== snap, 3000).catch(() => {});
  }
  const g = host.state.game;
  assert.strictEqual(g.history.length, 4);
  assert.deepStrictEqual(g.history.map((x) => x.passDir), ['left', 'right', 'across', 'hold']);
  console.log(`✓ Hearts over the network (4 hands: left, right, across, hold), totals:`, g.order.map((id) => g.scores[id]).join(', '));
  await host.emit('endGame');
}

// Simple bot turn for Rummy using the shared meld (set) helper
const M = require('../games/melds');
async function playRummy(clients) {
  const host = clients[0];
  await host.emit('setGame', { gameType: 'rummy', options: { length: 'tally', callRummy: true } });
  const r = await host.emit('start');
  assert.ok(r.ok, r.error);
  await waitFor(() => clients.every((c) => c.state.game && c.state.game.type === 'rummy'));
  let hands = 0; let actions = 0; let melds = 0; let layoffs = 0; let calls = 0;
  while (hands < 3 && actions < 30000) {
    await sleep(1);
    const g = host.state.game;
    if (g.phase === 'roundEnd') {
      hands++;
      const h0 = g.hand;
      await clients[2].emit('action', { type: 'next' });
      await waitFor(() => host.state.game.hand > h0);
      continue;
    }
    // someone who isn't up calls Rummy whenever a discard fits a set
    if (g.callable) {
      const caller = clients.find((c) => c.state.me !== g.callable.from && c.state.game.canCallRummy);
      if (caller) {
        const r2 = await caller.emit('action', { type: 'callRummy' });
        if (r2.ok) calls++;
        await waitFor(() => !host.state.game.callable, 3000).catch(() => {});
        continue;
      }
    }
    const cur = clients.find((c) => c.state.me === g.current);
    const v = await waitFor(() => cur.state.game.current === cur.state.me && cur.state.game.phase === g.phase && cur.state.game);
    let res;
    if (v.phase === 'draw') res = await cur.emit('action', { type: 'draw', from: Math.random() < 0.3 ? 'discard' : 'stock' });
    else {
      const a = M.bestArrangement(v.myCards);
      const lay = Math.random() < 0.5 ? v.myCards.find((c) => v.melds.some((m) => M.isMeld([...m.cards, c]))) : null;
      if (a.melds.length) { res = await cur.emit('action', { type: 'meld', cards: a.melds[0].map(M.cardId) }); melds++; }
      else if (lay) { res = await cur.emit('action', { type: 'layoff', cards: [M.cardId(lay)], meld: v.melds.find((m) => M.isMeld([...m.cards, lay])).id }); layoffs++; }
      else {
        // sometimes throw away a card that fits a set, so others can call Rummy
        const fits = v.myCards.filter((c) => M.cardId(c) !== v.pickedUp && v.melds.some((m) => M.isMeld([...m.cards, c])));
        const pool = fits.length && Math.random() < 0.7 ? fits : v.myCards.filter((c) => M.cardId(c) !== v.pickedUp);
        const d = (pool.length ? pool : v.myCards)[Math.floor(Math.random() * (pool.length || v.myCards.length))];
        res = await cur.emit('action', { type: 'discard', card: M.cardId(d) });
      }
    }
    assert.ok(res.ok, res.error);
    actions++;
    const snap = host.state.game;
    await waitFor(() => host.state.game !== snap, 3000).catch(() => {});
  }
  const g = host.state.game;
  assert.ok(g.history.length >= 3);
  console.log(`✓ Rummy over the network (4p): ${g.history.length} hands, ${melds} sets laid down, ${layoffs} cards added to sets, ${calls} Rummy! calls, wins:`, g.order.map((id) => g.wins[id]).join(', '));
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
  await playUno(clients);
  await playWahoo(clients);
  await playSpades(clients);
  await playHearts(clients);
  await playRummy(clients);

  clients.forEach((c) => c.s.close());
  console.log('\nAll tests passed.');
  process.exit(0);
})().catch((e) => { console.error('TEST FAILED', e); process.exit(1); });
