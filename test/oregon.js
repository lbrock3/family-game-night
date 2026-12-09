// The Oregon Trail rules, checked directly (no server): setup votes, the store, travel days,
// voting (ties, menu choices), rivers, forks, hunting, trading and sharing, both co-op modes.
// Then bot parties play whole journeys in both modes and at every level.
// Run: npm run test:oregon
process.env.OREGON_DAY_MS = '10';
const assert = require('assert');
const O = require('../games/oregon');
const B = require('../games/bots/oregon');

function make(ids, opts, bots = []) {
  const g = O.create(ids, opts);
  g.names = Object.fromEntries(ids.map((p) => [p, p.toUpperCase()]));
  g.botIds = bots;
  return g;
}
const realRandom = Math.random;
const ok = (r) => { assert.ok(r && r.ok, r && r.error); return r; };

// ---------- setup ----------
let g = make(['a', 'b', 'c'], { mode: 'family' });
assert.strictEqual(g.wagons.length, 1);
assert.strictEqual(g.wagons[0].people.length, 5);
assert.deepStrictEqual(g.wagons[0].people.slice(0, 3).map((p) => p.pid), ['a', 'b', 'c']);
ok(O.handle(g, 'a', { type: 'setup', month: 'may', occ: 'farmer' }));
ok(O.handle(g, 'b', { type: 'setup', month: 'apr', occ: 'banker' }));
assert.strictEqual(g.phase, 'setup');
assert.ok(O.handle(g, 'c', { type: 'setup', month: 'dec' }).error);
ok(O.handle(g, 'c', { type: 'setup', month: 'may', occ: 'banker' }));
assert.strictEqual(g.phase, 'store');
assert.strictEqual(O.view(g, 'a').dateText, 'May 1, 1848');
assert.strictEqual(g.wagons[0].occ, 'banker');
assert.strictEqual(g.wagons[0].money, 1600);
console.log('✓ Setup: the family votes on the month and the occupation');

// ---------- store ----------
assert.ok(O.handle(g, 'a', { type: 'ready' }).error, 'need oxen');
assert.ok(O.handle(g, 'a', { type: 'cart', item: 'food', qty: 99999 }).ok); // capped at the wagon's limit
assert.strictEqual(g.wagons[0].cart.food, 2000);
ok(O.handle(g, 'a', { type: 'cart', item: 'oxen', qty: 6 }));
ok(O.handle(g, 'b', { type: 'cart', item: 'ammo', qty: 200 }));
assert.strictEqual(O.costOf(g.wagons[0].cart), 2000 * 0.2 + 6 * 20 + 200 * 0.1);
ok(O.handle(g, 'b', { type: 'cart', item: 'ammo', qty: 2000 }));
assert.ok(O.handle(g, 'a', { type: 'cart', item: 'clothing', qty: 99 }).error, 'too expensive');
ok(O.handle(g, 'b', { type: 'cart', item: 'ammo', qty: 200 }));
ok(O.handle(g, 'a', { type: 'ready' }));
ok(O.handle(g, 'b', { type: 'ready' }));
ok(O.handle(g, 'b', { type: 'cart', item: 'clothing', qty: 10 }));
assert.ok(!g.wagons[0].readyBy.a, 'changing the cart un-readies everyone');
ok(O.handle(g, 'a', { type: 'ready' }));
ok(O.handle(g, 'b', { type: 'ready' }));
assert.strictEqual(g.phase, 'store');
ok(O.handle(g, 'c', { type: 'ready' }));
assert.strictEqual(g.phase, 'event');
assert.strictEqual(g.wagons[0].food, 2000);
assert.strictEqual(g.wagons[0].money, 1600 - 400 - 120 - 20 - 100);
assert.strictEqual(g.next, 'kansas');
console.log('✓ The store: shared cart, prices, money limit, everyone ready to leave');

// ---------- travel ----------
while (g.phase === 'event') ok(O.handle(g, 'a', { type: 'continue', n: g.msgs.length }));
assert.strictEqual(g.phase, 'travel');
assert.ok(O.deadline(g) > Date.now() - 100);
g.delay = 0;
const before = { day: g.day, miles: g.miles, food: g.wagons[0].food };
Math.random = () => 0.5; // calm days
O.timeout(g);
assert.strictEqual(g.day, before.day + 1);
assert.ok(g.miles > before.miles, 'moved');
assert.strictEqual(g.wagons[0].food, before.food - 15, '5 people eat 3 lb each on filling rations');
ok(O.handle(g, 'b', { type: 'stop' }));
assert.strictEqual(g.phase, 'menu');
assert.strictEqual(O.deadline(g), null);
console.log('✓ A day on the trail: miles, food eaten; anyone can stop the wagon');

