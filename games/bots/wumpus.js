// Hunt the Wumpus bot teammates. They use what the whole team has sensed (the shared map):
//   - a room next to a place with no draft can't be a pit (same for bats and smells),
//   - the Wumpus must be next to every room where it's smelled right now.
// They walk to the nearest unexplored room that's known to be safe, and shoot when they've
// worked out where the Wumpus is.
//   easy    sometimes wanders without thinking, and shoots on a good guess
//   normal  plays it safe and shoots when the Wumpus could be in one or two rooms
//   hard    the same, but more careful about risks and smarter about when to guess
const { randInt } = require('../rng');

function analyze(view) {
  const cave = view.cave;
  const rooms = Array.from({ length: 20 }, (_, i) => i + 1);
  const S = view.sensed;
  const visited = (r) => !!S[r];
  const noPit = (r) => (visited(r) && !S[r].pit) || cave[r].some((n) => S[n] && S[n].draft === false);
  const noBats = (r) => (visited(r) && !S[r].batsHere) || cave[r].some((n) => S[n] && S[n].bats === false);
  const knownPit = (r) => !!(S[r] && S[r].pit);
  // The Wumpus: only trust what was sensed since it last moved
  const fresh = Object.keys(S).map(Number).filter((r) => !S[r].smellOld && S[r].smell !== undefined);
  const occupied = new Set(Object.entries(view.pos).filter(([p]) => !(p in view.out)).map(([, r]) => r));
  let cand = rooms.filter((r) => !occupied.has(r) && !fresh.some((v) => v === r) && !fresh.some((v) => !S[v].smell && cave[v].includes(r)));
  for (const v of fresh) if (S[v].smell) cand = cand.filter((r) => cave[v].includes(r));
  return { cave, visited, noPit, noBats, knownPit, cand: new Set(cand), anySmell: fresh.some((v) => S[v].smell) };
}

function bfs(cave, from, ok) {
  const prev = { [from]: null };
  const q = [from];
  while (q.length) {
    const r = q.shift();
    for (const n of cave[r]) if (!(n in prev) && ok(n)) { prev[n] = r; q.push(n); }
  }
  return prev;
}
function pathTo(prev, to) {
  const p = [];
  for (let r = to; prev[r] !== null && prev[r] !== undefined; r = prev[r]) p.unshift(r);
  return p;
}

function decide(view, level, me) {
  if (view.finished || !view.myTurn || !view.myRoom) return null;
  const wait = view.opts.turns === 'together' ? { _wait: 2200 + randInt(1600) } : {};
  const A = analyze(view);
  const here = view.myRoom;
  const mates = new Set(Object.entries(view.pos).filter(([p]) => p !== me && !(p in view.out)).map(([, r]) => r));
  const ff = view.level.friendlyFire;

  // Shoot when the Wumpus is pinned down
  const cands = [...A.cand];
  const sure = A.anySmell && cands.length === 1;
  const guess = A.anySmell && cands.length === 2 && view.arrows >= (level === 'hard' ? 2 : 3);
  if (sure || guess || (level === 'easy' && A.anySmell && cands.length <= 3 && Math.random() < 0.3)) {
    const target = cands[randInt(cands.length)];
    const prev = bfs(A.cave, here, (r) => !(ff && mates.has(r) && r !== target));
    const path = target in prev ? pathTo(prev, target) : null;
    if (path && path.length >= 1 && path.length <= 5) return { type: 'shoot', path, ...wait };
  }

  const safe = (r) => A.noPit(r) && !A.cand.has(r) && (A.noBats(r) || level === 'easy');
  const options = A.cave[here];
  if (level === 'easy' && Math.random() < 0.25) {
    const notPit = options.filter((r) => !A.knownPit(r));
    const pick = notPit.length ? notPit : options;
    return { type: 'move', to: pick[randInt(pick.length)], ...wait };
  }
  // Nearest unexplored safe room, walking only through safe or explored rooms
  const prev = bfs(A.cave, here, (r) => safe(r) || (A.visited(r) && A.noPit(r) && !A.cand.has(r)));
  let best = null;
  for (const r of Object.keys(prev).map(Number)) {
    if (r === here || A.visited(r)) continue;
    const d = pathTo(prev, r).length;
    const score = d + (mates.has(r) ? 2 : 0) + Math.random() * 0.5;
    if (!best || score < best.score) best = { r, score };
  }
  if (best) return { type: 'move', to: pathTo(prev, best.r)[0], ...wait };

  // Nothing unexplored is known to be safe. With a smell and spare arrows, take a shot at a guess.
  if (A.anySmell && cands.length <= 3 && view.arrows >= 2) {
    const target = cands[randInt(cands.length)];
    const p2 = bfs(A.cave, here, (r) => !(ff && mates.has(r) && r !== target));
    const path = target in p2 ? pathTo(p2, target) : null;
    if (path && path.length && path.length <= 5) return { type: 'shoot', path, ...wait };
  }
  // Otherwise take the least risky step into the unknown: walk (through explored rooms) to the
  // edge of the map and step into the room that looks safest.
  const risk = (r) => (A.knownPit(r) ? 100 : A.noPit(r) ? 0 : level === 'hard' ? 6 : 4)
    + (A.cand.has(r) ? 12 / Math.max(1, A.cand.size) : 0)
    + (A.noBats(r) ? 0 : 1) + Math.random();
  const reach = bfs(A.cave, here, (r) => A.visited(r) && A.noPit(r) && !A.cand.has(r));
  let pick = null;
  for (const r of [here, ...Object.keys(reach).map(Number)]) {
    for (const n of A.cave[r]) {
      if (A.visited(n)) continue;
      const score = risk(n) + (r === here ? 0 : pathTo(reach, r).length * 0.3);
      if (!pick || score < pick.score) pick = { from: r, to: n, score };
    }
  }
  if (pick) return { type: 'move', to: pick.from === here ? pick.to : pathTo(reach, pick.from)[0], ...wait };
  const opts2 = options.filter((r) => !A.knownPit(r));
  return { type: 'move', to: (opts2.length ? opts2 : options)[randInt((opts2.length ? opts2 : options).length)], ...wait };
}

module.exports = { decide, analyze };
