// Correspondence games (Chess, Risk) over real connections: players leave and come back,
// the home page list says whose turn it is, bots move while nobody is on the page, time
// limits run without anyone there, and all of it survives a server restart.
// A "day" is shortened to a fraction of a second for the test. Run: npm run test:correspondence
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { io } = require('socket.io-client');

const PORT = 8119;
const URL = `http://localhost:${PORT}`;
const SAVE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fgn-corr-'));
const DAY = 2500; // ms
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server = null;
let errors = '';
async function startServer() {
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), SAVE_DIR, DB_HOST: '', BOT_DELAY_MS: '60', CORR_MS_PER_DAY: String(DAY) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr.on('data', (d) => { errors += d; });
  await new Promise((res) => server.stdout.on('data', (d) => { if (String(d).includes('running at')) res(); }));
}
async function stopServer() { const s = server; server = null; s.kill('SIGTERM'); await new Promise((r) => s.on('exit', r)); }
function client(name, token) {
  const s = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false });
  const c = { s, name, token: token || `tok-${name}-${Math.random()}`, state: null };
  s.on('state', (st) => { c.state = st; });
  c.emit = (ev, data) => new Promise((res) => { s.emit(ev, data, (r) => res(r || {})); setTimeout(() => res({ timeout: true }), 4000); });
  c.act = (a) => c.emit('action', a);
  c.ready = () => new Promise((res) => { if (s.connected) res(); else s.on('connect', res); });
  return c;
}
async function waitFor(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(25); }
  throw new Error('timeout waiting');
}
const listFor = async (token) => { const c = client('list', token); await c.ready(); const r = await c.emit('saves:list', { token }); c.s.close(); return r.games || []; };

(async () => {
  await startServer();
  try {
    // --- Chess between two people, days apart ---
    const ann = client('Ann'); const bo = client('Bo');
    await ann.ready(); await bo.ready();
    const r = await ann.emit('create', { name: 'Ann', token: ann.token });
    const code = r.code;
    assert.ok((await bo.emit('join', { code, name: 'Bo', token: bo.token })).ok);
    assert.ok((await ann.emit('setGame', { gameType: 'chess', options: { play: 'mail', turnDays: 0 } })).ok);
    assert.ok((await ann.emit('start')).ok);
    await waitFor(() => ann.state.game && bo.state.game);
    const [W, Bk] = ann.state.game.myColor === 'w' ? [ann, bo] : [bo, ann];
    assert.ok((await W.act({ type: 'move', from: 'e2', to: 'e4' })).ok);
    // Both close the page
    ann.s.close(); bo.s.close();
    await sleep(800);
    let blist = await listFor(Bk.token);
    let wlist = await listFor(W.token);
    const bGame = blist.find((g) => g.code === code);
    assert.ok(bGame && bGame.corr && bGame.myTurn, 'Black sees “Your turn!”');
    assert.ok(!wlist.find((g) => g.code === code).myTurn, 'White is waiting');
    assert.deepStrictEqual(wlist.find((g) => g.code === code).waitingFor, [Bk.name]);
    console.log('✓ The home page list shows whose turn it is after everyone leaves');
    // Black comes back the next “day”, moves, leaves
    const bk2 = client(Bk.name, Bk.token); await bk2.ready();
    assert.ok((await bk2.emit('join', { code, name: Bk.name, token: Bk.token })).ok);
    await waitFor(() => bk2.state && bk2.state.game && bk2.state.game.myTurn);
    assert.ok((await bk2.act({ type: 'move', from: 'e7', to: 'e5' })).ok);
    bk2.s.close();
    await sleep(700);
    wlist = await listFor(W.token);
    assert.ok(wlist.find((g) => g.code === code).myTurn);
    console.log('✓ Coming back later to make a move hands the turn over');

    // --- Chess against a bot: the bot replies after you leave ---
    const cy = client('Cy'); await cy.ready();
    const r2 = await cy.emit('create', { name: 'Cy', token: cy.token });
    assert.ok((await cy.emit('setGame', { gameType: 'chess', options: { play: 'mail' } })).ok);
    assert.ok((await cy.emit('addBot', { level: 'easy' })).ok);
    assert.ok((await cy.emit('start')).ok);
    await waitFor(() => cy.state.game);
    if (cy.state.game.myColor !== 'w') { await cy.act({ type: 'swap' }); await waitFor(() => cy.state.game.myColor === 'w'); }
    await waitFor(() => cy.state.game.myTurn);
    assert.ok((await cy.act({ type: 'move', from: 'd2', to: 'd4' })).ok);
    cy.s.close(); // leaves straight away
    await waitFor(async () => { const l = await listFor(cy.token); const g = l.find((x) => x.code === r2.code); return g && g.myTurn; });
    console.log('✓ A bot takes its turn while nobody is on the page');

    // --- Time limit: a player who doesn't move in time loses ---
    const d1 = client('Di'); const e1 = client('Ed'); await d1.ready(); await e1.ready();
    const r3 = await d1.emit('create', { name: 'Di', token: d1.token });
    assert.ok((await e1.emit('join', { code: r3.code, name: 'Ed', token: e1.token })).ok);
    assert.ok((await d1.emit('setGame', { gameType: 'chess', options: { play: 'mail', turnDays: 1 } })).ok);
    assert.ok((await d1.emit('start')).ok);
    await waitFor(() => d1.state.game && e1.state.game);
    const [W3, B3] = d1.state.game.myColor === 'w' ? [d1, e1] : [e1, d1];
    assert.ok(W3.state.game.deadlineAt > Date.now());
    assert.ok((await W3.act({ type: 'move', from: 'g1', to: 'f3' })).ok);
    await waitFor(() => W3.state.game.finished, DAY * 3);
    assert.ok(/ran out of time/.test(W3.state.game.result) && W3.state.game.winners[0] === W3.state.me);
    d1.s.close(); e1.s.close();
    console.log('✓ With a 1-day limit, not moving in time loses the game');

    // --- Risk, time limit, and a server restart in the middle ---
    const fi = client('Fi'); const gu = client('Gu'); await fi.ready(); await gu.ready();
    const r4 = await fi.emit('create', { name: 'Fi', token: fi.token });
    assert.ok((await gu.emit('join', { code: r4.code, name: 'Gu', token: gu.token })).ok);
    assert.ok((await fi.emit('setGame', { gameType: 'risk', options: { map: 'duel', play: 'mail', turnDays: 1 } })).ok);
    assert.ok((await fi.emit('start')).ok);
    await waitFor(() => fi.state.game && gu.state.game);
    const first = fi.state.game.current;
    fi.s.close(); gu.s.close();
    await sleep(1000); // saved
    const firstToken = first === fi.state.me ? fi.token : gu.token;
    const otherToken = first === fi.state.me ? gu.token : fi.token;
    assert.ok((await listFor(firstToken)).find((g) => g.code === r4.code).myTurn);
    await stopServer(); // the server goes down before the deadline…
    await sleep(DAY + 500); // …and the deadline passes while it's down
    await startServer();
    // Opening the home page settles the late turn: the turn moves on to the other player
    let ol = await listFor(otherToken);
    await waitFor(async () => { ol = await listFor(otherToken); const g = ol.find((x) => x.code === r4.code); return g && g.myTurn; }, 6000);
    console.log('✓ Risk: a turn that ran out while the server was down is finished for the player, and the turn moves on');
    assert.ok(!errors.includes('Error'), errors);
    console.log('\nCorrespondence tests passed.');
  } catch (e) {
    console.error(e, errors);
    process.exitCode = 1;
  } finally {
    if (server) await stopServer();
  }
})();
