// Spades scoring checks, including the "10 for 200" house rule. Run: node test/spades.js
const assert = require('assert');
const S = require('../games/spades');

function hand(opts, bidA, takenA) {
  const g = S.create(['a', 'b', 'c', 'd'], opts);
  const [us, them] = g.teams;
  g.bids = { [us[0]]: bidA[0], [us[1]]: bidA[1], [them[0]]: 1, [them[1]]: 1 };
  g.blind = {};
  g.tricks = { [us[0]]: takenA, [us[1]]: 0, [them[0]]: 13 - takenA, [them[1]]: 0 };
  return S.scoreHand(g).teams[0];
}
// Normal scoring
let r = hand({}, [6, 4], 10);
assert.strictEqual(r.contractPts, 100); assert.ok(!r.ten200);
r = hand({}, [6, 4], 9);
assert.strictEqual(r.contractPts, -100);
// 10 for 200 on
r = hand({ ten200: 'on' }, [6, 4], 11);
assert.strictEqual(r.contractPts, 200); assert.strictEqual(r.bagPts, 1); assert.strictEqual(r.points, 201); assert.ok(r.ten200);
r = hand({ ten200: 'on' }, [7, 5], 12);
assert.strictEqual(r.contractPts, 200, 'bids above 10 also score 200');
r = hand({ ten200: 'on' }, [6, 4], 9);
assert.strictEqual(r.contractPts, -200);
r = hand({ ten200: 'on' }, [5, 4], 9);
assert.strictEqual(r.contractPts, 90, 'a team bid of 9 scores normally');
assert.strictEqual(S.create(['a', 'b', 'c', 'd'], { ten200: 'maybe' }).opts.ten200, 'off');
console.log('✓ Spades scoring: normal, and 10 for 200 (+200 made, −200 missed, bags still count)');
