// Boggle bots. Each bot "spots" part of the words on the board and types them in over the
// round, spread out so they don't all arrive at once.
//   easy    spots about 1 in 8 words, mostly short ones
//   normal  spots about 1 in 4 words
//   hard    spots about half the words, and is better at the long ones
const { solve } = require('../boggle');
const { randInt } = require('../rng');

const cache = { key: '', words: [] };
function wordsOn(view) {
  const key = view.board.join(',') + view.minLen;
  if (cache.key !== key) { cache.key = key; cache.words = solve(view.board, view.size, view.minLen); }
  return cache.words;
}
// A steady 0–99 number for this bot and word, so a bot keeps "seeing" the same words
function hash(s) { let x = 2166136261; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); } return (x >>> 0) % 100; }
const CHANCE = {
  easy: (len) => (len <= 4 ? 17 : len === 5 ? 8 : 3),
  normal: (len) => (len <= 4 ? 27 : len <= 6 ? 22 : 15),
  hard: (len) => (len <= 4 ? 45 : len <= 6 ? 55 : 60),
};

function decide(view, level, me) {
  if (view.finished || view.phase !== 'play' || view.iAmDone) return null;
  const mine = new Set(view.myWords.map((w) => w.word));
  const chance = CHANCE[level] || CHANCE.normal;
  const todo = wordsOn(view).filter((w) => !mine.has(w) && hash(`${me}|${view.round}|${w}`) < chance(w.length));
  if (!todo.length) return { type: 'done' };
  // Spread the words over the time left (leaving a little at the end), shared with the other players
  const left = Math.max(1000, (view.timeLeftMs || 60000) - 8000);
  const wait = Math.max(600, Math.min(9000, left / todo.length / Math.max(1, view.order.length - 1)));
  // Easy and Normal tend to find short words first; Hard goes for the long ones too
  const pool = level === 'hard' ? todo : todo.slice().reverse().slice(0, Math.max(3, Math.ceil(todo.length / 2)));
  return { type: 'word', word: pool[randInt(pool.length)], _wait: Math.round(wait * (0.6 + Math.random() * 0.8)) };
}

module.exports = { decide };
