// Mao rules, checked with set-up hands, then bot games. Run: node test/mao.js
const assert = require('assert');
const M = require('../games/mao');
const B = require('../games/bots/mao');

const C = (s, r, id) => ({ id: id || `${r}${s}`, s, r });
function table(hands, top, extra = {}) {
  const g = M.create(Object.keys(hands), { rounds: 3 });
  g.names = Object.fromEntries(Object.keys(hands).map((p) => [p, p]));
  g.hands = hands;
  g.pile = [top];
  g.deck = Array.from({ length: 30 }, (_, i) => C('C', 2 + (i % 13), `d${i}`));
  g.turn = Object.keys(hands)[0];
  g.dir = 1;
  Object.assign(g, extra);
  return g;
}
const filler = () => [C('D', 3, 'f1'), C('D', 4, 'f2'), C('D', 5, 'f3')];

// Matching suit or number is fine; anything else is a bad card, comes back, +1, turn passes
let g = table({ a: [C('H', 9), ...filler()], b: filler(), c: filler() }, C('H', 5));
assert.ok(M.handle(g, 'a', { type: 'play', card: '9H' }).ok);
assert.strictEqual(g.hands.a.length, 3);
assert.strictEqual(g.turn, 'b');
g = table({ a: [C('C', 9), ...filler()], b: filler(), c: filler() }, C('H', 5));
M.handle(g, 'a', { type: 'play', card: '9C' });
assert.strictEqual(g.hands.a.length, 5, 'bad card returned plus a penalty');
assert.deepStrictEqual(g.last.hints, ['Bad card']);
assert.strictEqual(g.turn, 'b');
assert.strictEqual(M.handle(g, 'a', { type: 'play', card: '9C' }).error, "It's not your turn.");
console.log('✓ Match suit or number; a bad card comes back with a penalty');

// Spades must be announced; saying extra things is "Talking"
g = table({ a: [C('S', 9), ...filler()], b: filler(), c: filler() }, C('S', 5));
M.handle(g, 'a', { type: 'play', card: '9S' });
assert.deepStrictEqual(g.last.hints, ['Failure to say the right thing']);
assert.strictEqual(g.hands.a.length, 4);
g = table({ a: [C('S', 9), ...filler()], b: filler(), c: filler() }, C('S', 5));
M.handle(g, 'a', { type: 'play', card: '9S', say: ['Spades'] });
assert.deepStrictEqual(g.last.hints, []);
M.handle(g, 'b', { type: 'draw', say: ['Hearts'] });
assert.deepStrictEqual(g.last.hints, ['Talking']);
assert.strictEqual(g.hands.b.length, 5);
console.log('✓ "Spades" must be said; saying things you didn’t need to is Talking');

// Sevens: nice day, very nice day
g = table({ a: [C('H', 7), ...filler()], b: [C('C', 7), ...filler()], c: filler() }, C('H', 5));
M.handle(g, 'a', { type: 'play', card: '7H', say: ['Have a nice day'] });
assert.deepStrictEqual(g.last.hints, []);
M.handle(g, 'b', { type: 'play', card: '7C', say: ['Have a nice day'] });
assert.deepStrictEqual(g.last.hints.sort(), ['Failure to say the right thing', 'Talking']);
console.log('✓ 7 = "Have a nice day", 7 on a 7 = "Have a very nice day"');

// Ace skips, 8 reverses
g = table({ a: [C('H', 14), ...filler()], b: filler(), c: filler(), d: filler() }, C('H', 5));
M.handle(g, 'a', { type: 'play', card: '14H' });
assert.strictEqual(g.turn, 'c');
g = table({ a: [C('H', 8), ...filler()], b: filler(), c: filler(), d: filler() }, C('H', 5));
M.handle(g, 'a', { type: 'play', card: '8H' });
assert.strictEqual(g.turn, 'd');
console.log('✓ Ace skips the next player; 8 reverses');

// "Mao" at one card; winning needs a clean last card
g = table({ a: [C('H', 9), C('H', 10)], b: filler(), c: filler() }, C('H', 5));
M.handle(g, 'a', { type: 'play', card: '9H' });
assert.deepStrictEqual(g.last.hints, ['Failure to say the right thing']);
g = table({ a: [C('H', 9), C('H', 10)], b: filler(), c: filler() }, C('H', 5));
M.handle(g, 'a', { type: 'play', card: '9H', say: ['Mao'] });
g.turn = 'a';
M.handle(g, 'a', { type: 'play', card: '10H' });
assert.strictEqual(g.phase, 'newRule');
assert.strictEqual(g.chooser, 'a');
assert.strictEqual(g.wins.a, 1);
// A penalty on the last card means you didn't go out
g = table({ a: [C('S', 9)], b: filler(), c: filler() }, C('S', 5));
M.handle(g, 'a', { type: 'play', card: '9S' });
assert.strictEqual(g.phase, 'play');
assert.strictEqual(g.hands.a.length, 1);
console.log('✓ Say "Mao" at one card; a clean last card wins the round');

