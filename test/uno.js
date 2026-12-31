// Uno speed-ups for big games: starting hand size and doubles. Run: node test/uno.js
const assert = require('assert');
const U = require('../games/uno');
const ids = (n) => Array.from({ length: n }, (_, i) => `p${i}`);
const mk = (n, opts) => { const g = U.create(ids(n), opts); g.names = Object.fromEntries(g.order.map((p) => [p, p])); return g; };

// Starting hand: automatic is 7 below 9 players, 5 from 9 up; the host can pick 7, 5 or 4
assert.strictEqual(mk(8).hands.p0.length, 7);
assert.strictEqual(mk(9).hands.p0.length, 5);
assert.strictEqual(mk(15).hands.p0.length, 5);
assert.strictEqual(mk(12, { hand: '7' }).hands.p0.length, 7);
assert.strictEqual(mk(4, { hand: '4' }).hands.p0.length, 4);
assert.strictEqual(mk(4, { hand: 'lots' }).hands.p0.length, 7);
console.log('✓ Starting hand: 7, or 5 with 9+ players; host can choose 7, 5 or 4');

// Doubles
assert.strictEqual(U.view(mk(8), 'p0').doubles, false);
assert.strictEqual(U.view(mk(9), 'p0').doubles, true);
assert.strictEqual(U.view(mk(4, { doubles: 'on' }), 'p0').doubles, true);
assert.strictEqual(U.view(mk(12, { doubles: 'off' }), 'p0').doubles, false);
function setup(opts) {
  const g = mk(4, opts);
  g.phase = 'playing';
  const cur = g.order[g.turn];
  g.discard.push({ id: 'top', color: 'R', value: '7' });
  g.color = 'R';
  g.hands[cur] = [{ id: 'a', color: 'R', value: '7' }, { id: 'b', color: 'B', value: '7' }, { id: 'c', color: 'G', value: '7' }, { id: 'd', color: 'Y', value: '3' }, { id: 'e', color: 'R', value: 'skip' }];
  return [g, cur];
}
let [g, cur] = setup({ doubles: 'on' });
assert.ok(U.handle(g, cur, { type: 'play', card: 'a', also: ['b', 'c'] }).ok);
assert.strictEqual(g.hands[cur].length, 2);
assert.strictEqual(g.color, 'G', 'the last card sets the color');
assert.ok(g.log[g.log.length - 1].includes('3 7s at once'));
assert.notStrictEqual(g.order[g.turn], cur, 'turn passes');
[g, cur] = setup({ doubles: 'on' });
assert.ok(U.handle(g, cur, { type: 'play', card: 'a', also: ['d'] }).error, 'different numbers can’t go together');
assert.ok(U.handle(g, cur, { type: 'play', card: 'b', also: ['a'] }).ok, 'the first card must match; the rest just share its number');
[g, cur] = setup({ doubles: 'off' });
assert.ok(U.handle(g, cur, { type: 'play', card: 'a', also: ['b'] }).error, 'doubles off');
assert.ok(U.handle(g, cur, { type: 'play', card: 'a' }).ok, 'single play still works');
console.log('✓ Doubles: same-number cards together, last one sets the color; off when the host says so');

// UNO before a doubles play that leaves one card
{
  const g = mk(4, { doubles: 'on' });
  g.phase = 'playing';
  const cur = g.order[g.turn];
  g.discard.push({ id: 'top', color: 'R', value: '7' }); g.color = 'R';
  g.hands[cur] = [{ id: 'a', color: 'R', value: '7' }, { id: 'b', color: 'B', value: '7' }, { id: 'd', color: 'Y', value: '3' }];
  assert.ok(U.view(g, cur).canUno, 'UNO button shows with 3 cards when two 7s will leave one');
  assert.ok(U.handle(g, cur, { type: 'uno' }).ok);
  assert.ok(U.handle(g, cur, { type: 'play', card: 'a', also: ['b'] }).ok);
  assert.strictEqual(g.hands[cur].length, 1);
  assert.notStrictEqual(g.vulnerable, cur, 'said UNO in time — can’t be caught');
  console.log('✓ Doubles: you can say UNO before a play that leaves one card');
}
console.log('Uno tests passed.');
