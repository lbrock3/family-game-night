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
// ---------- Bust chance: what the screen shows is the real chance ----------
{
  const g = F.create(['a', 'b', 'c'], {}); g.names = {};
  for (let k = 0; k < 300 && !g.finished; k++) {
    if (g.phase === 'roundEnd') { F.handle(g, 'a', { type: 'next' }); continue; }
    if (g.pending) { F.handle(g, g.pending.by, { type: 'target', to: g.pending.options[0] }); continue; }
    const v = F.view(g, g.turn);
    const s = v.seats[g.turn];
    const pile = g.deck.length ? g.deck : g.discard;
    const real = s.second ? 0 : pile.filter((c) => c.kind === 'num' && s.nums.includes(c.value)).length / pile.length;
    const shown = s.second ? 0 : s.nums.reduce((x, val) => x + v.unseen[val], 0) / v.unseen.total;
    assert.ok(Math.abs(real - shown) < 1e-12, 'bust chance matches the cards left');
    F.handle(g, g.turn, { type: k % 5 ? 'hit' : 'stay' });
  }
  // Right after the deck runs out, the next card comes from the reshuffled discards
  const h2 = F.create(['a', 'b'], {}); h2.names = {};
  h2.discard.push(...h2.deck); h2.deck = [];
  const u = F.view(h2, 'a').unseen;
  assert.strictEqual(u.total, h2.discard.length);
}
console.log('✓ Bust chance is exact, including right after the deck runs out');

// ---------- With a Vengeance ----------
const V = require('../games/flip7v');
const vd = V.newDeck();
assert.strictEqual(vd.length, 108);
assert.strictEqual(vd.filter((c) => c.kind === 'num').length, 92);
assert.strictEqual(vd.filter((c) => c.kind === 'num' && c.value === 13).length, 13);
assert.strictEqual(vd.filter((c) => c.sp).length, 3);
assert.strictEqual(vd.filter((c) => c.kind === 'action').length, 10);
console.log('✓ Vengeance deck: 108 cards (92 numbers, 6 minus/÷2, 10 actions)');

const vn = (v, sp = null, id) => ({ id: id || `n${v}${sp || ''}${Math.random()}`, kind: 'num', value: v, sp });
const vm = (kind, v) => ({ id: `m${kind}${v}${Math.random()}`, kind, value: v });
const va = (a) => ({ id: `a${a}${Math.random()}`, kind: 'action', value: a });
assert.strictEqual(V.roundScore({ status: 'stayed', nums: [vn(9), vn(8)], mods: [vm('div', 2), vm('minus', 4)] }), 4);
assert.strictEqual(V.roundScore({ status: 'stayed', nums: [vn(3)], mods: [vm('minus', 10)] }), 0);
assert.strictEqual(V.roundScore({ status: 'stayed', nums: [vn(3)], mods: [vm('minus', 10)] }, true), -7);
assert.strictEqual(V.roundScore({ status: 'stayed', nums: [vn(0, 'zero'), vn(12)], mods: [] }), 0);
assert.strictEqual(V.wouldBust([vn(13, 'lucky')], vn(13)), false);
assert.strictEqual(V.wouldBust([vn(13), vn(13, 'lucky')], vn(13)), true);
assert.strictEqual(V.wouldBust([vn(13)], vn(13)), true);
assert.strictEqual(V.wouldBust([vn(7)], vn(7, 'unlucky')), false);
console.log('✓ Scoring (÷2 then minus, never below 0 unless Brutal), The Zero, Lucky 13, Unlucky 7');

// A stacked Vengeance round: cards come off the end of the deck
function vgame(ids, deckTop, opts = {}) {
  const g = V.create(ids, opts);
  g.names = Object.fromEntries(ids.map((p) => [p, p]));
  // restart the round with our own cards on top (first card drawn = first in the list)
  for (const s of Object.values(g.seats)) g.discard.push(...s.nums, ...s.mods);
  if (g.pending && g.pending.card) g.discard.push(g.pending.card);
  g.pending = null; g.queue = []; g.seqs = {};
  g.deck = [...vd.filter((c) => c.kind === 'num' && c.value === 1), ...deckTop.slice().reverse()];
  g.dealer = ids.length - 2; g.round = 0; // startRound moves the deal on one: the last player deals, a gets the first card
  V._startRound(g);
  return g;
}
// Deal a:5, b:6, c:8; a hits the Unlucky 7
let w = vgame(['a', 'b', 'c'], [vn(5), vn(6), vn(8), vn(7, 'unlucky')]);
w.seats.a.mods.push(vm('minus', 4));
V.handle(w, 'a', { type: 'hit' });
assert.deepStrictEqual(w.seats.a.nums.map((c) => c.value), [7]);
assert.strictEqual(w.seats.a.mods.length, 0);
console.log('✓ Unlucky 7 throws away your other cards');

// The Zero: can't stay
w = vgame(['a', 'b', 'c'], [vn(0, 'zero'), vn(6), vn(8)]);
assert.ok(V.handle(w, 'a', { type: 'stay' }).error.includes('Zero'));
console.log('✓ With The Zero you can’t stay');