// ---------- votes ----------
ok(O.handle(g, 'a', { type: 'vote', key: 'pace:grueling' }));
ok(O.handle(g, 'b', { type: 'vote', key: 'rations:meager' }));
assert.strictEqual(g.pace, 'steady');
ok(O.handle(g, 'c', { type: 'vote', key: 'rations:meager' }));
assert.strictEqual(g.wagons[0].rations, 'meager');
assert.strictEqual(g.phase, 'menu');
assert.ok(!g.vote.options.some((o) => o.key === 'rations:meager'));
ok(O.handle(g, 'a', { type: 'vote', key: 'rest1' }));
ok(O.handle(g, 'b', { type: 'vote', key: 'go' }));
ok(O.handle(g, 'b', { type: 'vote', key: 'pace:strenuous' })); // you can change your vote
ok(O.handle(g, 'c', { type: 'vote', key: 'go' }));
assert.strictEqual(g.phase, 'event', 'a three-way tie goes to the first player’s choice: rest');
assert.ok(g.msgs[0].text.startsWith('You rest'));
while (g.phase === 'event') ok(O.handle(g, 'b', { type: 'continue', n: g.msgs.length }));
assert.ok(O.handle(g, 'b', { type: 'continue', n: 99 }).error || g.phase === 'menu');
for (const p of ['a', 'b', 'c']) ok(O.handle(g, p, { type: 'vote', key: 'go' }));
assert.strictEqual(g.phase, 'travel');
console.log('✓ Votes: majority wins, ties go to the leader, you can change your vote');

// ---------- rivers ----------
// Jump to the Kansas River
g.toNext = 1;
O.timeout(g);
assert.strictEqual(g.at, 'kansas');
assert.ok(g.river && g.river.ferry === 5);
while (g.phase === 'event') ok(O.handle(g, 'a', { type: 'continue', n: g.msgs.length }));
assert.ok(g.vote.options.some((o) => o.key === 'cross'));
for (const p of ['a', 'b', 'c']) ok(O.handle(g, p, { type: 'vote', key: 'cross' }));
assert.strictEqual(g.phase, 'river');
const money = g.wagons[0].money;
g.river.depth = 4;
for (const p of ['a', 'b', 'c']) ok(O.handle(g, p, { type: 'vote', key: 'ferry' }));
assert.strictEqual(g.wagons[0].money, money - 5);
assert.strictEqual(g.next, 'bigblue');
console.log('✓ Rivers: depth and width, the ferry costs $5, then on to the Big Blue');
while (g.phase === 'event') ok(O.handle(g, 'a', { type: 'continue', n: g.msgs.length }));

// Fording a shallow river is safe; a deep one swamps the wagon
g.toNext = 1;
O.timeout(g);
while (g.phase === 'event') ok(O.handle(g, 'a', { type: 'continue', n: g.msgs.length }));
g.river.depth = 1.2;
for (const p of ['a', 'b', 'c']) ok(O.handle(g, p, { type: 'vote', key: 'cross' }));
assert.ok(g.vote.options.find((o) => o.key === 'caulk').disabled, 'too shallow to float');
assert.ok(!g.vote.options.some((o) => o.key === 'ferry'), 'no ferry on the Big Blue');
const food = g.wagons[0].food;
for (const p of ['a', 'b', 'c']) ok(O.handle(g, p, { type: 'vote', key: 'ford' }));
assert.ok(g.wagons[0].food >= food - 15 * 2, 'nothing lost');
console.log('✓ A shallow ford is safe; you can’t float a wagon in 1.2 feet of water');

// ---------- forks ----------
Math.random = realRandom;
const g2 = make(['a'], { mode: 'family' });
g2.phase = 'menu';
g2.at = 'southpass';
g2.wagons[0].food = 500; g2.wagons[0].oxen = 6; g2.wagons[0].ammo = 50;
O.handle(g2, 'a', { type: 'trade' });
assert.ok(g2.wagons[0].offer && g2.wagons[0].offer.want);
assert.ok(O.handle(g2, 'a', { type: 'trade' }).error, 'one trade offer a day');
g2.vote = { topic: 'menu', options: [{ key: 'go', label: 'go' }], picks: {} };
ok(O.handle(g2, 'a', { type: 'vote', key: 'go' }));
assert.strictEqual(g2.phase, 'fork');
assert.deepStrictEqual(g2.vote.options.map((o) => o.key), ['route0', 'route1']);
ok(O.handle(g2, 'a', { type: 'vote', key: 'route1' }));
assert.strictEqual(g2.next, 'bridger');
assert.strictEqual(g2.toNext, 125);
console.log('✓ South Pass: vote on the shortcut or Fort Bridger; one trade offer a day');

