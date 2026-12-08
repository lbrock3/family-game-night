// Balderdash, end to end over real connections: writing, voting (nobody can see who wrote what
// until the reveal), scoring, the timers, and a full game. Run: npm run test:balderdash
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { io } = require('socket.io-client');
const B = require('../games/balderdash');

const PORT = 8114;
const URL = `http://localhost:${PORT}`;
const SAVE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fgn-bd-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function client(name) {
  const s = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
  const c = { s, name, token: `tok-${name}-${Math.random()}`, state: null, leaks: 0 };
  s.on('state', (st) => {
    c.state = st;
    const g = st.game;
    if (g && g.phase === 'voting' && g.entries.some((e) => 'authors' in e || 'real' in e)) c.leaks += 1;
  });
  c.emit = (ev, data) => new Promise((res) => { s.emit(ev, data, (r) => res(r || {})); setTimeout(() => res({ timeout: true }), 2000); });
  c.act = (a) => c.emit('action', a);
  return c;
}
async function waitFor(fn, ms = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(10); }
  throw new Error('timeout waiting');
}

(async () => {
  assert.ok(B.WORDS.length >= 100 && B.WORDS.every((w) => w.word && w.def));
  console.log(`✓ ${B.WORDS.length} words with definitions`);
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), SAVE_DIR, DB_HOST: '', BD_MS_PER_SECOND: '20' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  server.stderr.on('data', (d) => { errors += d; });
  await new Promise((res) => server.stdout.on('data', (d) => { if (String(d).includes('running at')) res(); }));
  try {
    const ppl = ['Ann', 'Bob', 'Cy'].map(client);
    const [a, b, c] = ppl;
    const made = await a.emit('create', { name: 'Ann', token: a.token });
    for (const p of [b, c]) await p.emit('join', { code: made.code, name: p.name, token: p.token });
    await a.emit('setGame', { gameType: 'balderdash', options: { rounds: 5, seconds: 90 } });
    assert.ok((await a.emit('addBot', { level: 'easy' })).error, 'no bots');
    assert.ok((await a.emit('start')).ok);
    await waitFor(() => ppl.every((p) => p.state.game && p.state.game.phase === 'writing'));
    const g = () => a.state.game;
    assert.strictEqual(g().realDef, null, 'the real definition is secret while writing');
    console.log('✓ No bots; everyone sees the word, nobody sees its meaning');

    await a.act({ type: 'write', text: 'A small brass bell on a goat' });
    await b.act({ type: 'write', text: 'To sneeze loudly in church' });
    await c.act({ type: 'write', text: 'An old word for a puddle' });
    await waitFor(() => ppl.every((p) => p.state.game.phase === 'voting'));
    assert.strictEqual(g().entries.length, 4);
    const mineA = a.state.game.entries.find((e) => e.mine);
    assert.ok(mineA && mineA.text.includes('goat'));
    assert.ok((await a.act({ type: 'vote', id: mineA.id })).error, 'cannot vote for your own');
    // Everyone votes for Ann's fake except Ann, who votes for Bob's
    const bobs = a.state.game.entries.find((e) => e.text.includes('sneeze'));
    await a.act({ type: 'vote', id: bobs.id });
    await b.act({ type: 'vote', id: b.state.game.entries.find((e) => e.text.includes('goat')).id });
    await c.act({ type: 'vote', id: c.state.game.entries.find((e) => e.text.includes('goat')).id });
    await waitFor(() => g().phase === 'reveal');
    assert.deepStrictEqual(g().points, { [a.state.me]: 2, [b.state.me]: 1, [c.state.me]: 0 });
    assert.ok(g().realDef && g().entries.some((e) => e.real));
    assert.strictEqual(ppl.reduce((n, p) => n + p.leaks, 0), 0, 'authors never sent during voting');
    console.log('✓ Votes and points (+1 per vote fooled); authors stay hidden until the reveal');

    // Timers: writing runs out, then voting runs out
    await b.act({ type: 'next' });
    await waitFor(() => g().phase === 'writing' && g().round === 2);
    await a.act({ type: 'write', text: 'Only Ann wrote one' });
    await waitFor(() => g().phase === 'voting', 4000);
    await waitFor(() => g().phase === 'reveal', 4000);
    console.log('✓ Writing and voting clocks move the game on');

    for (let k = 0; k < 10 && !g().finished; k++) {
      await a.act({ type: 'next' });
      await waitFor(() => g().phase !== 'reveal');
      if (g().finished) break;
      for (const p of ppl) await p.act({ type: 'write', text: `${p.name}'s idea number ${k}` });
      await waitFor(() => g().phase === 'voting');
      for (const p of ppl) await p.act({ type: 'vote', id: p.state.game.entries.find((e) => !e.mine).id });
      await waitFor(() => g().phase === 'reveal');
    }
    assert.ok(g().finished && g().round === 5);
    console.log('✓ A 5-word game plays to the end');
    assert.strictEqual(errors, '', errors);
    console.log('\nBalderdash tests passed.');
    server.kill();
    process.exit(0);
  } catch (e) {
    console.error(e); console.error(errors); server.kill(); process.exit(1);
  }
})();
