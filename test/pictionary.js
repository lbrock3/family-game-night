// Pictionary, end to end over real connections: picking a word, live stroke relay, catching up
// with the full drawing, the word staying hidden from guessers, "so close" staying private,
// scoring, both modes and the timers. Run: npm run test:pictionary
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { io } = require('socket.io-client');
const P = require('../games/pictionary');

const PORT = 8115;
const URL = `http://localhost:${PORT}`;
const SAVE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fgn-pc-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function client(name) {
  const s = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
  const c = { s, name, token: `tok-${name}-${Math.random()}`, state: null, segs: [], sawWord: false };
  s.on('state', (st) => { c.state = st; });
  s.on('draw:seg', (seg) => c.segs.push(seg));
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
  const n = P.WORDS.easy.length + P.WORDS.medium.length + P.WORDS.hard.length;
  assert.ok(n >= 300);
  assert.ok(P.isMatch('Hot-Dogs', 'hot dog') && P.isClose('pizze', 'pizza') && !P.isClose('cat', 'car'));
  console.log(`✓ ${n} words (easy ${P.WORDS.easy.length}, medium ${P.WORDS.medium.length}, hard ${P.WORDS.hard.length}); guess matching`);
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), SAVE_DIR, DB_HOST: '', PIC_MS_PER_SECOND: '25' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  server.stderr.on('data', (d) => { errors += d; });
  await new Promise((res) => server.stdout.on('data', (d) => { if (String(d).includes('running at')) res(); }));
  try {
    // ----- Everyone guesses -----
    const ppl = ['Ann', 'Bob', 'Cy'].map(client);
    const [a] = ppl;
    const made = await a.emit('create', { name: 'Ann', token: a.token });
    for (const p of ppl.slice(1)) await p.emit('join', { code: made.code, name: p.name, token: p.token });
    await a.emit('setGame', { gameType: 'pictionary', options: { mode: 'everyone', seconds: 120, rounds: 1, words: 'easy' } });
    assert.ok((await a.emit('addBot', { level: 'easy' })).error, 'no bots');
    assert.ok((await a.emit('start')).ok);
    await waitFor(() => ppl.every((p) => p.state.game && p.state.game.phase === 'choosing'));
    const byId = Object.fromEntries(ppl.map((p) => [p.state.me, p]));
    const g = () => a.state.game;
    let drawer = byId[g().drawer];
    let guessersP = ppl.filter((p) => p !== drawer);
    assert.strictEqual(guessersP[0].state.game.choices.length, 0);
    const word = drawer.state.game.choices[0];
    assert.ok((await guessersP[0].act({ type: 'choose', word })).error);
    await drawer.act({ type: 'choose', word });
    await waitFor(() => g().phase === 'drawing');
    for (const p of guessersP) assert.strictEqual(p.state.game.word, null);
    assert.ok(guessersP[0].state.game.blanks.length === word.length);
    console.log('✓ Only the drawer sees the three choices and the word; guessers get blanks');

    // live strokes
    drawer.s.emit('draw:seg', { id: 's1', c: '#e53935', w: 10, pts: [100, 100, 150, 120] });
    drawer.s.emit('draw:seg', { id: 's1', pts: [200, 150] });
    guessersP[0].s.emit('draw:seg', { id: 'evil', c: '#000000', w: 10, pts: [1, 1, 999, 699] });
    await waitFor(() => guessersP[0].segs.length >= 2 && guessersP[1].segs.length >= 2);
    assert.strictEqual(drawer.segs.length, 0, 'the drawer does not get their own strokes back');
    await sleep(100);
    assert.ok(guessersP.every((p) => p.segs.every((s) => s.id === 's1')), 'a guesser cannot draw');
    const sync = await guessersP[1].emit('draw:sync', {});
    assert.strictEqual(sync.strokes.length, 1);
    assert.deepStrictEqual(sync.strokes[0].pts, [100, 100, 150, 120, 200, 150]);
    console.log('✓ Strokes stream live to everyone else, and anyone can catch up on the whole drawing');

    await drawer.act({ type: 'undo' });
    await waitFor(() => g().strokeVersion > sync.version);
    assert.strictEqual((await guessersP[1].emit('draw:sync', {})).strokes.length, 0);
    console.log('✓ Undo removes the last stroke for everyone');

    // close guess is private, then right guesses
    const close = word.length >= 4 ? word.slice(0, -1) + (word.endsWith('z') ? 'y' : 'z') : null;
    await guessersP[0].act({ type: 'guess', text: 'definitely-not' });
    if (close) {
      await guessersP[0].act({ type: 'guess', text: close });
      await waitFor(() => guessersP[0].state.game.guesses.some((x) => x.close));
      await sleep(80);
      assert.ok(!guessersP[1].state.game.guesses.some((x) => x.close), 'only the guesser sees "so close"');
    }
    await guessersP[0].act({ type: 'guess', text: word.toUpperCase() });
    await waitFor(() => guessersP[0].state.game.word === word);
    assert.strictEqual(guessersP[1].state.game.word, null, 'others still cannot see it');
    assert.ok(!JSON.stringify(guessersP[1].state.game.guesses).toLowerCase().includes(`"${word.toLowerCase()}"`), 'the right answer is not shown to others');
    // Bob says it out loud; the drawer gives him credit
    assert.ok((await guessersP[0].act({ type: 'award', pid: guessersP[1].state.me })).error, 'only the drawer can give credit');
    assert.ok((await drawer.act({ type: 'award', pid: drawer.state.me })).error, 'the drawer cannot credit themself');
    await drawer.act({ type: 'award', pid: guessersP[1].state.me });
    await waitFor(() => g().phase === 'reveal');
    assert.ok(g().guesses.some((x) => x.said && x.pid === guessersP[1].state.me));
    const sc = g().scores;
    assert.ok(sc[guessersP[0].state.me] >= sc[guessersP[1].state.me] && sc[guessersP[1].state.me] >= 50);
    assert.strictEqual(sc[drawer.state.me], 50);
    console.log(`✓ Guessing: private "so close", right answers hidden from others, drawer credits a spoken answer; scores ${JSON.stringify(Object.values(sc))}`);

    // remaining turns run out on the clock (choose times out, drawing times out)
    for (let k = 0; k < 6 && !g().finished; k++) {
      await a.act({ type: 'next' });
      await waitFor(() => g().phase !== 'reveal');
      if (g().finished) break;
      await waitFor(() => g().phase === 'reveal', 6000);
    }
    assert.ok(g().finished, 'everyone drew once');
    console.log('✓ Word-picking and drawing clocks move the game along; game over after everyone drew');

    // ----- Teams -----
    const four = ['Dee', 'Eve', 'Fay', 'Gus'].map(client);
    const m2 = await four[0].emit('create', { name: 'Dee', token: four[0].token });
    for (const p of four.slice(1)) await p.emit('join', { code: m2.code, name: p.name, token: p.token });
    await four[0].emit('setGame', { gameType: 'pictionary', options: { mode: 'teams', seconds: 120, rounds: 1 } });
    await four[0].emit('start');
    await waitFor(() => four.every((p) => p.state.game && p.state.game.phase === 'teams'));
    await four[0].act({ type: 'begin' });
    const tg = () => four[0].state.game;
    await waitFor(() => tg().phase === 'choosing');
    const ids2 = Object.fromEntries(four.map((p) => [p.state.me, p]));
    const dr = ids2[tg().drawer];
    const team = tg().turnTeam;
    const mate = four.find((p) => p !== dr && tg().teams[team].includes(p.state.me));
    const rival = four.find((p) => tg().teams[team === 'A' ? 'B' : 'A'].includes(p.state.me));
    const w2 = dr.state.game.choices[1];
    await dr.act({ type: 'choose', word: w2 });
    await waitFor(() => tg().phase === 'drawing');
    assert.ok((await rival.act({ type: 'guess', text: w2 })).error, 'the other team cannot guess');
    assert.ok((await dr.act({ type: 'award', pid: rival.state.me })).error, 'cannot credit the other team');
    await dr.act({ type: 'award', pid: mate.state.me });
    await waitFor(() => tg().phase === 'reveal');
    assert.strictEqual(tg().teamScores[team], 1);
    console.log('✓ Teams: only the drawer’s team guesses; a spoken answer the drawer confirms scores and ends the turn');

    assert.strictEqual(errors, '', errors);
    console.log('\nPictionary tests passed.');
    server.kill();
    process.exit(0);
  } catch (e) {
    console.error(e); console.error(errors); server.kill(); process.exit(1);
  }
})();
