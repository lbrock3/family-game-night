// Shared randomness for every game: the operating system's cryptographic random
// generator (the same source used for passwords and encryption keys).
const crypto = require('crypto');

// Whole number from 0 to n-1, every value equally likely.
function randInt(n) {
  return crypto.randomInt(n);
}

// One roll of a six-sided die.
function rollDie() {
  return 1 + crypto.randomInt(6);
}

// Fisher–Yates shuffle, in place.
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

module.exports = { randInt, rollDie, shuffle };
