// Jacktionary bots. A real word-finder searches the board for every play its tiles can make
// (across and down, through and alongside the words already there), then each level chooses:
//   easy    a short, modest word (3 tiles or fewer, no blanks), picked loosely
//   normal  its highest-scoring play, saving blank tiles for big scores
//   hard    the best score plus the value of the tiles it keeps (holds on to blanks and S,
//           avoids leftovers like duplicate letters or Q without U), and swaps bad racks
// In challenge games: easy never challenges, normal sometimes catches a made-up word,
// hard usually does. Bots never challenge real words, and never play made-up ones.
const jk = require('../jacktionary');
const { load } = require('../words');

let SORTED = null;
function sorted() {
  if (!SORTED) SORTED = [...load()].sort();
  return SORTED;
}
// Is `p` the start of some word? (binary search in the sorted list — light on memory)
function isPrefix(p) {
  const w = sorted();
  let lo = 0; let hi = w.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (w[mid] < p) lo = mid + 1; else hi = mid; }
  return lo < w.length && w[lo].startsWith(p);
}
const isWord = (w) => load().has(w);

const SIZE = 15;
const LETTERS = 'abcdefghijklmnopqrstuvwxyz'.split('');

// Find every legal play. Returns [{ tiles: [{id,r,c,as}], score, words, usesBlank }].
function findPlays(view, me) {
  const board = view.board;
  const rack = view.myRack;
  const empty = board.every((row) => row.every((x) => !x));
  const plays = new Map();
  for (const across of [true, false]) {
    const at = (a, b) => (across ? (board[a] && board[a][b]) : (board[b] && board[b][a]));
    for (let line = 0; line < SIZE; line++) {
      // Letters allowed in each empty square of this line, given the words crossing it.
      const cross = [];
      const anchor = [];
      for (let k = 0; k < SIZE; k++) {
        if (at(line, k)) { cross.push(null); anchor.push(false); continue; }
        let up = ''; for (let x = line - 1; x >= 0 && at(x, k); x--) up = at(x, k).l.toLowerCase() + up;
        let down = ''; for (let x = line + 1; x < SIZE && at(x, k); x++) down += at(x, k).l.toLowerCase();
        const near = up || down || (k > 0 && at(line, k - 1)) || (k < SIZE - 1 && at(line, k + 1));
        anchor.push(empty ? (line === 7 && k === 7) : !!near);
        cross.push(up || down ? new Set(LETTERS.filter((L) => isWord(up + L + down))) : null);
      }
      for (let start = 0; start < SIZE; start++) {
        if (start > 0 && at(line, start - 1)) continue; // a word can't start right after a letter
        const used = new Array(rack.length).fill(false);
        const placed = [];
        const walk = (k, word, touched) => {
          if (word.length >= 2 && placed.length && touched && (k === SIZE || !at(line, k)) && isWord(word)) {
            const tiles = placed.map((p) => (across ? { id: p.id, r: line, c: p.k, as: p.as } : { id: p.id, r: p.k, c: line, as: p.as }));
            const key = tiles.map((t) => `${t.id}${t.r},${t.c}${t.as || ''}`).sort().join('|');
            if (!plays.has(key)) plays.set(key, tiles);
          }
          if (k >= SIZE) return;
          const cell = at(line, k);
          if (cell) {
            const w = word + cell.l.toLowerCase();
            if (isPrefix(w)) walk(k + 1, w, touched);
            return;
          }
          const tried = new Set();
          for (let i = 0; i < rack.length; i++) {
            if (used[i]) continue;
            const t = rack[i];
            const options = t.l === '?' ? LETTERS : [t.l.toLowerCase()];
            for (const L of options) {
              const sig = `${t.l}${L}`;
              if (tried.has(sig)) continue; // same letter from a duplicate tile: same result
              tried.add(sig);
              if (cross[k] && !cross[k].has(L)) continue;
              const w = word + L;
              if (!isPrefix(w)) continue;
              used[i] = true;
              placed.push({ id: t.id, k, as: t.l === '?' ? L.toUpperCase() : undefined });
              walk(k + 1, w, touched || anchor[k]);
              placed.pop();
              used[i] = false;
            }
          }
        };
        walk(start, '', false);
      }
    }
  }
  const state = { board, racks: { [me]: rack } };
  const out = [];
  for (const tiles of plays.values()) {
    const ev = jk.evaluate(state, me, tiles);
    if (ev.error || !ev.words.every((w) => isWord(w.word.toLowerCase()))) continue;
    out.push({ tiles, score: ev.score, words: ev.words, usesBlank: tiles.some((t) => t.as) });
  }
  return out;
}

