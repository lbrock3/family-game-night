// Risk rules, checked directly (no server), then bots play full games on every map and goal.
// Run: npm run test:risk
const assert = require('assert');
const R = require('../games/risk');
const B = require('../games/bots/risk');
const { MAPS } = require('../games/risk/maps');

// Maps
for (const m of Object.values(MAPS)) {
  const seen = new Set([0]); const q = [0];
  while (q.length) { const r = q.shift(); for (const n of m.neighbors[r]) if (!seen.has(n)) { seen.add(n); q.push(n); } }
  assert.strictEqual(seen.size, m.territories.length, `${m.name} is all connected`);
  m.neighbors.forEach((ns, t) => ns.forEach((n) => assert.ok(m.neighbors[n].includes(t))));
}
assert.strictEqual(MAPS.classic.territories.length, 42);
assert.strictEqual(MAPS.classic.edges.length, 83);
assert.deepStrictEqual(MAPS.classic.continents.map((c) => [c.members.length, c.bonus]), [[9, 5], [4, 2], [7, 5], [6, 3], [12, 7], [4, 2]]);
// The drawn world map (public/risk-geo.js) must match the rules: every territory has a shape,
// and territories that border each other in the rules touch on the drawing (except the two
// crossings drawn as lines: Central America–Venezuela and Egypt–Middle East).
{
  const G = require('../public/risk-geo.js').build();
  const names = MAPS.classic.territories.map((t) => t.name);
  assert.deepStrictEqual(names.filter((n) => !G.shapes[n]), [], 'every territory has a shape');
  assert.deepStrictEqual(G.unplacedSites, [], 'every site is on land');
  const segDist = (p, a, b) => { const dx = b[0] - a[0]; const dy = b[1] - a[1]; const L = dx * dx + dy * dy || 1; let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L; t = Math.max(0, Math.min(1, t)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
  const touches = (A, B) => { let hits = 0; for (const pa of A) for (const p of pa) if (B.some((pb) => pb.some((q, i) => segDist(p, q, pb[(i + 1) % pb.length]) < 0.6))) hits++; return hits >= 2; };
  const lines = new Set(['Central America|Venezuela', 'Egypt|Middle East']);
  for (const [a, b, kind] of MAPS.classic.edges) {
    if (kind) continue;
    const pair = `${names[a]}|${names[b]}`;
    if (lines.has(pair)) continue;
    assert.ok(touches(G.shapes[names[a]], G.shapes[names[b]]), `${pair} should touch on the map`);
  }
}
console.log('✓ Maps: Classic World has 42 territories, 83 borders and the usual continent bonuses; every map is connected; the drawn world map matches the borders');

// Card sets and values
const c = (kind) => ({ kind });
assert.ok(R.isSet([c('infantry'), c('infantry'), c('infantry')]) && R.isSet([c('infantry'), c('cavalry'), c('artillery')]) && R.isSet([c('wild'), c('infantry'), c('cavalry')]));
assert.ok(!R.isSet([c('infantry'), c('infantry'), c('cavalry')]));
assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 6, 7].map(R.tradeValue), [4, 6, 8, 10, 12, 15, 20, 25]);
console.log('✓ Card sets: 3 alike, 1 of each, or with a wild; worth 4, 6, 8, 10, 12, 15, 20, 25…');

function fresh(n, opts = {}) {
  const ids = Array.from({ length: n }, (_, k) => `p${k}`);
  const g = R.create(ids, opts);
  g.names = Object.fromEntries(ids.map((p) => [p, p.toUpperCase()]));
  return g;
}
// Random setup: all territories dealt, starting armies right
let g = fresh(3);
assert.ok(g.owner.every((o) => o));
const total = (p) => g.owner.reduce((s, o, t) => s + (o === p ? g.armies[t] : 0), 0) + g.pool[p];
assert.ok(g.order.every((p) => total(p) === 35));
// Place everything
while (g.phase === 'setupPlace') { const p = g.order[g.cur]; const t = g.owner.indexOf(p); assert.ok(R.handle(g, p, { type: 'place', t, n: 100 }).ok); }
assert.strictEqual(g.phase, 'reinforce');
console.log('✓ Random setup: 3 players get 35 armies each, then place them');

// 2 players: Neutral
g = fresh(2);
assert.ok(g.neutral && g.owner.includes('neutral') && g.pool.neutral === 0);
console.log('✓ 2 players: a Neutral army holds a third of the territories');

// Pick setup
g = fresh(3, { setup: 'pick' });
assert.strictEqual(g.phase, 'pick');
let k = 0;
while (g.phase === 'pick') { const p = g.order[g.cur]; const free = g.owner.indexOf(null); assert.ok(R.handle(g, p, { type: 'pick', t: free }).ok); k++; }
assert.strictEqual(k, 42);
assert.ok(R.handle(g, g.order[g.cur], { type: 'pick', t: 0 }).error);
console.log('✓ Pick setup: players take turns claiming all 42 territories');

