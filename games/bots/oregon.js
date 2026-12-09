// The Oregon Trail bot travelers. When people are playing, bots go along with them: in a vote
// they wait for the people and then side with the most popular choice. With nobody else
// to follow, they make sensible choices of their own. In a wagon train they look after their
// own wagon and share food and oxen with wagons in trouble.
const shots = new Map(); // `${huntStart}|${me}` -> shots fired this hunt

const ACC = { easy: 0.35, normal: 0.55, hard: 0.75 };
const HUNT_W = 280;

function animalX(a, t) {
  const s = (t - a.t0) / 1000;
  if (s < 0) return null;
  const x = a.dir > 0 ? -24 + a.speed * s : HUNT_W + 24 - a.speed * s;
  return x < -10 || x > HUNT_W + 10 ? null : x;
}

function decide(view, level, me) {
  const v = view;
  if (v.finished) return null;
  const humans = v.order.filter((p) => !v.botIds.includes(p) && p !== me);
  const family = v.opts.mode === 'family';
  const w = v.wagons.find((x) => x.id === v.myWagon);
  if (!w) return null;
  const alive = w.people.filter((p) => p.alive).length;
  const slow = humans.length ? 1 : 0.3;

  if (v.phase === 'setup') {
    const s = v.mySetup || {};
    if (s.month && s.occ) return null;
    const hp = humans.map((p) => v.setup[p]).filter((x) => x && x.month && x.occ);
    if (humans.length && hp.length < humans.length && family) return null;
    const most = (k, dflt) => { const c = {}; for (const x of hp) c[x[k]] = (c[x[k]] || 0) + 1; const best = Math.max(0, ...Object.values(c)); return Object.keys(c).find((key) => c[key] === best) || dflt; };
    const occ = family ? most('occ', 'carpenter') : ['banker', 'carpenter', 'carpenter', 'farmer'][Math.floor(Math.random() * 4)];
    return { type: 'setup', month: most('month', 'apr'), occ, _wait: 1500 * slow + 300 };
  }

  if (v.phase === 'store') {
    if (family) {
      if ((w.readyBy || {})[me]) return null;
      if (humans.some((p) => !(w.readyBy || {})[p])) return null; // people do the shopping
      if (w.cart.oxen < 2) return { type: 'suggest', _fast: true };
      return { type: 'ready', on: true, _fast: true };
    }
    if (w.ready) return null;
    if (w.cartCost === 0) return { type: 'suggest', _wait: 1500 };
    return { type: 'ready', on: true, _wait: 1200 };
  }

  if (v.phase === 'event') return humans.length ? null : { type: 'continue', n: v.msgCount, _wait: 1800 }; // people read the news themselves

  if (v.phase === 'hunt' && v.hunt) {
    const H = v.hunt;
    const now = Date.now();
    if (H.done[me] || w.ammo <= 0) return null;
    const key = `${H.startAt}|${me}`;
    const n = shots.get(key) || 0;
    const mine = H.kills[me] || 0;
    if (n >= (family ? 6 : 10) || mine >= 100) return { type: 'huntDone', _wait: 800 };
    if (now < H.startAt) return { type: 'wait', _wait: H.startAt - now + 200 };
    const t = now - H.startAt;
    const seen = H.animals.filter((a) => !a.dead && animalX(a, t) != null);
    if (!seen.length) return { type: 'wait', _wait: 700 };
    const big = seen.sort((a, b) => b.t0 - a.t0)[0];
    const x = animalX(big, t);
    shots.set(key, n + 1);
    if (shots.size > 200) shots.clear();
    const hit = Math.random() < (ACC[level] || 0.55);
    return { type: 'shoot', x: hit ? x : x + 30, y: big.y + (hit ? 0 : 20), animal: hit ? big.id : undefined, _wait: 1100 + Math.random() * 1400 };
  }

  if (v.phase === 'river' && !family && v.river) {
    if (!alive || v.river.picks[w.id]) return null;
    return { type: 'cross', key: riverChoice(v, w), _wait: 1500 * slow + 400 };
  }

  // Look after the wagon between votes (wagon train)
  if (!family && alive && (v.phase === 'menu' || v.phase === 'fork' || v.phase === 'river')) {
    const daily = alive * 3;
    const want = w.food >= daily * 20 ? 'filling' : 'meager';
    if (w.rations !== want) return { type: 'rations', level: want, _fast: true };
    for (const o of v.wagons) {
      if (o.id === w.id) continue;
      const n = o.people.filter((p) => p.alive).length;
      if (!n) continue;
      if (o.food < n * 3 * 5 && w.food > daily * 30 + 100) return { type: 'give', to: o.id, item: 'food', qty: 100, _fast: true };
      if (o.oxen < 2 && w.oxen > 5) return { type: 'give', to: o.id, item: 'oxen', qty: 1, _fast: true };
    }
  }
  if (v.phase === 'menu' && v.price && alive) {
    const daily = alive * 3;
    const foodCost = v.prices.food * v.price;
    if (w.food < daily * 25 && w.money > 25) {
      const q = Math.min(2000 - w.food, Math.floor((w.money * 0.6) / foodCost / 10) * 10, daily * 40);
      if (q >= 10 && (family ? !humans.length : true)) return { type: 'buy', item: 'food', qty: q, _fast: true };
    }
    if (w.ammo < 40 && w.money > 30 && (family ? !humans.length : true)) return { type: 'buy', item: 'ammo', qty: 60, _fast: true };
  }

  if (v.phase === 'travel') {
    // With nobody to follow, a bot stops the wagons when food runs low so it can hunt
    if (!humans.length && hungry(v, 6)) return { type: 'stop', _wait: 400 };
    return null;
  }

  if (v.vote && !v.vote.mine) {
    const opts = v.vote.options.filter((o) => !o.disabled);
    const humanPicks = humans.map((p) => v.vote.picks[p]).filter(Boolean);
    if (humans.length && humanPicks.length < humans.length) return null;
    let key;
    if (humanPicks.length) {
      const c = {};
      for (const k of humanPicks) c[k] = (c[k] || 0) + 1;
      const best = Math.max(...Object.values(c));
      key = humanPicks.find((k) => c[k] === best && opts.some((o) => o.key === k));
    }
    if (!key) key = ownChoice(v, w, opts, level);
    if (!key) return null;
    return { type: 'vote', key, _wait: humans.length ? 700 : 1500 };
  }
  return null;
}

