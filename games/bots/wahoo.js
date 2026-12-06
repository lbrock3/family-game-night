// Wahoo bots.
//   easy    picks a move at random
//   normal  usually gets marbles home, captures when it can, brings marbles out, and otherwise
//           moves its leading marble; now and then it just makes an ordinary move
//   hard    always picks its best move, and also weighs the chance of being captured next turn
//           against how far the marble has come, rescues marbles in danger, and prefers
//           capturing marbles that have travelled far
// (Wahoo is mostly luck, so even Hard loses plenty of games.)
function parseKey(k) {
  if (k === 'b') return { zone: 'base' };
  if (k[0] === 't') return { zone: 'track', i: Number(k.slice(1)) };
  const [seat, j] = k.slice(1).split('_').map(Number);
  return { zone: 'home', seat, j };
}

function dangerAt(view, me, i) {
  // Opponents 1–6 holes behind square i (or waiting in base when i is their start hole).
  let d = 0;
  for (const id of view.order) {
    if (id === me) continue;
    const start = view.seatOf[id] * view.seg;
    for (const k of view.marbles[id]) {
      const p = parseKey(k);
      if (p.zone === 'track') {
        const behind = ((i - p.i) % view.T + view.T) % view.T;
        if (behind >= 1 && behind <= 6) d += 1;
      } else if (p.zone === 'base' && start === i) {
        d += 1;
      }
    }
  }
  return d;
}

function progress(view, pid, k) {
  const p = parseKey(k);
  if (p.zone === 'base') return -1;
  if (p.zone === 'home') return view.T + p.j;
  const start = view.seatOf[pid] * view.seg;
  return ((p.i - start) % view.T + view.T) % view.T;
}

function score(view, me, m, level) {
  const to = parseKey(m.to);
  let s = 0;
  if (to.zone === 'home') s += 100 + to.j * 3;
  if (m.via === 'out') s += 60;
  if (m.capture) {
    s += 70;
    if (level === 'hard') {
      const victim = view.marbles[m.capture].map((k) => progress(view, m.capture, k));
      s += Math.max(0, Math.max(...victim)) * 0.5; // hurting a far-travelled marble is worth more
    }
  }
  const before = progress(view, me, m.from);
  const after = progress(view, me, m.to);
  s += (after - before) * 0.5 + after * 0.3;
  if (level === 'hard') {
    // Expected loss if this marble gets sent home: chance someone lands on it × how far it has come.
    const risk = (n) => 1 - Math.pow(5 / 6, n);
    if (to.zone === 'track') s -= risk(dangerAt(view, me, to.i)) * (after + 10) * 0.5;
    const from = parseKey(m.from);
    if (from.zone === 'track') s += risk(dangerAt(view, me, from.i)) * (before + 10) * 0.5;
  }
  return s;
}

function decide(view, level, me) {
  if (view.finished || !view.myTurn) return null;
  if (view.phase === 'roll') return { type: 'roll' };
  if (view.phase !== 'move' || !view.moves.length) return null;
  let mv;
  if (level === 'easy') mv = view.moves[Math.floor(Math.random() * view.moves.length)];
  // Normal plays like a casual player: usually the best move, sometimes just a reasonable one.
  else if (level === 'normal' && Math.random() < 0.25) mv = view.moves[Math.floor(Math.random() * view.moves.length)];
  else mv = view.moves.reduce((a, b) => (score(view, me, b, level) > score(view, me, a, level) ? b : a));
  return { type: 'move', k: mv.k, to: mv.to };
}

module.exports = { decide };