// The Barlow Road needs more than the toll
const g3 = make(['a', 'b'], { mode: 'train' });
g3.phase = 'menu'; g3.at = 'dalles';
for (const w of g3.wagons) { w.money = 30; w.oxen = 6; w.food = 300; w.occ = 'farmer'; }
g3.vote = { topic: 'menu', options: [{ key: 'go', label: 'go' }], picks: {} };
ok(O.handle(g3, 'a', { type: 'vote', key: 'go' }));
ok(O.handle(g3, 'b', { type: 'vote', key: 'go' }));
assert.strictEqual(g3.phase, 'fork');
assert.ok(g3.vote.options[1].disabled, '$60 isn’t more than 2 × $30');
g3.vote.options[1].disabled = null;
g3.wagons[0].money = 100; g3.wagons[1].money = 5;
ok(O.handle(g3, 'a', { type: 'vote', key: 'route1' }));
ok(O.handle(g3, 'b', { type: 'vote', key: 'route1' }));
assert.strictEqual(g3.wagons[0].money + g3.wagons[1].money, 105 - 60, 'the richer wagon covers the poorer one');
assert.strictEqual(g3.next, 'willamette');
console.log('✓ The Barlow Road: the toll, and wagons help each other pay it');

// ---------- wagon train ----------
const t = make(['a', 'b'], { mode: 'train' }, ['b']);
assert.strictEqual(t.wagons.length, 2);
ok(O.handle(t, 'a', { type: 'setup', month: 'apr', occ: 'farmer' }));
ok(O.handle(t, 'b', { type: 'setup', month: 'apr', occ: 'banker' }));
assert.deepStrictEqual(t.wagons.map((w) => w.money), [400, 1600]);
ok(O.handle(t, 'a', { type: 'suggest' }));
assert.ok(O.costOf(t.wagons[0].cart) <= 400 && t.wagons[0].cart.oxen >= 2);
ok(O.handle(t, 'b', { type: 'suggest' }));
ok(O.handle(t, 'a', { type: 'ready' }));
ok(O.handle(t, 'b', { type: 'ready' }));
while (t.phase === 'event') ok(O.handle(t, 'a', { type: 'continue', n: t.msgs.length }));
ok(O.handle(t, 'a', { type: 'stop' }));
ok(O.handle(t, 'a', { type: 'rations', level: 'bare' }));
assert.strictEqual(t.wagons[0].rations, 'bare');
assert.strictEqual(t.wagons[1].rations, 'filling', 'each wagon has its own rations');
assert.ok(!t.vote.options.some((o) => o.key.startsWith('rations')));
const f0 = t.wagons[0].food;
ok(O.handle(t, 'b', { type: 'give', to: 'w0', item: 'food', qty: 50 }));
assert.strictEqual(t.wagons[0].food, f0 + 50);
assert.ok(O.handle(t, 'a', { type: 'give', to: 'w0', item: 'food', qty: 1 }).error);
console.log('✓ Wagon train: own money, own store, own rations; wagons share supplies');

// Each wagon picks its own way across
t.at = 'kansas'; t.phase = 'menu';
t.river = { depth: 4, width: 700, ferry: 5, guide: false, picks: {} };
t.vote = { topic: 'menu', options: [{ key: 'cross', label: 'cross' }], picks: {} };
ok(O.handle(t, 'a', { type: 'vote', key: 'cross' }));
ok(O.handle(t, 'b', { type: 'vote', key: 'cross' }));
assert.strictEqual(t.phase, 'river');
assert.strictEqual(t.vote, null);
const m0 = t.wagons.map((w) => w.money);
ok(O.handle(t, 'a', { type: 'cross', key: 'caulk' }));
assert.strictEqual(t.phase, 'river');
ok(O.handle(t, 'b', { type: 'cross', key: 'ferry' }));
assert.strictEqual(t.wagons[1].money, m0[1] - 5);
assert.strictEqual(t.wagons[0].money, m0[0]);
assert.strictEqual(t.next, 'bigblue');
console.log('✓ Wagon train rivers: each wagon picks how to cross');