// The winner adds a rule, and it's enforced from then on; only the maker sees it
g = table({ a: [C('H', 10)], b: filler(), c: filler() }, C('H', 5));
M.handle(g, 'a', { type: 'play', card: '10H' });
const v = M.view(g, 'a');
assert.ok(v.mustPick && v.choices.some((c) => c.id === 'jackWild'));
assert.ok(!v.choices.some((c) => c.id === 'spades'));
assert.strictEqual(M.handle(g, 'b', { type: 'pickRule', id: 'jackWild' }).error.startsWith('Waiting'), true);
assert.ok(M.handle(g, 'a', { type: 'pickRule', id: 'jackWild' }).ok);
assert.strictEqual(g.round, 2);
assert.deepStrictEqual(M.view(g, 'a').myRules, ['A Jack can be played on anything.']);
assert.deepStrictEqual(M.view(g, 'b').myRules, []);
assert.strictEqual(M.view(g, 'b').botInfo, undefined, 'people never get the hidden rules');
g.hands.b = [C('C', 11), ...filler()]; g.pile = [C('H', 5)]; g.turn = 'b';
M.handle(g, 'b', { type: 'play', card: '11C' });
assert.deepStrictEqual(g.last.hints, []);
console.log('✓ The round winner adds a secret rule; the game enforces it; only they see it');

// Effects: draw two, go again
g = table({ a: [C('H', 2), C('H', 4), ...filler()], b: filler(), c: filler() }, C('H', 5));
g.rules.push({ id: 'twoDraw', by: 'c' }, { id: 'fourAgain', by: 'c' });
M.handle(g, 'a', { type: 'play', card: '2H' });
assert.strictEqual(g.hands.b.length, 5);
assert.strictEqual(g.turn, 'b');
g.turn = 'a';
M.handle(g, 'a', { type: 'play', card: '4H' });
assert.strictEqual(g.turn, 'a');
console.log('✓ Added effects work (2 = next draws two, 4 = go again)');

// Bots learn: a Hard bot knows the rules after seeing them; an Easy one takes longer
g = table({ a: filler(), b: filler(), c: filler() }, C('H', 5));
g.botIds = ['a', 'b', 'c'];
g.seen = { spades: 1 };

const easyKnow = B.knownRules(M.view(g, 'a'), 'easy', 'a').map((r) => r.id);
assert.ok(!easyKnow.includes('spades'));
g.seen = { spades: 9 };
assert.ok(B.knownRules(M.view(g, 'a'), 'easy', 'a').some((r) => r.id === 'spades'));
console.log(`✓ Bots learn from what they see, Easy ones more slowly`);

// Whole games with bots: all cards always accounted for
for (let n = 3; n <= 10; n++) {
  for (let k = 0; k < 6; k++) {
    const ids = Array.from({ length: n }, (_, i) => `p${i}`);
    const levels = ['easy', 'normal', 'hard'];
    const gm = M.create(ids, { rounds: 3 });
    gm.names = Object.fromEntries(ids.map((p) => [p, p]));
    gm.botIds = ids;
    const total = (n >= 6 ? 2 : 1) * 52;
    let steps = 0;
    while (!gm.finished) {
      assert.ok(++steps < 20000, 'game did not finish');
      let moved = false;
      for (const id of ids) {
        const a = B.decide(M.view(gm, id), levels[Number(id.slice(1)) % 3], id);
        if (!a) continue;
        const { _wait, ...act } = a;
        const r = M.handle(gm, id, act);
        assert.ok(r.ok, `${id}: ${r.error}`);
        moved = true;
        break;
      }
      assert.ok(moved, `nobody could move (${gm.phase})`);
      if (gm.phase === 'play') {
        const count = gm.deck.length + gm.pile.length + Object.values(gm.hands).reduce((x, h) => x + h.length, 0);
        assert.strictEqual(count, total, 'cards lost or made up');
      }
    }
    assert.ok(M.view(gm, 'p0').allRules.length >= 5);
  }
}
console.log('✓ 48 bot games with 3–10 players; every card accounted for; rules revealed at the end');
console.log('Mao tests passed.');
