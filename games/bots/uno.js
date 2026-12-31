// Uno bots (house rules: draw one at a time until you can play, UNO button with catching, Wild +4 anytime).
//   easy    plays any card that fits, picks a random color, sometimes forgets to say UNO
//           and is slow to catch others
//   normal  usually matches color before using wilds and picks its strongest color (now and then
//           it just plays any card that fits), always says UNO, usually catches people who forget
//   hard    also saves wilds and +4s for when they matter, hits a player who is close to
//           winning with Skip/Reverse/+2/+4, sheds high cards, and always catches
// (Uno is mostly luck, so the levels are closer here than in the other games.)
const COLORS = ['R', 'Y', 'G', 'B'];
const isWild = (c) => c.color === 'W';
const points = (c) => (isWild(c) ? 50 : ['skip', 'reverse', 'draw2'].includes(c.value) ? 20 : Number(c.value));

function bestColor(hand, level) {
  const tally = { R: 0, Y: 0, G: 0, B: 0 };
  for (const c of hand) if (!isWild(c)) tally[c.color] += level === 'hard' ? 1 + points(c) / 20 : 1;
  const best = COLORS.reduce((a, b) => (tally[b] > tally[a] ? b : a), 'R');
  return tally[best] > 0 ? best : COLORS[Math.floor(Math.random() * 4)];
}

function nextPlayer(view, me) {
  const i = view.order.indexOf(me);
  const n = view.order.length;
  return view.order[(i + (view.dir === -1 ? n - 1 : 1)) % n];
}

function choosePlay(view, level, me) {
  const hand = view.hand;
  const cards = view.playable.map((id) => hand.find((c) => c.id === id));
  if (level === 'easy') return cards[Math.floor(Math.random() * cards.length)];
  // Normal plays like a casual player: now and then it just plays any card that fits.
  if (level === 'normal' && Math.random() < 0.25) return cards[Math.floor(Math.random() * cards.length)];
  const plain = cards.filter((c) => !isWild(c));
  const wilds = cards.filter(isWild);
  if (level === 'hard') {
    const nxt = nextPlayer(view, me);
    const danger = view.handCounts[nxt] <= 2; // next player is about to win
    if (danger) {
      const attack = cards.find((c) => c.value === 'wild4') || cards.find((c) => c.value === 'draw2')
        || cards.find((c) => c.value === 'skip') || cards.find((c) => c.value === 'reverse');
      if (attack) return attack;
    }
    if (plain.length) {
      // Prefer the color I hold most of, then the highest points (get rid of big cards).
      const fav = bestColor(hand, level);
      return plain.sort((a, b) => (b.color === fav) - (a.color === fav) || points(b) - points(a))[0];
    }
    return wilds.find((c) => c.value === 'wild') || wilds[0];
  }
  if (plain.length) return plain.sort((a, b) => points(b) - points(a))[0];
  return wilds[0];
}

function decide(view, level, me) {
  if (view.finished || !view.hand) return null;
  // Catch someone who forgot to say UNO (an interruption: it can happen on anyone's turn).
  if (view.vulnerable && view.vulnerable !== me) {
    const chance = { easy: 0.25, normal: 0.7, hard: 1 }[level];
    if (Math.random() < chance) return { type: 'catch', target: view.vulnerable, _priority: true };
  }
  if (view.phase === 'chooseColor' && view.myTurn) return { type: 'chooseStartColor', color: bestColor(view.hand, level) };
  if (view.phase !== 'playing' || !view.myTurn) return null;
  // Say UNO before playing the second-to-last card (easy forgets now and then).
  if (view.canUno && view.hand.length === 2 && view.playable.length && !(level === 'easy' && Math.random() < 0.4)) {
    return { type: 'uno', _fast: true };
  }
  if (view.playable.length) {
    const card = choosePlay(view, level, me);
    const rest = view.hand.filter((c) => c.id !== card.id);
    // Doubles: play the other cards with the same number too, ending on the color we hold most
    let also;
    if (view.doubles && !view.drawnId && /^[0-9]$/.test(card.value) && level !== 'easy') {
      let same = rest.filter((c) => c.value === card.value);
      if (rest.length - same.length === 1) same = same.slice(1); // don't end up on one card without saying UNO
      if (same.length) {
        const left = rest.filter((c) => !same.includes(c));
        const want = bestColor(left.length ? left : rest, level);
        same.sort((a, b) => (a.color === want) - (b.color === want));
        also = same.map((c) => c.id);
      }
    }
    return { type: 'play', card: card.id, also, color: isWild(card) ? (level === 'easy' ? COLORS[Math.floor(Math.random() * 4)] : bestColor(rest, level)) : undefined };
  }
  if (view.drawnId) return { type: 'pass' };
  return view.drawCount ? { type: 'draw', _wait: 550 } : { type: 'draw' };
}

module.exports = { decide };
