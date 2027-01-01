// Flip 7 rules, checked directly, then bot games. Run: node test/flip7.js
const assert = require('assert');
const F = require('../games/flip7');
const B = require('../games/bots/flip7');
const mk = (n, opts) => { const ids = Array.from({ length: n }, (_, i) => `p${i}`); const g = F.create(ids, opts); g.names = Object.fromEntries(ids.map((p) => [p, p.toUpperCase()])); return g; };
// Stack the deck: the next cards drawn are `cards` in order
const N = (v) => ({ id: `t${Math.random()}`, kind: 'num', value: v });
const A = (v) => ({ id: `t${Math.random()}`, kind: 'action', value: v });
const M = (k, v) => ({ id: `t${Math.random()}`, kind: k, value: v });
function fresh(n, cards, opts) {
  const g = mk(n, opts);
  // restart round 1 with a known deck
  g.round = 0; g.dealer = n - 1; g.log = [];
  g.deck = [...cards].reverse().concat([]); // pop() takes from the end
  g.deck = [...Array.from({ length: 40 }, () => N(0)), ...[...cards].reverse()];
  g.discard = [];
  const startRound = F._startRound;
  return g;
}

// Deck
const d = F.newDeck();
assert.strictEqual(d.length, 94);
assert.strictEqual(d.filter((c) => c.kind === 'num' && c.value === 12).length, 12);
assert.strictEqual(d.filter((c) => c.kind === 'num' && c.value === 0).length, 1);
assert.strictEqual(d.filter((c) => c.kind === 'action').length, 9);
assert.strictEqual(d.filter((c) => c.kind === 'plus' || c.kind === 'times').length, 6);
console.log('✓ The deck: 94 cards (0, 1, two 2s … twelve 12s, 9 actions, 6 bonus cards)');

// Scoring
assert.strictEqual(F.roundScore({ status: 'in', nums: [N(3), N(5)], mods: [M('times', 2), M('plus', 4)], flip7: false }), 20);
assert.strictEqual(F.roundScore({ status: 'bust', nums: [N(3), N(3)], mods: [], flip7: false }), 0);
assert.strictEqual(F.roundScore({ status: 'stayed', nums: [0, 1, 2, 3, 4, 5, 6].map(N), mods: [], flip7: true }), 36);
console.log('✓ Scoring: numbers ×2, then +bonuses, +15 for Flip 7; bust = 0');

// A played-out round with a stacked deck. 2 players, p0 is dealt first (dealer is p1).
function stacked(cards) {
  const g = mk(2);
  // Throw away round 1 and set up a known round
  g.seats = {}; g.queue = []; g.pending = null; g.round = 0; g.dealer = 0; g.log = [];
  g.deck = [...Array.from({ length: 30 }, () => N(12)), ...[...cards].reverse()];
  g.discard = [];
  F._startRound(g);
  return g;
}
let g = stacked([N(5), N(7), N(5)]); // deal: p1 gets 5, p0 gets 7 (dealer p1 deals to p0 first? dealer=1 after +1)
const first = g.order[(g.dealer + 1) % 2], second = g.order[g.dealer];
assert.strictEqual(g.phase, 'play');
assert.strictEqual(g.turn, first);
assert.deepStrictEqual(g.seats[first].nums.map((c) => c.value), [5]);
assert.ok(F.handle(g, first, { type: 'hit' }).ok); // draws 5 again → bust
assert.strictEqual(g.seats[first].status, 'bust');
assert.strictEqual(g.turn, second);
assert.ok(F.handle(g, second, { type: 'stay' }).ok);
assert.strictEqual(g.phase, 'roundEnd');
assert.strictEqual(g.totals[second], 7);
assert.strictEqual(g.totals[first], 0);
console.log('✓ A round: a repeat number busts you; staying banks your points');

