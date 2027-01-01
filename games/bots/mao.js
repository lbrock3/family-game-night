// Mao bots. Like people, they don't know the secret rules at first: each bot works a rule out
// after seeing it come up at the table a few times (Hard bots quickly, Easy bots slowly, and
// each bot at its own pace). They always know the rules they made themselves.
const { RULE, legal } = require('../mao');

// A steady number from the bot's id and the rule, so each bot learns each rule at its own pace
function hash(str) {
  let h = 7;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return h;
}
const NEED = { easy: [4, 4], normal: [2, 3], hard: [1, 2] }; // [at least, + up to this many more]

function knownRules(view, level, me) {
  const info = view.botInfo || { rules: [], seen: {} };
  const [base, spread] = NEED[level] || NEED.normal;
  return info.rules.filter((x) => x.by === me || (info.seen[x.id] || 0) >= base + (hash(`${me}:${x.id}`) % (spread + 1))).map((x) => RULE[x.id]).filter(Boolean);
}

function decide(view, level, me) {
  if (view.finished) return null;
  if (view.mustPick) {
    const c = view.choices[Math.floor(Math.random() * view.choices.length)];
    return { type: 'pickRule', id: c.id, _wait: 2500 };
  }
  if (!view.myTurn) return null;
  const known = knownRules(view, level, me);
  const fake = { rules: known.map((r) => ({ id: r.id })) };
  const top = view.top;
  const hand = view.hand;
  let options = hand.filter((c) => legal(fake, c, top));
  // Easy bots sometimes just try something
  if (level === 'easy' && Math.random() < 0.08) options = hand;
  if (!options.length) return { type: 'draw', _wait: 1100 };
  let card;
  if (level === 'easy') card = options[Math.floor(Math.random() * options.length)];
  else {
    // Keep the suit you hold most of, so you can keep playing; Hard bots also save wild cards
    const bySuit = {};
    for (const c of hand) bySuit[c.s] = (bySuit[c.s] || 0) + 1;
    const wild = (c) => known.some((r) => r.kind === 'wild' && r.id !== 'color' && r.id !== 'upDown' && r.ok(c, { s: 'x', r: 0 }));
    const score = (c) => bySuit[c.s] * 2 + (level === 'hard' && wild(c) ? -5 : 0) + Math.random();
    card = options.reduce((a, b) => (score(b) > score(a) ? b : a));
  }
  const ctx = { top, left: hand.length - 1 };
  const words = [];
  for (const r of known) {
    if (r.kind !== 'say') continue;
    const p = r.phrase(card, ctx);
    if (p && !words.includes(p)) words.push(p);
  }
  if (level === 'easy' && Math.random() < 0.04) words.push('Sorry');
  return { type: 'play', card: card.id, say: words, _wait: 1300 };
}

module.exports = { decide, knownRules };
