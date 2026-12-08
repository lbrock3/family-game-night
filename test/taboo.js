// Taboo, end to end over real connections: teams, the card is hidden from the clue-giver's
// teammates (it never even reaches their browser), typed guesses, buzzing, the turn timer,
// and a full game to the finish. Run: npm run test:taboo
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { io } = require('socket.io-client');
const T = require('../games/taboo');

const PORT = 8113;
const URL = `http://localhost:${PORT}`;
const SAVE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fgn-tb-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function client(name) {
  const s = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
  const c = { s, name, token: `tok-${name}-${Math.random()}`, state: null, seen: [] };
  s.on('state', (st) => { c.state = st; if (st.game && st.game.card) c.seen.push(st.game.card.word); });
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
  // Guess matching
  assert.ok(T.isMatch('pizza', 'Pizza') && T.isMatch('the beach', 'Beach') && T.isMatch('icecream', 'Ice cream'));
  assert.ok(T.isMatch('Pancakes', 'Pancake') && T.isMatch("jack o lantern", "Jack-o'-lantern") && !T.isMatch('pizz', 'Pizza'));
  assert.ok(T.CARDS.length >= 200 && T.CARDS.every((c) => c.word && c.taboo.length === 5));
  console.log(`✓ ${T.CARDS.length} cards; typed guesses ignore case, spaces, "the" and plurals`);

  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), SAVE_DIR, DB_HOST: '', TABOO_MS_PER_SECOND: '25' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  server.stderr.on('data', (d) => { errors += d; });
  await new Promise((res) => server.stdout.on('data', (d) => { if (String(d).includes('running at')) res(); }));

  try {
    const ppl = ['Ann', 'Bob', 'Cy', 'Di'].map(client);
    const [a] = ppl;
    const made = await a.emit('create', { name: 'Ann', token: a.token });
    for (const p of ppl.slice(1)) await p.emit('join', { code: made.code, name: p.name, token: p.token });
    await a.emit('setGame', { gameType: 'taboo', options: { seconds: 45, rounds: 1 } });
    assert.ok((await a.emit('addBot', { level: 'easy' })).error, 'no bots in Taboo');
    assert.ok((await a.emit('start')).ok);
    await waitFor(() => ppl.every((p) => p.state.game && p.state.game.phase === 'teams'));
    const ids = Object.fromEntries(ppl.map((p) => [p.name, p.state.me]));
    const byId = Object.fromEntries(ppl.map((p) => [p.state.me, p]));
    console.log('✓ No bots allowed; the game opens on team setup');

    // Put Ann & Bob on Blue, Cy & Di on Orange
    for (let tries = 0; tries < 6; tries++) {
      const t = a.state.game.teams;
      const fix = ['Ann', 'Bob'].find((n) => !t.A.includes(ids[n])) || ['Cy', 'Di'].find((n) => !t.B.includes(ids[n]));
      if (!fix) break;
      await a.act({ type: 'switch', pid: ids[fix] });
      await sleep(50);
    }
    assert.ok((await a.act({ type: 'begin' })).ok);
    await waitFor(() => a.state.game.phase === 'ready');
    console.log('✓ Teams arranged by tapping ⇄');

    const g = () => a.state.game;
    const giver = byId[g().giver];
    const team = g().turnTeam;
    const mates = ppl.filter((p) => p !== giver && (team === 'A' ? ['Ann', 'Bob'] : ['Cy', 'Di']).includes(p.name));
    const rivals = ppl.filter((p) => !(team === 'A' ? ['Ann', 'Bob'] : ['Cy', 'Di']).includes(p.name));
    assert.ok((await mates[0].act({ type: 'start' })).error, 'only the clue-giver starts');
    assert.ok((await giver.act({ type: 'start' })).ok);
    await waitFor(() => giver.state.game.card && rivals[0].state.game.card);
    assert.strictEqual(mates[0].state.game.card, null);
    const word = giver.state.game.card.word;
    await mates[0].act({ type: 'guess', text: 'definitely not it' });
    await mates[0].act({ type: 'guess', text: word.toLowerCase() });
    await waitFor(() => g().scores[team] === 1);
    assert.ok((await giver.act({ type: 'buzz' })).error, 'the clue team cannot buzz');
    await rivals[0].act({ type: 'buzz' });
    await waitFor(() => g().scores[team === 'A' ? 'B' : 'A'] === 1);
    await giver.act({ type: 'skip' });
    await giver.act({ type: 'got' });
    await waitFor(() => g().scores[team] === 2);
    // the turn timer runs out (45 "seconds" at 25 ms each)
    await waitFor(() => g().phase === 'review', 4000);
    assert.strictEqual(mates[0].seen.length, 0, "the card never reached the guesser's browser");
    assert.deepStrictEqual(g().history[0].results.map((r) => r.result), ['got', 'buzz', 'skip', 'got']);
    console.log('✓ A full turn: typed guess, buzz, skip, got it, then time runs out — guessers never received the card');

    // Play the rest of the game
    for (let k = 0; k < 10 && !g().finished; k++) {
      if (g().phase === 'review') { await a.act({ type: 'next' }); await waitFor(() => g().phase !== 'review'); continue; }
      if (g().phase === 'ready') {
        const gv = byId[g().giver];
        await gv.act({ type: 'start' });
        await waitFor(() => gv.state.game.card);
        await gv.act({ type: 'got' });
        await waitFor(() => g().phase === 'review', 4000);
      }
    }
    assert.ok(g().finished, 'game finished after 1 round');
    assert.strictEqual(g().turnsPlayed, 4);
    console.log(`✓ Game over after everyone gave clues once (Blue ${g().scores.A} – Orange ${g().scores.B})`);
    assert.strictEqual(errors, '', errors);
    console.log('\nTaboo tests passed.');
    server.kill();
    process.exit(0);
  } catch (e) {
    console.error(e);
    console.error(errors);
    server.kill();
    process.exit(1);
  }
})();