// Is some wagon (that still has bullets) running out of food?
function hungry(v, days) {
  return v.wagons.some((x) => { const n = x.people.filter((p) => p.alive).length; return n && x.ammo > 10 && x.food < n * 3 * days; });
}

function riverChoice(v, w) {
  const R = v.river;
  const ok = (k) => R.options.some((o) => o.key === k && !o.disabled);
  if (R.depth <= 2.5) return 'ford';
  if (ok('ferry')) return 'ferry';
  if (ok('guide')) return 'guide';
  if (R.depth > 6 && Math.random() < 0.4) return 'wait';
  return ok('caulk') ? 'caulk' : 'ford';
}

function ownChoice(v, w, opts, level) {
  const has = (k) => opts.some((o) => o.key === k);
  if (v.vote.topic === 'river') {
    const k = riverChoice({ ...v, river: { ...v.river, options: opts } }, w);
    return has(k) ? k : opts[0].key;
  }
  if (v.vote.topic === 'fork') {
    if (v.at === 'dalles') return has('route1') ? 'route1' : 'route0';
    return 'route0';
  }
  if (v.vote.topic === 'menu') {
    const alive = v.wagons.reduce((s, x) => s + x.people.filter((p) => p.alive).length, 0) || 1;
    const food = v.wagons.reduce((s, x) => s + x.food, 0);
    const poor = v.wagons.some((x) => x.people.some((p) => p.alive) && (x.health === 'poor' || x.health === 'very poor'));
    if (hungry(v, 10) && has('hunt')) return 'hunt';
    if (v.pace !== 'steady' && has('pace:steady')) return 'pace:steady';
    if (v.opts.mode === 'family') {
      const want = food >= alive * 3 * 20 ? 'filling' : 'meager';
      if (w.rations !== want && has(`rations:${want}`)) return `rations:${want}`;
    }
    if (poor && level !== 'easy' && !v.restedAt && Math.random() < 0.5 && has('rest3')) return 'rest3';
    return has('cross') ? 'cross' : 'go';
  }
  return opts[0] && opts[0].key;
}

module.exports = { decide };
