// The Jacktionary word list: ENABLE (public domain, ~168,000 words), plus QI, ZA, OK and EW.
// ENABLE still contains slurs, which the family editions of word-game dictionaries removed.
// Those are taken out here. blocked.sha256 lists them only as SHA-256 fingerprints, so the
// words themselves don't appear anywhere in this project.
// Loaded once, the first time a word is checked.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

let words = null;
function load() {
  if (!words) {
    const text = zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'enable.txt.gz'))).toString('utf8');
    const blocked = new Set(fs.readFileSync(path.join(__dirname, 'blocked.sha256'), 'utf8').split('\n').filter(Boolean));
    const sha = (w) => crypto.createHash('sha256').update(w).digest('hex');
    words = new Set(text.split('\n').filter((w) => w && !blocked.has(sha(w))));
  }
  return words;
}

const isWord = (w) => load().has(String(w).toLowerCase());
module.exports = { isWord, load };