// ---------- hunting ----------
const hh = make(['a', 'b'], { mode: 'family' });
hh.phase = 'menu'; hh.at = 'chimney'; hh.route = ['independence', 'chimney'];
hh.wagons[0].ammo = 30; hh.wagons[0].food = 10;
hh.vote = { topic: 'menu', options: [{ key: 'hunt', label: 'hunt' }], picks: {} };
ok(O.handle(hh, 'a', { type: 'vote', key: 'hunt' }));
ok(O.handle(hh, 'b', { type: 'vote', key: 'hunt' }));
assert.strictEqual(hh.phase, 'hunt');
const H = hh.hunt;
assert.ok(H.animals.length >= 12 && H.plains);
// Pretend time has passed so the first animal is on the field
const a0 = H.animals.find((x) => x.kind === 'bison') || H.animals[0];
H.startAt = Date.now() - a0.t0 - 2000;
ok(O.handle(hh, 'a', { type: 'shoot', x: 100, y: 100, animal: a0.id }));
assert.ok(a0.dead && a0.dead.by === 'a');
assert.strictEqual(hh.wagons[0].ammo, 29);
ok(O.handle(hh, 'b', { type: 'shoot', x: 100, y: 100, animal: a0.id }));
assert.strictEqual(H.kills.b, undefined, 'it’s already been shot');
ok(O.handle(hh, 'a', { type: 'huntDone' }));
assert.strictEqual(hh.phase, 'hunt');
ok(O.handle(hh, 'b', { type: 'huntDone' }));
assert.strictEqual(hh.phase, 'event');
const got = O.ANIMALS[a0.kind].lb;
assert.ok(hh.wagons[0].food >= 10 + Math.min(got, 200) - 15 - 1, `food after hunting ${hh.wagons[0].food}`);
assert.ok(hh.msgs[0].text.includes(`${got} pounds`));
console.log(`✓ Hunting: shared field, one hunter per animal, ${got} lb of ${a0.kind} carried back (100 lb a hunter)`);

// ---------- people leaving ----------
const lv = make(['a', 'b'], { mode: 'train' });
ok(O.handle(lv, 'a', { type: 'setup', month: 'apr', occ: 'farmer' }));
O.removePlayer(lv, 'b');
assert.strictEqual(lv.phase, 'store');
assert.ok(lv.wagons[1].ready && lv.wagons[1].label === 'B', 'their wagon is packed and follows along');
ok(O.handle(lv, 'a', { type: 'suggest' }));
ok(O.handle(lv, 'a', { type: 'ready' }));
assert.notStrictEqual(lv.phase, 'store');
console.log('✓ Someone leaves: their wagon rolls on with the train');

// ---------- bot journeys ----------
function play(mode, level, n) {
  const ids = Array.from({ length: n }, (_, i) => `bot${i}`);
  const game = make(ids, { mode, level }, ids);
  for (let step = 0; step < 40000; step++) {
    if (game.finished) return game;
    let acted = false;
    for (const p of ids) {
      const a = B.decide(O.view(game, p), level, p);
      if (!a || a.type === 'wait') continue;
      const { _wait, _fast, _priority, ...act } = a;
      const r = O.handle(game, p, act);
      if (r.error) throw new Error(`${p} ${JSON.stringify(act)}: ${r.error} (phase ${game.phase})`);
      acted = true;
      break;
    }
    if (acted) continue;
    if (game.phase === 'hunt') {
      // Fast-forward the hunt clock
      game.hunt.startAt -= 1500; game.hunt.endAt -= 1500;
      if (game.hunt.endAt < Date.now()) O.timeout(game);
      continue;
    }
    if (O.deadline(game)) { O.timeout(game); continue; }
    throw new Error(`stuck in ${game.phase}`);
  }
  throw new Error(`journey took too long: ${game.phase} day ${game.day} at ${game.at} next ${game.next} ${JSON.stringify(game.vote)} ${game.log.slice(-5).join(' | ')}`);
}
const results = {};
for (const mode of ['family', 'train']) {
  for (const level of ['easy', 'normal', 'hard']) {
    let won = 0, games = 0, alive = 0, days = 0;
    const N = level === 'normal' ? 30 : 15;
    for (let i = 0; i < N; i++) {
      const gg = play(mode, level, 1 + (i % 4));
      games++;
      if (gg.won) { won++; alive += gg.wagons.reduce((s, w) => s + w.people.filter((p) => p.alive).length, 0) / gg.wagons.length; days += gg.day - gg.startDay; }
      for (const w of gg.wagons) for (const k of ['food', 'oxen', 'clothing', 'ammo', 'money']) assert.ok(w[k] >= 0, `${k} went negative`);
    }
    results[`${mode}/${level}`] = `${won}/${games} reached Oregon` + (won ? `, ${(alive / won).toFixed(1)} of 5 alive a wagon, ${Math.round(days / won)} days` : '');
  }
}
for (const [k, v] of Object.entries(results)) console.log(`✓ Bots ${k}: ${v}`);
console.log('All Oregon Trail tests passed.');
