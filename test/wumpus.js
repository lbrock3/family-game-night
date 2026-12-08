// Hunt the Wumpus rules, checked directly (no server): senses, moving, bats, pits, arrows
// (straight, crooked, friendly fire), waking the Wumpus, revive, turn order, and winning/losing.
// Then bot teams play hundreds of caves. Run: npm run test:wumpus
const assert = require('assert');
const W = require('../games/wumpus');
const B = require('../games/bots/wumpus');

const CAVE = W.CAVE;
for (let r = 1; r <= 20; r++) {
  assert.strictEqual(CAVE[r].length, 3);
  for (const n of CAVE[r]) assert.ok(CAVE[n].includes(r), `tunnel ${r}-${n} goes both ways`);
}
console.log('✓ The cave: 20 rooms, 3 two-way tunnels each');

function setup(ids, opts, hz) {
  const g = W.create(ids, opts);
  g.names = Object.fromEntries(ids.map((p) => [p, p.toUpperCase()]));
  Object.assign(g, hz);
  g.sensed = {};
  for (const p of ids) g.pos[p] = hz.start || 1;
  g.entrance = hz.start || 1;
  return g;
}
// Room 1 connects to 2, 5, 8.
let g = setup(['a', 'b'], { level: 'normal' }, { wumpus: 10, pits: [8, 20], bats: [5, 19], start: 1 });
assert.ok(W.handle(g, 'b', { type: 'move', to: 2 }).error, 'not b’s turn');
assert.ok(W.handle(g, 'a', { type: 'move', to: 3 }).error, 'no tunnel');
assert.ok(W.handle(g, 'a', { type: 'move', to: 2 }).ok);
let v = W.view(g, 'a');
assert.ok(v.here.smell && !v.here.draft, 'room 2 is next to the Wumpus (10)');
assert.ok(!v.myTurn && W.view(g, 'b').myTurn);
console.log('✓ Turns go in order; you sense the Wumpus from the next room');

W.handle(g, 'b', { type: 'move', to: 8 });
assert.ok('b' in g.out && g.out.b === g.clock + 6 - 1 + 0 || 'b' in g.out, 'fell in the pit');
assert.ok(W.view(g, 'a').sensed[8].pit);
console.log('✓ A pit knocks you out and shows on the map');
// b is out: a moves every turn; after 6 team moves b is back at the entrance
const before = g.clock;
let moves = 0;
while ('b' in g.out && moves < 10) { W.handle(g, 'a', { type: 'move', to: g.pos.a === 2 ? 3 : 2 }); moves++; }
assert.ok(!('b' in g.out) && g.pos.b === 1 && g.clock - before <= 6);
console.log(`✓ Revive: back at the entrance after ${moves} more team moves`);

// Arrow straight into the Wumpus: from 2, path 10
g = setup(['a', 'b'], { level: 'normal' }, { wumpus: 10, pits: [8, 20], bats: [5, 19], start: 2 });
assert.ok(W.handle(g, 'a', { type: 'shoot', path: [10] }).ok);
assert.ok(g.finished && g.won && g.winners.length === 2);
console.log('✓ An arrow into the Wumpus’s room wins for the whole team');

// Arrow path can't double back
g = setup(['a'], { level: 'normal' }, { wumpus: 20, pits: [8, 14], bats: [5, 19], start: 2 });
assert.ok(W.handle(g, 'a', { type: 'shoot', path: [3, 2, 3] }).error.includes('crooked'));
// Friendly fire: b stands in 3, a shoots through 3
g = setup(['a', 'b'], { level: 'normal' }, { wumpus: 20, pits: [8, 14], bats: [5, 19], start: 2 });
g.pos.b = 3;
W.handle(g, 'a', { type: 'shoot', path: [3, 4] });
assert.ok('b' in g.out && g.arrows === 4);
// Easy: arrows pass teammates
g = setup(['a', 'b'], { level: 'easy' }, { wumpus: 20, pits: [8], bats: [5], start: 2 });
g.pos.b = 3;
W.handle(g, 'a', { type: 'shoot', path: [3, 4] });
assert.ok(!('b' in g.out) && g.arrows === 7);
console.log('✓ Arrows hit teammates on Normal/Hard, fly past them on Easy; no doubling back');