// How good are the tiles left on my rack after a play?
function leaveValue(rack, usedIds) {
  const left = rack.filter((t) => !usedIds.has(t.id)).map((t) => t.l);
  let v = 0;
  const count = {};
  for (const l of left) {
    count[l] = (count[l] || 0) + 1;
    if (l === '?') v += 9;
    else if (l === 'S') v += 4;
    else if ('ERATINL'.includes(l)) v += 1;
    else if ('QZXJ'.includes(l)) v -= 2;
    else if ('VWKUY'.includes(l)) v -= 1;
  }
  for (const n of Object.values(count)) if (n > 1) v -= 2.5 * (n - 1);
  if (left.includes('Q') && !left.includes('U')) v -= 6;
  const vowels = left.filter((l) => 'AEIOU'.includes(l)).length;
  v -= Math.abs(vowels - (left.length - vowels)) * 0.8;
  return v;
}

let cache = { key: null, action: null };

function chooseMove(view, level, me) {
  const key = `${me}:${view.moves}:${view.myRack.map((t) => t.id).join(',')}:${level}`;
  if (cache.key === key) return cache.action;
  const plays = findPlays(view, me);
  let action;
  if (level === 'easy') {
    const small = plays.filter((p) => p.tiles.length <= 3 && !p.usesBlank).sort((a, b) => a.score - b.score);
    const pickFrom = small.slice(0, Math.max(1, Math.ceil(small.length / 2)));
    const p = pickFrom.length ? pickFrom[Math.floor(Math.random() * pickFrom.length)] : null;
    action = p ? { type: 'play', tiles: p.tiles } : null;
  } else if (level === 'normal') {
    // A casual player: plays of up to 4 tiles, blanks only for a big score.
    const ok = plays.filter((p) => p.tiles.length <= 4 && (!p.usesBlank || p.score >= 25));
    const best = ok.reduce((a, b) => (!a || b.score > a.score ? b : a), null);
    action = best ? { type: 'play', tiles: best.tiles } : null;
  } else {
    let best = null;
    for (const p of plays) {
      const v = p.score + leaveValue(view.myRack, new Set(p.tiles.map((t) => t.id))) - (p.usesBlank ? 6 : 0);
      if (!best || v > best.v) best = { p, v };
    }
    // A weak best play with a bad rack: swap tiles instead (while the bag allows it).
    if (view.canExchange && (!best || (best.p.score < 8 && leaveValue(view.myRack, new Set()) < -4))) {
      const bad = view.myRack.filter((t) => !'?SERATIN'.includes(t.l) || view.myRack.filter((x) => x.l === t.l).length > 1);
      if (bad.length) action = { type: 'exchange', ids: bad.slice(0, 5).map((t) => t.id) };
    }
    if (!action && best) action = { type: 'play', tiles: best.p.tiles };
  }
  if (!action) {
    if (view.canExchange) {
      const n = level === 'easy' ? 3 : 5;
      action = { type: 'exchange', ids: [...view.myRack].sort((a, b) => (view.values[b.l] || 0) - (view.values[a.l] || 0)).slice(0, n).map((t) => t.id) };
    } else action = { type: 'pass' };
  }
  cache = { key, action };
  return action;
}

function decide(view, level, me) {
  if (view.finished) return null;
  const p = view.pending;
  // Challenges (only in challenge games).
  if (p && view.canChallenge) {
    const bogus = p.words.some((w) => !isWord(w.word.toLowerCase()));
    const seen = `${p.by}:${view.moves}`;
    decide.considered = decide.considered || new Map();
    const k = `${me}:${seen}`;
    if (!decide.considered.has(k)) {
      const chance = { easy: 0, normal: 0.5, hard: 0.9 }[level];
      decide.considered.set(k, bogus && Math.random() < chance);
      if (decide.considered.size > 500) decide.considered.clear();
    }
    if (decide.considered.get(k)) return { type: 'challenge', _priority: true };
    if (view.phase === 'lastPlay' && !view.accepts[me]) return { type: 'accept' };
  }
  if (view.phase === 'playing' && view.myTurn && view.myRack) return chooseMove(view, level, me);
  return null;
}

// Build the sorted word list ahead of time so the first bot move isn't slow.
const warm = () => { sorted(); };

module.exports = { decide, findPlays, warm };
