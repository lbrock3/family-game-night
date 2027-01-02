// Flip 7: With a Vengeance bots. Hit or stay by the real chance of busting; hand out the nasty
// cards by trying each choice and keeping the one that leaves them best off against the others
// (Hard bots go after the leader; Normal bots spread the pain; Easy bots pick at random).
const { roundScore, lineBusts } = require('../flip7v');

const copySeats = (seats) => Object.fromEntries(Object.entries(seats).map(([p, s]) => [p, { ...s, nums: [...s.nums], mods: [...s.mods] }]));
function worth(view, seats, p, brutal) {
  const s = seats[p];
  let sc = roundScore(s, brutal);
  if (s.status === 'in') sc *= 0.8; // not banked yet
  return view.totals[p] + sc;
}
function objective(view, seats, level, me) {
  const others = view.order.filter((p) => p !== me).map((p) => worth(view, seats, p, view.brutal));
  const mine = worth(view, seats, me, view.brutal);
  if (!others.length) return mine;
  if (level === 'hard') return mine - Math.max(...others);
  return mine - (others.reduce((a, b) => a + b, 0) / others.length) * 0.7;
}
const fixBust = (s) => { if (s.status !== 'bust' && lineBusts(s.nums)) s.status = 'bust'; };
function take(s, id) {
  let i = s.nums.findIndex((c) => c.id === id);
  if (i >= 0) return s.nums.splice(i, 1)[0];
  i = s.mods.findIndex((c) => c.id === id);
  return i >= 0 ? s.mods.splice(i, 1)[0] : null;
}
const put = (s, c) => (c.kind === 'num' ? s.nums : s.mods).push(c);

function choose(view, level, me) {
  const P = view.pending;
  const rand = (list) => list[Math.floor(Math.random() * list.length)];
  const best = (cands, score) => cands.reduce((a, b) => (score(b) + Math.random() * 0.01 > score(a) ? b : a));
  const evalSeats = (fn) => { const seats = copySeats(view.seats); fn(seats); return objective(view, seats, level, me); };
  if (P.kind === 'bonus') {
    if (level === 'easy') return { to: me };
    return { to: best(P.options, (p) => evalSeats((S) => { if (p === me) return; S[me].gave15 = true; S[p].pen15 = true; })) };
  }
  if (P.kind === 'mod') {
    if (level === 'easy') return { to: rand(P.options.filter((p) => p !== me).length ? P.options.filter((p) => p !== me) : P.options) };
    return { to: best(P.options, (p) => evalSeats((S) => { S[p].mods.push(P.card); })) };
  }
  if (P.kind === 'jom' || P.kind === 'flip4') {
    const n = P.kind === 'flip4' ? 4 : 1;
    if (level === 'easy') { const o = P.options.filter((p) => p !== me); return { to: o.length ? rand(o) : me }; }
    // Expected damage: chance they bust × what they'd lose
    const hurt = (p) => {
      const b = 1 - (1 - (view.bust[p] || 0)) ** n;
      const loss = roundScore(view.seats[p], view.brutal) + (level === 'hard' ? view.totals[p] * 0.05 : 0);
      const gain = (1 - b) * 6 * n;
      return p === me ? -(b * loss) + gain * 0.5 : b * loss - gain * 0.3;
    };
    return { to: best(P.options, hurt) };
  }
  // Steal / Discard / Swap: try each card (or pair)
  const cards = P.cards;
  if (level === 'easy') {
    if (P.kind !== 'swap') return { card: rand(P.kind === 'discard' ? cards.filter((c) => c.pid !== me).concat(cards).slice(0, cards.length) : cards) };
    const a = rand(cards); const bs = cards.filter((c) => c.pid !== a.pid);
    return { card: a, card2: rand(bs) };
  }
  if (P.kind === 'steal') {
    return { card: best(cards, (ref) => evalSeats((S) => { const c = take(S[ref.pid], ref.id); put(S[me], c); fixBust(S[me]); })) };
  }
  if (P.kind === 'discard') {
    return { card: best(cards, (ref) => evalSeats((S) => { take(S[ref.pid], ref.id); })) };
  }
  // Swap: every pair from two different players (capped, always including my own cards)
  const pairs = [];
  for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) if (cards[i].pid !== cards[j].pid) pairs.push([cards[i], cards[j]]);
  const mine = pairs.filter(([a, b]) => a.pid === me || b.pid === me);
  const rest = pairs.filter(([a, b]) => a.pid !== me && b.pid !== me);
  const cands = mine.concat(rest.sort(() => Math.random() - 0.5).slice(0, Math.max(0, 1500 - mine.length)));
  const [a, b] = best(cands, ([x, y]) => evalSeats((S) => {
    const cx = take(S[x.pid], x.id); const cy = take(S[y.pid], y.id);
    put(S[x.pid], cy); put(S[y.pid], cx); fixBust(S[x.pid]); fixBust(S[y.pid]);
  }));
  return { card: a, card2: b };
}

function decide(view, level, me) {
  if (view.finished) return null;
  if (view.phase === 'roundEnd') return { type: 'next', _wait: 4500 };
  if (view.mustChoose && view.pending) return { type: 'target', ...choose(view, level, me), _wait: 1100 };
  if (!view.myTurn) return null;
  const s = view.seats[me];
  if (s.zero) return { type: 'hit', _wait: 900 };
  const score = s.score;
  const p = view.bust[me] || 0;
  if (level === 'easy') {
    const nerve = 0.2 + Math.random() * 0.35;
    return { type: p > nerve && score > 0 ? 'stay' : 'hit', _wait: 900 };
  }
  let hit = (1 - p) * 7 > p * Math.max(score, 1);
  if (level === 'hard') {
    const toWin = view.target - view.totals[me];
    const lead = Math.max(...view.order.filter((q) => q !== me).map((q) => view.totals[q]));
    if (score >= toWin) hit = false;
    if (lead >= view.target - 35 && view.totals[me] + score < lead) hit = p < 0.5;
    if (s.nums.length === 6 && p < 0.45) hit = true;
  }
  if (score <= 0 && s.status === 'in') hit = true;
  return { type: hit ? 'hit' : 'stay', _wait: 1000 };
}

module.exports = { decide };