// Reinforcements: territories ÷ 3 and continent bonus
const map = MAPS.classic;
g = fresh(3);
const [A, Bp, C] = g.order;
g.owner = g.owner.map((_, t) => (t % 2 ? Bp : C));
for (const t of map.continents[5].members) g.owner[t] = A; // Australia
g.owner[13] = A; // Iceland
assert.strictEqual(R.reinforcements(g, A).total, 3 + 2);
for (const t of map.continents[2].members) g.owner[t] = A; // all of Europe
assert.strictEqual(R.reinforcements(g, A).total, Math.floor(11 / 3) + 2 + 5);
console.log('✓ Reinforcements: territories ÷ 3 plus continent bonuses (Australia +2)');

// Battles, conquering, moving in, fortify, cards
g = fresh(3);
const [P, Q] = g.order;
g.owner = g.owner.map(() => Q);
g.armies = g.armies.map(() => 1);
const alaska = 0;
const nwt = 1;
const alberta = 3;
g.owner[alaska] = P; g.armies[alaska] = 30;
g.owner[alberta] = P; g.armies[alberta] = 1;
g.owner[2] = g.order[2]; // keep the third player alive
g.phase = 'attack'; g.cur = g.order.indexOf(P);
assert.ok(R.handle(g, P, { type: 'attack', from: alaska, to: 5 }).error, 'not a neighbor');
assert.ok(R.handle(g, P, { type: 'attack', from: alaska, to: alberta }).error, 'own territory');
let r = R.handle(g, P, { type: 'attack', from: alaska, to: nwt, blitz: true });
assert.ok(r.ok && g.owner[nwt] === P && g.phase === 'occupy' && g.occupy.max === g.armies[alaska] - 1);
assert.ok(R.handle(g, P, { type: 'move', n: 5 }).ok && g.armies[nwt] === 5 && g.phase === 'attack');
assert.ok(R.handle(g, P, { type: 'endAttack' }).ok && g.phase === 'fortify');
assert.ok(R.handle(g, P, { type: 'fortify', from: nwt, to: alberta, n: 99 }).error);
const before = g.armies[alberta];
assert.ok(R.handle(g, P, { type: 'fortify', from: nwt, to: alberta, n: 3 }).ok && g.armies[alberta] === before + 3);
assert.strictEqual(g.cards[P].length, 1, 'a card for conquering');
assert.notStrictEqual(g.order[g.cur], P);
console.log('✓ Attack, blitz, move in, fortify through your own territories, and a card for conquering');

// Dice: losses always add up to the dice compared
g = fresh(3);
g.owner = g.owner.map((_, t) => (t === 0 ? g.order[0] : g.order[1 + (t % 2)]));
for (let i = 0; i < 300; i++) {
  g.phase = 'attack'; g.cur = 0; g.owner[1] = g.order[1]; g.armies[0] = 10; g.armies[1] = 5;
  R.handle(g, g.order[0], { type: 'attack', from: 0, to: 1 });
  const b = g.lastBattle;
  assert.strictEqual(b.al + b.dl, 2);
  assert.ok(b.a.length === 3 && b.d.length === 2);
}
console.log('✓ Dice: 3 attack dice vs 2 defense dice, two armies lost each roll');

// Knocking out a player hands over their cards (and 6+ cards forces a trade)
g = fresh(3);
const [X, Y, Z] = g.order;
g.owner = g.owner.map(() => Z);
g.armies = g.armies.map(() => 3);
g.owner[0] = X; g.armies[0] = 40;
g.owner[1] = Y; g.armies[1] = 1;
g.cards[Y] = [0, 3, 6];
g.cards[X] = [9, 12, 15];
g.phase = 'attack'; g.cur = g.order.indexOf(X);
R.handle(g, X, { type: 'attack', from: 0, to: 1, blitz: true });
assert.ok(g.out.includes(Y) && g.cards[X].length === 6 && g.mustTrade);
if (g.phase === 'occupy') R.handle(g, X, { type: 'move', n: 5 });
assert.strictEqual(g.phase, 'reinforce');
assert.ok(R.handle(g, X, { type: 'place', t: 0, n: 1 }).error, 'must trade first');
assert.ok(R.handle(g, X, { type: 'trade', cards: [0, 3, 6] }).ok);
console.log('✓ Knocking someone out takes their cards; 6+ cards means trading right away');

// Bots play every map, goal and setup
const lv = ['easy', 'normal', 'hard'];
let games = 0;
for (const mapId of Object.keys(MAPS)) for (const goal of ['classic', 'missions', 'capitals', 'turns']) for (const setup of ['random', 'pick']) {
  for (let i = 0; i < 3; i++) {
    const np = 2 + ((i + games) % 5);
    const s = fresh(np, { map: mapId, goal, setup, rounds: 6 });
    let steps = 0;
    while (!s.finished) {
      assert.ok(++steps < 30000, `${mapId}/${goal} never ended`);
      const p = s.order[s.cur];
      const a = B.decide(R.view(s, p), lv[Number(p.slice(1)) % 3], p);
      assert.ok(a, `bot had no move in ${s.phase}`);
      const { _fast, ...x } = a;
      const res = R.handle(s, p, x);
      assert.ok(res.ok, `${mapId}/${goal}: ${res.error} ${JSON.stringify(x)} in ${s.phase}`);
    }
    assert.ok(s.winners.length >= 1);
    JSON.parse(JSON.stringify(s));
    games++;
  }
}
console.log(`✓ Bots finished ${games} games across 3 maps × 4 ways to win × 2 setups, every move legal`);
console.log('\nRisk tests passed.');
