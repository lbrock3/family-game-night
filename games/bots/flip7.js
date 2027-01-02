// Flip 7 bots. They weigh the chance of busting (from what's left in the deck) against the
// points they stand to lose. Easy bots are reckless or timid at random; Hard bots also think
// about the scoreboard when handing out Freeze and Flip Three.
const V = require('./flip7v');

function decide(view, level, me) {
  if (view.variant) return V.decide(view, level, me);
  if (view.finished) return null;
  if (view.phase === 'roundEnd') return { type: 'next', _wait: 4500 };
  if (view.mustChoose && view.pending) return { type: 'target', to: chooseTarget(view, level, me), _wait: 900 };
  if (!view.myTurn) return null;
  const s = view.seats[me];
  const score = s.score;
  const left = view.unseen;
  const dupes = s.nums.reduce((a, v) => a + (left[v] || 0), 0);
  const pBust = s.second ? 0 : left.total ? dupes / left.total : 0;
  const lead = Math.max(...view.order.filter((p) => p !== me).map((p) => view.totals[p]));
  const toWin = view.target - view.totals[me];
  if (level === 'easy') {
    const nerve = 0.25 + Math.random() * 0.35;
    return { type: pBust > nerve && score > 0 ? 'stay' : 'hit', _wait: 900 };
  }
  // Expected change from one more card: lose everything with pBust, otherwise gain ~average card
  const avgGain = averageGain(left, s.nums);
  let hit = (1 - pBust) * avgGain > pBust * score;
  if (level === 'hard') {
    if (score >= toWin) hit = false; // this banks the win
    if (lead >= view.target - 30 && view.totals[me] + score < lead) hit = pBust < 0.5; // must catch up
    if (s.nums.length === 6 && pBust < 0.45) hit = true; // go for the Flip 7 bonus
  }
  if (score === 0) hit = true;
  return { type: hit ? 'hit' : 'stay', _wait: 1000 };
}

function averageGain(left, have) {
  let sum = 0;
  let n = 0;
  for (let v = 0; v <= 12; v++) {
    if (have.includes(v)) continue;
    sum += v * (left[v] || 0);
    n += left[v] || 0;
  }
  return n ? sum / n : 0;
}

function chooseTarget(view, level, me) {
  const { kind, options } = view.pending;
  const others = options.filter((p) => p !== me);
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  if (level === 'easy') return pick(options);
  const s = view.seats;
  const risk = (p) => s[p].nums.length; // more cards = more likely to bust
  if (kind === 'second') {
    // Give the lifeline to whoever is most at risk (hard) or anyone (normal)
    return level === 'hard' ? others.sort((a, b) => risk(b) - risk(a))[0] || options[0] : pick(options);
  }
  if (kind === 'freeze') {
    // Freeze yourself if you've got a good score to protect; otherwise freeze the leader early
    if (options.includes(me) && s[me].score >= 20 && !s[me].second) return me;
    if (!others.length) return me;
    const byThreat = [...others].sort((a, b) => (view.totals[b] + s[b].score * 0.3) - (view.totals[a] + s[a].score * 0.3));
    // Best to freeze someone with a small score this round
    if (level === 'hard') return byThreat.sort((a, b) => s[a].score - s[b].score)[0];
    return byThreat[0];
  }
  // Flip Three: make a risky opponent take three — or take it yourself with few cards
  if (options.includes(me) && s[me].nums.length <= 1 && !others.length) return me;
  if (!others.length) return me;
  return [...others].sort((a, b) => risk(b) - risk(a) || view.totals[b] - view.totals[a])[0];
}

module.exports = { decide };