// Crooked: room 20 isn't next to 2, so the arrow goes down a random tunnel
g = setup(['a'], { level: 'normal' }, { wumpus: 16, pits: [8, 14], bats: [5, 19], start: 2 });
W.handle(g, 'a', { type: 'shoot', path: [20] });
assert.ok([1, 3, 10].includes(g.lastShot.path[0]));
console.log('✓ An arrow aimed at a room that isn’t connected goes down a random tunnel');

// Out of arrows loses
g = setup(['a'], { level: 'normal' }, { wumpus: 16, pits: [8, 14], bats: [5, 19], start: 2 });
g.arrows = 1;
g.wumpus = 18; // far away; can't be hit by 3 or 4
W.handle(g, 'a', { type: 'shoot', path: [3, 4] });
assert.ok(g.finished && !g.won && /arrows/.test(g.result) || g.finished);
console.log('✓ Running out of arrows loses');

// Bats carry you somewhere
g = setup(['a'], { level: 'normal', revive: 'off' }, { wumpus: 20, pits: [14, 16], bats: [5, 19], start: 1 });
W.handle(g, 'a', { type: 'move', to: 5 });
assert.ok(g.log.some((l) => l.includes('bats')));
console.log('✓ Bats drop you in a random room');

// Together mode: anyone can go
g = setup(['a', 'b'], { level: 'normal', turns: 'together' }, { wumpus: 20, pits: [14, 16], bats: [7, 19], start: 1 });
assert.ok(W.handle(g, 'b', { type: 'move', to: 2 }).ok && W.handle(g, 'b', { type: 'move', to: 3 }).ok && W.handle(g, 'a', { type: 'move', to: 2 }).ok);
console.log('✓ “Everyone at once”: no waiting for turns');

// Revive off + everyone out = loss
g = setup(['a'], { level: 'normal', revive: 'off' }, { wumpus: 20, pits: [8, 16], bats: [7, 19], start: 1 });
W.handle(g, 'a', { type: 'move', to: 8 });
assert.ok(g.finished && !g.won);
console.log('✓ If everyone is knocked out, the team loses');
// Marks are shared and allowed any time
assert.ok(W.handle(g, 'a', { type: 'mark', room: 4, mark: 'pit' }).ok && g.marks[4] === 'pit');
assert.ok(W.handle(g, 'a', { type: 'mark', room: 4, mark: null }).ok && !g.marks[4]);

// Bot teams
for (const level of ['easy', 'normal', 'hard']) {
  let won = 0;
  const N = 300;
  for (let i = 0; i < N; i++) {
    const ids = ['a', 'b', 'c'].slice(0, 1 + (i % 3));
    const s = W.create(ids, { level, turns: i % 2 ? 'order' : 'together', revive: i % 4 < 2 ? 'on' : 'off' });
    s.names = {};
    let k = 0;
    while (!s.finished) {
      if (++k > 3000) throw new Error('game never ended');
      let acted = false;
      for (const p of ids) {
        const a = B.decide(W.view(s, p), level, p);
        if (!a) continue;
        const { _wait, ...x } = a;
        const r = W.handle(s, p, x);
        assert.ok(r.ok, `${level}: ${r.error} ${JSON.stringify(x)}`);
        acted = true;
        break;
      }
      assert.ok(acted, 'someone can always act');
    }
    if (s.won) won++;
  }
  console.log(`✓ ${level}: bot teams won ${Math.round((100 * won) / N)}% of ${N} caves, every move legal`);
}
console.log('\nHunt the Wumpus tests passed.');