// Steal: a takes b's 6; Discard; Swap that busts someone
w = vgame(['a', 'b', 'c'], [vn(5), vn(6), vn(8), va('steal')]);
V.handle(w, 'a', { type: 'hit' });
assert.strictEqual(w.pending.kind, 'steal');
assert.ok(!w.pending.cards.some((c) => c.pid === 'a'), 'can’t steal from yourself');
const six = w.seats.b.nums[0];
assert.ok(V.handle(w, 'a', { type: 'target', card: { pid: 'b', id: six.id } }).ok);
assert.deepStrictEqual(w.seats.a.nums.map((c) => c.value).sort(), [5, 6]);
assert.strictEqual(w.seats.b.nums.length, 0);
w = vgame(['a', 'b', 'c'], [vn(5), vn(6), vn(5), va('swap')]);
V.handle(w, 'a', { type: 'hit' });
assert.strictEqual(w.pending.kind, 'swap');
assert.ok(V.handle(w, 'a', { type: 'target', card: { pid: 'a', id: w.seats.a.nums[0].id }, card2: { pid: 'a', id: w.seats.a.nums[0].id } }).error);
// swap c's 5 for b's 6: now a... give b a 5 while a keeps its 5 — nobody busts; then check a repeat bust by swapping a's 5 to c? c has 5 already
const a5 = w.seats.a.nums[0]; const b6 = w.seats.b.nums[0];
assert.ok(V.handle(w, 'a', { type: 'target', card: { pid: 'a', id: a5.id }, card2: { pid: 'b', id: b6.id } }).ok);
assert.deepStrictEqual(w.seats.b.nums.map((c) => c.value), [5]);
w = vgame(['a', 'b', 'c'], [vn(5), vn(6), vn(8), vn(6), va('swap')]);
V.handle(w, 'a', { type: 'hit' }); // a draws 6 → a: 5, 6
V.handle(w, 'b', { type: 'hit' }); // b draws swap
assert.strictEqual(w.pending.by, 'b');
const a6 = w.seats.a.nums.find((c) => c.value === 6); const c8 = w.seats.c.nums[0];
V.handle(w, 'b', { type: 'target', card: { pid: 'a', id: a6.id }, card2: { pid: 'c', id: c8.id } });
assert.strictEqual(w.seats.a.status, 'in');
console.log('✓ Steal and Swap move cards (never your own card to yourself)');

// Just One More on a player who stayed; Flip Four holds actions until after
w = vgame(['a', 'b', 'c'], [vn(5), vn(6), vn(8), va('jom'), vn(9)]);
V.handle(w, 'a', { type: 'stay' });
V.handle(w, 'b', { type: 'hit' });
assert.strictEqual(w.pending.kind, 'jom');
assert.ok(w.pending.options.includes('a'), 'stayed players can be picked');
V.handle(w, 'b', { type: 'target', to: 'a' });
assert.deepStrictEqual(w.seats.a.nums.map((c) => c.value).sort(), [5, 9]);
assert.strictEqual(w.seats.a.status, 'stayed');
w = vgame(['a', 'b', 'c'], [vn(5), vn(6), vn(8), va('flip4'), vn(2), vm('minus', 6), vn(3), vn(4)]);
V.handle(w, 'a', { type: 'hit' });
V.handle(w, 'a', { type: 'target', to: 'b' });
assert.deepStrictEqual(w.seats.b.nums.map((c) => c.value).sort((x, y) => x - y), [2, 3, 4, 6]);
assert.strictEqual(w.pending.kind, 'mod', 'the −6 waits until the four cards are done');
assert.strictEqual(w.pending.by, 'b');
console.log('✓ Just One More works on players who stayed; Flip Four saves actions for afterwards');

// Brutal: Flip 7 can give someone −15
w = vgame(['a', 'b', 'c'], [vn(1), vn(6), vn(8), vn(2), vn(3), vn(4), vn(5), vn(9), vn(10)], { version: 'brutal' });
for (let k = 0; k < 6; k++) { if (w.turn !== 'a') { w.turn = 'a'; } V.handle(w, 'a', { type: 'hit' }); }
assert.strictEqual(w.pending && w.pending.kind, 'bonus');
V.handle(w, 'a', { type: 'target', to: 'b' });
assert.strictEqual(w.phase, 'roundEnd');
assert.strictEqual(w.history[0].scores.b, 6 - 15);
assert.strictEqual(w.history[0].scores.a, 1 + 2 + 3 + 4 + 5 + 9 + 10);
console.log('✓ Brutal Mode: a Flip 7 can give someone −15, and scores can go below 0');

// Bot games for both versions, all 108 cards always accounted for
for (const version of ['vengeance', 'brutal']) {
  for (let n = 2; n <= 15; n++) {
    for (let k = 0; k < 3; k++) {
      const ids = Array.from({ length: n }, (_, i) => `p${i}`);
      const g = F.create(ids, { version });
      g.names = {};
      let steps = 0;
      while (!g.finished) {
        assert.ok(++steps < 50000);
        let moved = false;
        for (const id of ids) {
          const a = B.decide(F.view(g, id), ['easy', 'normal', 'hard'][Number(id.slice(1)) % 3], id);
          if (!a) continue;
          const { _wait, ...act } = a;
          const r = F.handle(g, id, act);
          assert.ok(r.ok, `${version}: ${JSON.stringify(act)} ${r.error}`);
          moved = true;
          break;
        }
        assert.ok(moved);
        const cnt = g.deck.length + g.discard.length + Object.values(g.seats).reduce((x, s) => x + s.nums.length + s.mods.length, 0)
          + g.queue.filter((t) => t.card).length + (g.pending && g.pending.card ? 1 : 0) + Object.values(g.seqs).reduce((x, q) => x + q.held.length, 0);
        assert.strictEqual(cnt, 108);
      }
    }
  }
}
console.log('✓ 84 Vengeance bot games (2–15 players, normal and Brutal): every move legal, all 108 cards accounted for');
console.log('Flip 7 tests passed.');