// Freeze and Second Chance
g = stacked([N(3), A('freeze'), A('second'), N(3), N(9)]);
const f1 = g.order[(g.dealer + 1) % 2], f2 = g.order[g.dealer];
// deal: f1 gets 3, f2 draws Freeze → must choose
assert.ok(g.pending && g.pending.by === f2 && g.pending.kind === 'freeze');
assert.ok(F.handle(g, f1, { type: 'target', to: f1 }).error, 'only the drawer chooses');
assert.ok(F.handle(g, f2, { type: 'target', to: f2 }).ok, 'freeze yourself');
assert.strictEqual(g.seats[f2].status, 'frozen');
assert.strictEqual(g.turn, f1);
assert.ok(F.handle(g, f1, { type: 'hit' }).ok); // Second Chance, kept
assert.ok(g.seats[f1].second);
assert.strictEqual(g.turn, f1, 'only one player still in, so it’s still their turn');
assert.ok(F.handle(g, f1, { type: 'hit' }).ok); // 3 again → saved
assert.strictEqual(g.seats[f1].status, 'in');
assert.ok(!g.seats[f1].second);
assert.deepStrictEqual(g.seats[f1].nums.map((c) => c.value), [3]);
assert.ok(F.handle(g, f1, { type: 'hit' }).ok); // 9
assert.deepStrictEqual(g.seats[f1].nums.map((c) => c.value), [3, 9]);
console.log('✓ Freeze (even yourself) and Second Chance (saves one bust)');

// Flip Three, with a Freeze turned up inside it dealt with afterwards
g = stacked([N(1), N(2), A('flip3'), N(4), A('freeze'), N(6)]);
const t1 = g.order[(g.dealer + 1) % 2], t2 = g.order[g.dealer];
// deal: t1 1, t2 2. t1 hits: Flip Three → t1 chooses t2
assert.ok(F.handle(g, t1, { type: 'hit' }).ok);
assert.ok(g.pending && g.pending.kind === 'flip3');
assert.ok(F.handle(g, t1, { type: 'target', to: t2 }).ok);
// t2 takes 4, Freeze (held), 6 → then chooses who gets the Freeze
assert.deepStrictEqual(g.seats[t2].nums.map((c) => c.value), [2, 4, 6]);
assert.ok(g.pending && g.pending.by === t2 && g.pending.kind === 'freeze');
assert.ok(F.handle(g, t2, { type: 'target', to: t1 }).ok);
assert.strictEqual(g.seats[t1].status, 'frozen');
assert.strictEqual(g.turn, t2);
console.log('✓ Flip Three: three cards, then any Freeze drawn during it');

// Flip 7 ends the round with +15
g = stacked([N(0), N(12), N(1), N(2), N(3), N(4), N(5), N(6)]);
const s1 = g.order[(g.dealer + 1) % 2];
for (let k = 0; k < 6; k++) assert.ok(F.handle(g, s1, { type: 'hit' }).ok, `hit ${k}`) || (g.turn !== s1 && F.handle(g, g.turn, { type: 'stay' }));
assert.strictEqual(g.phase, 'roundEnd');
assert.strictEqual(g.history[g.history.length - 1].flip7, s1);
assert.strictEqual(g.totals[s1], 0 + 1 + 2 + 3 + 4 + 5 + 6 + 15);
console.log('✓ Flip 7: seven different numbers end the round with a +15 bonus');

// Bot games
function play(n, level) {
  const game = mk(n, { target: 200 });
  for (let step = 0; step < 20000; step++) {
    if (game.finished) return game;
    let moved = false;
    for (const p of game.order) {
      const a = B.decide(F.view(game, p), level, p);
      if (!a) continue;
      const { _wait, _fast, _priority, ...act } = a;
      const r = F.handle(game, p, act);
      if (r.error) throw new Error(`${p} ${JSON.stringify(act)}: ${r.error}`);
      moved = true;
      break;
    }
    if (!moved) throw new Error(`stuck in ${game.phase} (turn ${game.turn}, pending ${JSON.stringify(game.pending)})`);
    // cards never go missing
    const cards = game.deck.length + game.discard.length + Object.values(game.seats).reduce((a, s) => a + s.nums.length + s.mods.length + (s.second ? 1 : 0), 0) + (game.pending ? 1 : 0) + Object.values(game.seqs).reduce((a, q) => a + q.held.length, 0) + game.queue.filter((t) => t.card).length;
    assert.strictEqual(cards, 94, 'all 94 cards accounted for');
  }
  throw new Error('game took too long');
}
const wins = { easy: 0, normal: 0, hard: 0 };
let rounds = 0;
for (let i = 0; i < 60; i++) {
  const gg = play(2 + (i % 14), ['easy', 'normal', 'hard'][i % 3]);
  rounds += gg.round;
  assert.ok(gg.winners.length);
}
console.log(`✓ Bots: 60 full games with 2–15 players, all 94 cards always accounted for (about ${Math.round(rounds / 60)} rounds a game)`);
console.log('Flip 7 tests passed.');
