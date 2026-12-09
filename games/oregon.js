// The Oregon Trail — a co-op take on the 1985 Apple II classic, written from scratch for
// Family Game Night. 1–6 players (people and bots) travel 2,000 miles from Independence,
// Missouri to Oregon's Willamette Valley in 1848.
//
// Two ways to play (host option `mode`):
//   'family' — one wagon. The players are members of one pioneer family and share one store
//              of money and supplies. Big choices (pace, rations, resting, hunting, how to
//              cross a river, which way to go) are put to a vote.
//   'train'  — a wagon train. Every player leads their own wagon and family with their own
//              money and supplies. The train travels together, so pace, resting, hunting and
//              which way to go are still voted on, but each wagon sets its own rations,
//              shops for itself, chooses how to cross each river, and can give supplies to
//              the other wagons.
// Host option `level`: 'easy' | 'normal' | 'hard' (how often bad things happen).
//
// Time passes in days. While the wagons roll, the server moves the game on one day at a time
// (OREGON_DAY_MS apart). Anyone can stop the wagons to look around; everyone votes to go on.
const { STOPS, ROUTES, MOUNTAINS, BARLOW_TOLL, OCCUPATIONS, PRICES, ILLNESSES, INJURIES, NAMES, MONTHS } = require('./oregon/trail');
const { shuffle, randInt } = require('./rng');

const meta = {
  id: 'oregon',
  name: 'The Oregon Trail',
  minPlayers: 1,
  maxPlayers: 6,
  simultaneous: true,
  defaultOptions: { mode: 'family', level: 'normal' },
};

const DAY_MS = () => Number(process.env.OREGON_DAY_MS) || 1100;
const HUNT_MS = () => Number(process.env.OREGON_HUNT_MS) || 30000;
const START_DAY = { mar: 60, apr: 91, may: 121, jun: 152, jul: 182 }; // 1848 is a leap year
const PACE = { steady: { miles: 17, cost: 2 }, strenuous: { miles: 22, cost: 4 }, grueling: { miles: 27, cost: 6 } };
const RATIONS = { filling: { lb: 3, cost: 0 }, meager: { lb: 2, cost: 2 }, bare: { lb: 1, cost: 4 } };
const LEVELS = {
  easy: { events: 0.6, ill: 0.6, river: 0.6, money: 1.25 },
  normal: { events: 1, ill: 1, river: 1, money: 1 },
  hard: { events: 1.4, ill: 1.35, river: 1.3, money: 0.9 },
};
const MAX_FOOD = 2000;
const ITEMS = ['oxen', 'food', 'clothing', 'ammo', 'wheel', 'axle', 'tongue'];
const ITEM_NAME = { oxen: 'oxen', food: 'pounds of food', clothing: 'sets of clothing', ammo: 'bullets', wheel: 'wagon wheels', axle: 'wagon axles', tongue: 'wagon tongues' };
const ITEM_ONE = { oxen: 'ox', food: 'pound of food', clothing: 'set of clothing', ammo: 'bullet', wheel: 'wagon wheel', axle: 'wagon axle', tongue: 'wagon tongue' };
const ANIMALS = {
  squirrel: { lb: 1, speed: 46 }, rabbit: { lb: 2, speed: 70 }, deer: { lb: 50, speed: 58 },
  elk: { lb: 120, speed: 44 }, bear: { lb: 100, speed: 26 }, bison: { lb: 350, speed: 30 },
};
const HUNT_W = 280;

const rnd = () => Math.random();
const has = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
const pick = (a) => a[randInt(a.length)];
const L = (state) => (has(LEVELS, state.opts.level) ? LEVELS[state.opts.level] : LEVELS.normal);
const nameOf = (state, pid) => (state.names && state.names[pid]) || 'Someone';
const personName = (state, p) => (p.pid ? nameOf(state, p.pid) : p.name);
const living = (w) => w.people.filter((p) => p.alive);
const activeWagons = (state) => state.wagons.filter((w) => living(w).length);
const wagonOf = (state, pid) => state.wagons.find((w) => w.owners.includes(pid));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const itemText = (item, n) => `${n} ${n === 1 ? ITEM_ONE[item] : ITEM_NAME[item]}`;
const healthWord = (h) => (h < 35 ? 'good' : h < 70 ? 'fair' : h < 105 ? 'poor' : 'very poor');
const lead = (state, w) => (w.owners.length ? nameOf(state, w.owners[0]) : w.label || 'Someone');

function create(playerIds, options = {}) {
  const opts = {
    mode: options.mode === 'train' ? 'train' : 'family',
    level: has(LEVELS, options.level) ? options.level : 'normal',
  };
  const names = shuffle([...NAMES]);
  const filler = () => ({ name: names.pop(), pid: null, alive: true, sick: null });
  const wagon = (id, owners) => {
    const people = owners.slice(0, 5).map((pid) => ({ name: null, pid, alive: true, sick: null }));
    while (people.length < 5) people.push(filler());
    return { id, owners, occ: null, money: 0, people, health: 0, rations: 'filling', food: 0, oxen: 0, clothing: 0, ammo: 0, wheel: 0, axle: 0, tongue: 0,
      cart: blankCart(), ready: false, offer: null, broken: null, gaveDay: -1 };
  };
  const wagons = opts.mode === 'family' ? [wagon('w0', [...playerIds])] : playerIds.map((p, i) => wagon(`w${i}`, [p]));
  return {
    type: 'oregon',
    order: [...playerIds],
    opts,
    phase: 'setup',
    setup: {}, // pid -> { month, occ }
    day: START_DAY.apr,
    startDay: START_DAY.apr,
    pace: 'steady',
    at: 'independence',
    next: null,
    legMiles: 0,
    toNext: 0,
    miles: 0,
    route: ['independence'],
    wagons,
    vote: null,
    msgs: [],
    after: null,
    tickAt: null,
    delay: 0, // days the train is held up
    delayWhy: null,
    weather: 'warm',
    rain: 'none',
    wet: 0, // recent rain makes rivers deeper
    river: null,
    hunt: null,
    log: ['Your journey to Oregon begins in Independence, Missouri.'],
    finished: false,
    won: false,
    result: null,
    score: null,
  };
}
function blankCart() { return { oxen: 0, food: 0, clothing: 0, ammo: 0, wheel: 0, axle: 0, tongue: 0 }; }

// ---------- votes ----------
function openVote(state, topic, options, prompt) {
  state.vote = { topic, prompt, options, picks: {} };
}
function menuVote(state) {
  const stop = state.at ? STOPS[state.at] : null;
  const opts = [];
  if (stop && stop.kind === 'river' && !state.crossed) opts.push({ key: 'cross', label: 'Attempt to cross the river' });
  else opts.push({ key: 'go', label: 'Continue on the trail' });
  opts.push({ key: 'rest1', label: 'Stop to rest for a day' }, { key: 'rest3', label: 'Stop to rest for 3 days' });
  const anyAmmo = state.wagons.some((w) => w.ammo > 0 && living(w).length);
  opts.push({ key: 'hunt', label: 'Go hunting', disabled: anyAmmo ? null : 'No bullets' });
  for (const p of Object.keys(PACE)) if (p !== state.pace) opts.push({ key: `pace:${p}`, label: `Change the pace to ${p}` });
  if (state.opts.mode === 'family') {
    const w = state.wagons[0];
    for (const r of Object.keys(RATIONS)) if (r !== w.rations) opts.push({ key: `rations:${r}`, label: `Change food rations to ${r === 'bare' ? 'bare bones' : r}` });
  }
  openVote(state, 'menu', opts, 'What would you like to do?');
}

// Tally the votes once everyone has voted. Ties go to the first of the tied choices that the
// player highest in the turn order voted for.
function tally(state) {
  const v = state.vote;
  if (!v) return null;
  if (!state.order.every((p) => p in v.picks)) return null;
  const counts = {};
  for (const p of state.order) counts[v.picks[p]] = (counts[v.picks[p]] || 0) + 1;
  const best = Math.max(...Object.values(counts));
  const tied = Object.keys(counts).filter((k) => counts[k] === best);
  if (tied.length === 1) return tied[0];
  for (const p of state.order) if (tied.includes(v.picks[p])) return v.picks[p];
  return tied[0];
}

// ---------- weather & daily life ----------
const MONTH_TEMP = [22, 28, 40, 54, 64, 74, 84, 82, 70, 56, 40, 26];
function monthOf(day) { return new Date(Date.UTC(1848, 0, 1 + day)).getUTCMonth(); }
function inMountains(state) { return MOUNTAINS.has(state.at || state.from || '') || (state.next && MOUNTAINS.has(state.next) && state.next !== 'southpass'); }
function doWeather(state) {
  const m = monthOf(state.day);
  let t = MONTH_TEMP[m] + randInt(21) - 10 - (inMountains(state) ? 14 : 0);
  state.weather = t < 10 ? 'very cold' : t < 30 ? 'cold' : t < 50 ? 'cool' : t < 70 ? 'warm' : t < 90 ? 'hot' : 'very hot';
  const wetMonth = [0.1, 0.12, 0.2, 0.26, 0.26, 0.18, 0.1, 0.1, 0.12, 0.14, 0.14, 0.12][m];
  const r = rnd();
  state.rain = r < wetMonth * 0.3 ? 'heavy' : r < wetMonth ? 'light' : 'none';
  if (state.rain !== 'none' && t < 32) state.rain = state.rain === 'heavy' ? 'heavy snow' : 'snow';
  state.wet = Math.max(0, state.wet * 0.85 + (state.rain === 'heavy' ? 1 : state.rain === 'light' ? 0.4 : 0));
}

function dailyLife(state, w, moving, msgs) {
  const crew = living(w);
  if (!crew.length) return;
  const n = crew.length;
  const eat = n * RATIONS[w.rations].lb;
  const starving = w.food < eat;
  w.food = Math.max(0, w.food - eat);
  if (starving && !w.hungry) msgs.push(`${who(state, w)} ${state.opts.mode === 'train' ? 'has' : 'have'} run out of food!`);
  w.hungry = starving;
  let cost = RATIONS[w.rations].cost + (moving ? PACE[state.pace].cost : 0) + (starving ? 7 : 0);
  if (state.weather === 'very cold') cost += w.clothing < 2 * n ? 5 : 1;
  else if (state.weather === 'cold') cost += w.clothing < n ? 3 : 0;
  else if (state.weather === 'very hot') cost += 2;
  else if (state.weather === 'hot') cost += 1;
  if (state.rain === 'heavy snow' && moving) cost += 3;
  cost += crew.filter((p) => p.sick).length;
  w.health = Math.min(250, w.health * (moving ? 0.9 : 0.84) + cost);
  const lv = L(state);
  for (const p of crew) {
    if (p.sick) {
      const dies = Math.max(0, (w.health - 55) / 450) * lv.ill;
      if (rnd() < dies) { die(state, w, p, `of ${p.sick.what.replace(/^an? /, '')}`, msgs); continue; }
      p.sick.days -= 1;
      if (p.sick.days <= 0) { msgs.push(`${personName(state, p)} is feeling better.`); p.sick = null; }
    } else if (rnd() < (0.006 + w.health / 1700) * lv.ill) {
      p.sick = { what: pick(ILLNESSES), days: 7 + randInt(7) };
      msgs.push(`${personName(state, p)} has ${p.sick.what}.`);
    } else if (w.health >= 150 && rnd() < 0.03 * lv.ill) {
      die(state, w, p, starving ? 'of starvation' : 'of exhaustion', msgs);
    }
  }
  // Oxen need grass: winter and the high country are hard on them
  const m = monthOf(state.day);
  if (moving && w.oxen > 0 && (m >= 10 || m <= 1 || state.rain.includes('snow')) && rnd() < 0.02 * lv.events) {
    w.oxen -= 1;
    msgs.push(`One of ${whose(state, w)} oxen has died — there's too little grass.`);
  }
}
function who(state, w) { return state.opts.mode === 'family' ? 'You' : `${lead(state, w)}’s wagon`; }
function whose(state, w) { return state.opts.mode === 'family' ? 'your' : `${lead(state, w)}’s`; }

function die(state, w, p, how, msgs) {
  p.alive = false;
  p.sick = null;
  p.died = { day: state.day, how };
  msgs.push({ tomb: personName(state, p), text: `${personName(state, p)} has died ${how}.` });
  state.log.push(`✝ ${personName(state, p)} died ${how}.`);
  if (!living(w).length) msgs.push(`${state.opts.mode === 'family' ? 'Everyone in your party' : `Everyone in ${lead(state, w)}’s wagon`} has died.`);
}

// ---------- random events ----------
function randomEvent(state, moving, msgs) {
  const lv = L(state);
  const wagons = activeWagons(state);
  if (!wagons.length) return;
  if (rnd() > 0.16 * lv.events * (moving ? 1 : 0.4)) return;
  const w = pick(wagons);
  const m = monthOf(state.day);
  const p = pick(living(w));
  const W = who(state, w);
  const events = [
    [3, () => { // thief
      const item = pick(['food', 'ammo', 'clothing', 'oxen']);
      const n = item === 'food' ? Math.floor(w.food * (0.1 + rnd() * 0.2)) : item === 'oxen' ? Math.min(1, w.oxen) : Math.floor(w[item] * (0.15 + rnd() * 0.25));
      if (n <= 0) return false;
      w[item] -= n;
      msgs.push(`A thief comes during the night and steals ${itemText(item, n)}${state.opts.mode === 'train' ? ` from ${lead(state, w)}’s wagon` : ''}.`);
    }],
    [3, () => { // a broken part
      const part = pick(['wheel', 'axle', 'tongue']);
      if (rnd() < 0.35) { msgs.push(`A wagon ${part} broke${state.opts.mode === 'train' ? ` on ${lead(state, w)}’s wagon` : ''}, but you were able to repair it.`); state.delay = Math.max(state.delay, 1); state.delayWhy = 'repairing the wagon'; return; }
      if (w[part] > 0) { w[part] -= 1; msgs.push(`A wagon ${part} broke${state.opts.mode === 'train' ? ` on ${lead(state, w)}’s wagon` : ''}. You replace it with your spare.`); return; }
      const helper = state.wagons.find((o) => o !== w && living(o).length && o[part] > 0);
      if (helper) { helper[part] -= 1; msgs.push(`A wagon ${part} broke on ${lead(state, w)}’s wagon. ${lead(state, helper)}’s wagon gives them a spare.`); return; }
      w.broken = part;
      msgs.push(`A wagon ${part} broke${state.opts.mode === 'train' ? ` on ${lead(state, w)}’s wagon` : ''} and there's no spare. ${state.opts.mode === 'train' ? 'The train' : 'You'} must stop while you try to fix it.`);
    }],
    [2, () => { // ox
      if (w.oxen <= 0) return false;
      w.oxen -= 1;
      msgs.push(rnd() < 0.5 ? `One of ${whose(state, w)} oxen is injured and can't go on.` : `One of ${whose(state, w)} oxen wandered off and can't be found.`);
    }],
    [2, () => { if (!moving) return false; const d = 1 + randInt(4); state.delay = Math.max(state.delay, d); state.delayWhy = 'finding the trail'; msgs.push(`Lost the trail. ${plural(d, 'day', 'days')} lost.`); }],
    [2, () => { w.health += 18; msgs.push(`Bad water${state.opts.mode === 'train' ? ` makes ${lead(state, w)}’s family sick` : ''}. ${state.opts.mode === 'train' ? '' : 'Everyone feels ill.'}`.trim()); }],
    [1.5, () => { if (!moving) return false; state.delay = Math.max(state.delay, 1); state.delayWhy = 'the rough trail'; msgs.push(rnd() < 0.5 ? 'Heavy fog. Lose 1 day.' : 'Rough trail. Lose 1 day.'); }],
    [m >= 4 && m <= 8 && !inMountains(state) ? 2 : 0, () => { const lb = 20 + randInt(40); w.food = Math.min(MAX_FOOD, w.food + lb); msgs.push(`${W} found wild ${pick(['berries', 'plums', 'currants', 'onions'])}. +${lb} pounds of food.`); }],
    [1.5, () => { // abandoned wagon
      const item = pick(['food', 'clothing', 'ammo', 'wheel', 'axle', 'tongue']);
      const n = item === 'food' ? 30 + randInt(80) : item === 'ammo' ? 10 + randInt(30) : 1 + randInt(2);
      w[item] = Math.min(item === 'food' ? MAX_FOOD : 999, w[item] + n);
      msgs.push(`${W} found an abandoned wagon with ${itemText(item, n)} inside.`);
    }],
    [2, () => { // injury
      if (p.sick) return false;
      p.sick = { what: pick(INJURIES), days: 8 + randInt(8) };
      msgs.push(`${personName(state, p)} has ${p.sick.what}.`);
    }],
    [1, () => { // fire
      const item = pick(['food', 'clothing', 'ammo']);
      const n = Math.floor(w[item] * (0.1 + rnd() * 0.25));
      if (n <= 0) return false;
      w[item] -= n;
      msgs.push(`A fire in ${whose(state, w)} wagon! You lose ${itemText(item, n)}.`);
    }],
    [m >= 3 && m <= 7 && !inMountains(state) ? 1 : 0, () => { state.delay = Math.max(state.delay, 1); state.delayWhy = 'a storm'; msgs.push(pick(['A severe thunderstorm. Lose 1 day.', 'Hail storm! Lose 1 day.'])); }],
    [state.weather.includes('cold') && inMountains(state) ? 2 : 0, () => { const d = 1 + randInt(3); state.delay = Math.max(state.delay, d); state.delayWhy = 'a blizzard'; for (const o of activeWagons(state)) o.health += 8; msgs.push(`Blizzard! ${plural(d, 'day', 'days')} lost.`); }],
    [1, () => { const lb = 40 + randInt(60); w.food = Math.min(MAX_FOOD, w.food + lb); msgs.push(`Some friendly travelers share their supper with ${state.opts.mode === 'train' ? `${lead(state, w)}’s family` : 'you'}. +${lb} pounds of food.`); }],
  ];
  for (let tries = 0; tries < 4; tries++) {
    const total = events.reduce((s, e) => s + e[0], 0);
    let r = rnd() * total;
    const e = events.find((x) => (r -= x[0]) < 0) || events[0];
    if (e[1]() !== false) return;
  }
}

// ---------- moving along the trail ----------
function wagonSpeed(state, w) {
  let s = PACE[state.pace].miles;
  s *= w.oxen <= 0 ? 0.2 : Math.min(1, 0.35 + w.oxen * 0.11); // 6 oxen = full speed
  if (w.health >= 105) s *= 0.85;
  return s;
}
function oneDay(state, moving) {
  const msgs = [];
  state.day += 1;
  doWeather(state);
  let miles = 0;
  if (moving) {
    const broken = state.wagons.find((w) => w.broken && living(w).length);
    if (broken) {
      if (rnd() < 0.4) { msgs.push(`${state.opts.mode === 'train' ? `${lead(state, broken)}’s` : 'Your'} wagon ${broken.broken} is fixed.`); broken.broken = null; }
      moving = false;
    } else if (state.delay > 0) {
      state.delay -= 1;
      moving = false;
    }
  }
  if (moving) {
    const speeds = activeWagons(state).map((w) => wagonSpeed(state, w));
    let s = speeds.length ? Math.min(...speeds) : 0;
    if (inMountains(state)) s *= 0.8;
    if (state.rain.includes('snow')) s *= 0.5;
    else if (state.rain === 'heavy') s *= 0.8;
    miles = Math.max(1, Math.round(s * (0.9 + rnd() * 0.2)));
    miles = Math.min(miles, state.toNext);
    state.toNext -= miles;
    state.miles += miles;
  }
  for (const w of state.wagons) dailyLife(state, w, moving, msgs);
  randomEvent(state, moving, msgs);
  return { msgs, miles, moved: moving };
}

function depart(state, idx = 0) {
  const from = state.at;
  const r = ROUTES[from][idx];
  state.from = from;
  state.next = r[0];
  state.legMiles = r[1];
  state.toNext = r[1];
  state.at = null;
  state.crossed = false;
  state.via = from === 'dalles' ? (idx === 0 ? 'river' : 'barlow') : null;
  state.log.push(`🐂 The ${state.opts.mode === 'train' ? 'wagon train' : 'wagon'} leaves ${STOPS[from].name}.`);
}
function startTravel(state) {
  state.phase = 'travel';
  state.vote = null;
  state.tickAt = Date.now() + DAY_MS();
}

function showMsgs(state, msgs, after, title) {
  if (!msgs.length) return enter(state, after);
  state.msgs = msgs.map((m) => (typeof m === 'string' ? { text: m } : m));
  if (title) state.msgs[0].title = title;
  state.after = after;
  state.phase = 'event';
  state.vote = null;
  for (const m of state.msgs) if (m.text && !m.tomb && !/^(The|You are now)/.test(m.text)) state.log.push(m.text);
  if (state.log.length > 60) state.log.splice(0, state.log.length - 60);
}
function enter(state, phase) {
  state.msgs = [];
  if (checkEnd(state)) return;
  if (phase === 'travel') return startTravel(state);
  if (phase === 'menu') { state.phase = 'menu'; menuVote(state); return; }
  if (phase === 'finish') return finish(state, true);
  if (phase === 'river') return riverVote(state);
  state.phase = phase;
}

function travelTick(state) {
  const { msgs } = oneDay(state, true);
  let arrived = false;
  if (state.toNext <= 0) {
    arrived = true;
    state.at = state.next;
    state.next = null;
    state.route.push(state.at);
    const stop = STOPS[state.at];
    if (stop.kind === 'end') {
      state.log.push(`🏁 Arrived in ${stop.name}!`);
      return showMsgs(state, [...msgs, { arrive: state.at, text: 'You have finally arrived at the Willamette Valley!' }], 'finish');
    }
    state.log.push(`📍 Reached ${stop.name}.`);
    msgs.unshift({ arrive: state.at, text: `You are now at ${stop.name}.` });
    if (stop.kind === 'river') setupRiver(state);
  }
  if (checkEnd(state)) return;
  if (msgs.length) return showMsgs(state, msgs, arrived ? 'menu' : 'travel');
  state.tickAt = Date.now() + DAY_MS();
}

// ---------- rivers ----------
function setupRiver(state) {
  const r = STOPS[state.at].river;
  const depth = Math.round((r.depth[0] + rnd() * (r.depth[1] - r.depth[0]) + state.wet * 0.8) * 10) / 10;
  const width = Math.round(r.width[0] + rnd() * (r.width[1] - r.width[0]));
  state.river = { depth, width, ferry: r.ferry, guide: !!r.guide, picks: {} };
}
function riverOptions(state, w) {
  const R = state.river;
  const o = [
    { key: 'ford', label: 'Attempt to ford the river', disabled: null },
    { key: 'caulk', label: 'Caulk the wagon and float it across', disabled: R.depth < 1.5 ? 'Too shallow to float' : null },
  ];
  if (R.ferry) o.push({ key: 'ferry', label: `Take a ferry across ($${R.ferry})`, disabled: w && w.money < R.ferry ? 'Not enough money' : null });
  if (R.guide) o.push({ key: 'guide', label: 'Hire a guide (3 sets of clothing)', disabled: w && w.clothing < 3 ? 'Not enough clothing' : null });
  o.push({ key: 'wait', label: 'Wait to see if conditions improve' });
  return o;
}
function riverVote(state) {
  state.phase = 'river';
  if (state.opts.mode === 'family') openVote(state, 'river', riverOptions(state, state.wagons[0]), 'What would you like to do?');
  else { state.vote = null; state.river.picks = {}; }
}

function crossWagon(state, w, method, msgs, helpers) {
  const R = state.river;
  const lv = L(state);
  const W = state.opts.mode === 'family' ? 'You' : `${lead(state, w)}’s wagon`;
  let tip = 0;
  if (method === 'ferry') { w.money -= R.ferry; tip = 0.02; }
  else if (method === 'guide') { w.clothing -= 3; tip = 0.04; }
  else if (method === 'caulk') tip = 0.09 + R.width / 6000 + (R.depth > 6 ? 0.04 : 0);
  else { // ford
    if (R.depth <= 2.5) { if (rnd() < 0.2) { msgs.push(`${W} had a muddy crossing, but made it.`); return true; } msgs.push(`${W} forded the river safely.`); return true; }
    if (R.depth <= 3) { msgs.push(`${W} made it across, but some supplies got wet.`); state.delay = Math.max(state.delay, 1); state.delayWhy = 'drying out supplies'; return true; }
    tip = 0.55 + (R.depth - 3) * 0.08;
  }
  if (rnd() >= tip * (method === 'ford' ? 1 : lv.river)) {
    msgs.push({ ferry: 'ferry' === method, text: method === 'ferry' ? `${W} took the ferry across safely.` : method === 'guide' ? `The guide helped ${state.opts.mode === 'family' ? 'you' : lead(state, w)} across safely.` : `${W} floated across safely.` });
    return true;
  }
  // Trouble!
  const lost = [];
  for (const item of ['food', 'clothing', 'ammo', 'oxen', 'wheel', 'axle', 'tongue']) {
    const n = Math.floor(w[item] * (0.15 + rnd() * 0.35));
    if (n > 0) { w[item] -= n; lost.push([item, n]); }
  }
  msgs.push({ river: true, text: method === 'ford' ? `The river was too deep! ${W} ${state.opts.mode === 'family' ? 'were' : 'was'} swamped.` : `${W} tipped over in the current!` });
  if (lost.length) msgs.push(`Lost: ${lost.map(([i, n]) => itemText(i, n)).join(', ')}.`);
  const crew = living(w);
  if (crew.length && rnd() < 0.3 * lv.river) die(state, w, pick(crew), 'by drowning', msgs);
  // In a wagon train, the others help pull things out of the water
  if (helpers.length && lost.length) {
    const h = pick(helpers);
    for (const [item, n] of lost) w[item] += Math.floor(n / 2);
    msgs.push(`${lead(state, h)}’s family wade in and help save about half of what was lost.`);
  }
  return false;
}
function resolveRiver(state, choices) {
  const msgs = [];
  const waits = Object.values(choices).filter((c) => c === 'wait').length;
  if (waits * 2 > Object.values(choices).filter((c) => c !== 'auto').length) {
    const { msgs: day } = oneDay(state, false);
    const R = state.river;
    const before = R.depth;
    R.depth = Math.max(1, Math.round((R.depth + (state.rain === 'heavy' ? 0.8 : state.rain === 'light' ? 0.2 : -0.3 - rnd() * 0.3)) * 10) / 10);
    msgs.push(`You camp near the river for a day. The river is now ${R.depth} feet deep${R.depth < before ? ' — a little lower' : R.depth > before ? ' — it rose' : ''}.`, ...day);
    if (checkEnd(state)) return;
    return showMsgs(state, msgs, 'river');
  }
  let wait = 0;
  const safe = [];
  const order = Object.entries(choices).map(([id, c]) => [state.wagons.find((w) => w.id === id), c]).filter(([w]) => living(w).length);
  // The ferry and guide wagons go first so they can help the others
  order.sort((a, b) => (['ferry', 'guide'].includes(b[1]) ? 1 : 0) - (['ferry', 'guide'].includes(a[1]) ? 1 : 0));
  for (const [w, c0] of order) {
    let c = c0;
    if (c === 'wait' || c === 'auto') c = state.river.depth <= 2.5 ? 'ford' : state.river.ferry && w.money >= state.river.ferry ? 'ferry' : state.river.depth >= 1.5 ? 'caulk' : 'ford';
    if (c === 'ferry') wait = Math.max(wait, 1 + randInt(4));
    if (crossWagon(state, w, c, msgs, state.opts.mode === 'train' ? safe : [])) safe.push(w);
  }
  if (wait) msgs.unshift(`You had to wait ${plural(wait, 'day', 'days')} for the ferry.`);
  for (let d = 0; d < Math.max(1, wait); d++) msgs.push(...oneDay(state, false).msgs);
  state.crossed = true;
  state.log.push(`🌊 Crossed the ${STOPS[state.at].name.replace(/ crossing$/, '')}.`);
  state.river = null;
  if (checkEnd(state)) return;
  depart(state, 0);
  showMsgs(state, msgs, 'travel');
}

// ---------- the Columbia River and the end ----------
function floatColumbia(state) {
  const msgs = [];
  const lv = L(state);
  msgs.push({ river: true, text: 'You build rafts and float your wagons down the Columbia River. It takes about two days.' });
  for (let d = 0; d < 2; d++) msgs.push(...oneDay(state, false).msgs);
  for (const w of activeWagons(state)) {
    const W = state.opts.mode === 'family' ? 'You' : `${lead(state, w)}’s raft`;
    const r = rnd();
    if (r < 0.12 * lv.river) {
      msgs.push(`${W} hit a rock in the rapids!`);
      for (const item of ['food', 'clothing', 'ammo', 'oxen']) w[item] = Math.floor(w[item] * 0.6);
      const crew = living(w);
      if (crew.length && rnd() < 0.4) die(state, w, pick(crew), 'by drowning', msgs);
    } else if (r < 0.3 * lv.river) msgs.push(`${W} got caught in a whirlpool, but made it through.`);
    else msgs.push(`${W} made it down the river safely.`);
  }
  state.miles += state.legMiles;
  state.at = 'willamette';
  state.next = null;
  state.route.push('willamette');
  msgs.push({ arrive: 'willamette', text: 'You have finally arrived at the Willamette Valley!' });
  showMsgs(state, msgs, 'finish');
}

function payBarlow(state) {
  const wagons = activeWagons(state);
  const need = wagons.length * BARLOW_TOLL;
  const have = wagons.reduce((s, w) => s + w.money, 0);
  if (have <= need) return false; // you need more than the toll
  // Everyone pays their own toll; richer wagons cover anyone who can't
  let short = 0;
  for (const w of wagons) { const p = Math.min(w.money, BARLOW_TOLL); w.money -= p; short += BARLOW_TOLL - p; }
  for (const w of [...wagons].sort((a, b) => b.money - a.money)) { const p = Math.min(w.money, short); w.money -= p; short -= p; }
  return true;
}

function checkEnd(state) {
  if (state.finished) return true;
  if (!activeWagons(state).length) { finish(state, false, 'Everyone in your party has died. The trail to Oregon was too hard this time.'); return true; }
  if (state.day > 366 + 45) { finish(state, false, 'Winter has closed the mountain passes. Your party could not reach Oregon this year.'); return true; }
  return false;
}
function finish(state, won, text) {
  state.finished = true;
  state.won = won;
  state.phase = 'finished';
  state.vote = null;
  state.tickAt = null;
  state.hunt = null;
  if (won) {
    const PTS = { good: 500, fair: 400, poor: 300, 'very poor': 200 };
    state.score = state.wagons.map((w) => {
      const alive = living(w).length;
      if (!alive) return { id: w.id, owners: w.owners, points: 0, alive: 0 };
      const base = alive * PTS[healthWord(w.health)] + 50 + w.oxen * 4 + (w.wheel + w.axle + w.tongue) * 2 + w.clothing * 2 + Math.floor(w.ammo / 50) + Math.floor(w.food / 25) + Math.floor(w.money / 5);
      const mult = (OCCUPATIONS[w.occ] || OCCUPATIONS.banker).bonus;
      return { id: w.id, owners: w.owners, alive, health: healthWord(w.health), base, mult, points: base * mult };
    });
    state.total = state.score.reduce((s, x) => s + x.points, 0);
    const survivors = state.wagons.reduce((s, w) => s + living(w).length, 0);
    state.result = text || `You made it to Oregon with ${plural(survivors, 'person', 'people')} still alive! Team score: ${state.total.toLocaleString('en-US')}.`;
  } else state.result = text;
  state.winners = won ? [...state.order] : [];
  state.log.push(won ? `🏆 ${state.result}` : `☠️ ${state.result}`);
}

// ---------- hunting ----------
function startHunt(state) {
  const plains = state.route.indexOf('laramie') < 0;
  const pool = plains ? ['bison', 'bison', 'deer', 'deer', 'rabbit', 'rabbit', 'squirrel'] : ['deer', 'elk', 'bear', 'rabbit', 'squirrel', 'rabbit', 'deer'];
  const ms = HUNT_MS();
  const animals = [];
  const count = 12 + randInt(5);
  for (let i = 0; i < count; i++) {
    const kind = pick(pool);
    animals.push({ id: i, kind, y: 78 + randInt(80), dir: rnd() < 0.5 ? 1 : -1, speed: ANIMALS[kind].speed * (0.85 + rnd() * 0.3), t0: Math.round((i / count) * (ms - 5000) + rnd() * 1500), dead: null });
  }
  const now = Date.now();
  state.hunt = { startAt: now + 2500, endAt: now + 2500 + ms, animals, shots: [], kills: {}, done: {}, plains };
  state.phase = 'hunt';
  state.vote = null;
}
// Where an animal is (x in the 280-wide field) at a moment, or null when it's off the field
function animalX(a, t) {
  const s = (t - a.t0) / 1000;
  if (s < 0) return null;
  const x = a.dir > 0 ? -24 + a.speed * s : HUNT_W + 24 - a.speed * s;
  return x < -30 || x > HUNT_W + 30 ? null : x;
}
function huntAmmo(state, pid) { const w = wagonOf(state, pid); return w ? w.ammo : 0; }
function endHunt(state) {
  const H = state.hunt;
  const msgs = [];
  const hunters = state.order.length;
  if (state.opts.mode === 'family') {
    const w = state.wagons[0];
    const shot = Object.values(H.kills).reduce((s, x) => s + x, 0);
    const carry = Math.min(shot, 100 * hunters, MAX_FOOD - w.food);
    w.food += Math.max(0, carry);
    msgs.push({ hunt: true, text: shot ? `From this hunt you shot ${shot} pounds of meat${carry < shot ? `, but you were only able to carry ${carry} pounds back to the wagon` : ''}.` : 'You didn’t get anything this time.' });
  } else {
    for (const w of activeWagons(state)) {
      const shot = w.owners.reduce((s, p) => s + (H.kills[p] || 0), 0);
      const carry = Math.min(shot, 100 * w.owners.length, MAX_FOOD - w.food);
      w.food += Math.max(0, carry);
      msgs.push(`${lead(state, w)} shot ${shot} pounds of meat${carry < shot ? ` and carried ${carry} back` : ''}.`);
    }
    const shared = Object.values(H.kills).reduce((s, x) => s + x, 0);
    msgs[0] = { hunt: true, text: msgs[0] };
    if (!shared) msgs.splice(0, msgs.length, { hunt: true, text: 'Nobody got anything this time.' });
  }
  if (H.plains && Object.values(H.kills).reduce((s, x) => s + x, 0) >= 350) msgs.push('There were plenty of bison on the plains this year.');
  state.hunt = null;
  msgs.push(...oneDay(state, false).msgs);
  state.log.push('🏹 The hunting party returns.');
  showMsgs(state, msgs, 'menu');
}

// ---------- the store ----------
// oxen are sold by the yoke (2 oxen) at $40, so $20 an ox; ammo by the box of 20 at $2
function priceOf(item) { return item === 'oxen' ? PRICES.oxen / 2 : item === 'ammo' ? PRICES.ammo / 20 : PRICES[item]; }
function costOf(cart, mult = 1) { return Math.round(ITEMS.reduce((s, i) => s + (cart[i] || 0) * priceOf(i), 0) * mult * 100) / 100; }
function suggestCart(w) {
  const n = living(w).length;
  const plan = { oxen: 6, food: 200 * n, clothing: 2 * n, ammo: 200, wheel: 1, axle: 1, tongue: 1 };
  // Scale down to fit the money, keeping oxen first
  const cart = blankCart();
  cart.oxen = 6;
  let left = w.money - costOf(cart) - 20;
  for (const [i, q] of [['food', plan.food], ['clothing', plan.clothing], ['ammo', plan.ammo], ['wheel', 1], ['axle', 1], ['tongue', 1]]) {
    const step = i === 'ammo' ? 20 : 1;
    let k = Math.min(q, Math.floor(left / priceOf(i) / step) * step);
    if (i === 'food' && w.money > 1000) k = Math.min(MAX_FOOD, plan.food + 300);
    k = Math.max(0, Math.min(k, Math.floor(left / priceOf(i) / step) * step));
    cart[i] = k;
    left -= k * priceOf(i);
  }
  if (w.money > 1000) { cart.oxen = 8; cart.ammo = 400; cart.clothing = 3 * n; cart.wheel = cart.axle = cart.tongue = 2; }
  while (costOf(cart) > w.money && cart.food > 0) cart.food -= 10;
  return cart;
}
const LIMITS = { oxen: 20, food: MAX_FOOD, clothing: 99, ammo: 2000, wheel: 3, axle: 3, tongue: 3 };

function finishSetup(state) {
  const picks = state.order.map((p) => state.setup[p]);
  const count = (k) => { const c = {}; for (const x of picks) c[x[k]] = (c[x[k]] || 0) + 1; const best = Math.max(...Object.values(c)); return picks.map((x) => x[k]).find((v) => c[v] === best); };
  const month = count('month');
  state.day = state.startDay = START_DAY[month];
  const lv = L(state);
  for (const w of state.wagons) {
    w.occ = state.opts.mode === 'family' ? count('occ') : w.owners.length ? state.setup[w.owners[0]].occ : 'farmer';
    w.money = Math.round(OCCUPATIONS[w.occ].money * lv.money);
    if (!w.owners.length) { w.cart = suggestCart(w); w.ready = true; }
  }
  state.phase = 'store';
  state.log.push(`You set out in ${MONTHS[monthOf(state.day)]} 1848.`);
}

function leaveIndependence(state) {
  for (const w of state.wagons) {
    const cost = costOf(w.cart);
    w.money = Math.round((w.money - cost) * 100) / 100;
    for (const i of ITEMS) w[i] += w.cart[i];
    w.cart = blankCart();
    w.ready = false;
  }
  depart(state, 0);
  doWeather(state);
  showMsgs(state, [{ arrive: 'independence', text: 'You are now at Independence, Missouri. The trail begins!' }], 'travel');
}

// ---------- fort shopping, trading, sharing ----------
function fortMult(state) { const s = state.at && STOPS[state.at]; return s && (s.kind === 'fort') ? s.price : s && s.kind === 'town' ? 1 : null; }
const TRADES = [['oxen', 1], ['clothing', 2], ['ammo', 40], ['wheel', 1], ['axle', 1], ['tongue', 1], ['food', 100]];
function makeOffer(w) {
  const want = pick(TRADES);
  let give = pick(TRADES);
  while (give[0] === want[0]) give = pick(TRADES);
  return { want: { item: want[0], qty: want[1] }, give: { item: give[0], qty: give[1] } };
}

// ---------- actions ----------
function handle(state, pid, action) {
  if (!state.order.includes(pid)) return { error: "You're not in this game." };
  const a = action || {};
  if (state.finished) return { error: 'The journey is over.' };
  const w = wagonOf(state, pid);
  switch (a.type) {
    case 'setup': {
      if (state.phase !== 'setup') return { error: 'Not now.' };
      const s = { ...(state.setup[pid] || {}) };
      if (a.month) { if (!has(START_DAY, a.month)) return { error: 'Pick a month from March to July.' }; s.month = a.month; }
      if (a.occ) { if (!has(OCCUPATIONS, a.occ)) return { error: 'Pick an occupation.' }; s.occ = a.occ; }
      state.setup[pid] = s;
      if (state.order.every((p) => state.setup[p] && state.setup[p].month && state.setup[p].occ)) finishSetup(state);
      return { ok: true };
    }
    case 'cart': {
      if (state.phase !== 'store') return { error: 'The store is closed.' };
      if (!ITEMS.includes(a.item)) return { error: 'They don’t sell that.' };
      let q = Math.max(0, Math.min(LIMITS[a.item], Math.floor(Number(a.qty) || 0)));
      const next = { ...w.cart, [a.item]: q };
      if (costOf(next) > w.money) return { error: `You only have $${w.money.toFixed(2)}.` };
      w.cart = next;
      w.ready = false;
      w.readyBy = {};
      return { ok: true };
    }
    case 'suggest': {
      if (state.phase !== 'store') return { error: 'The store is closed.' };
      w.cart = suggestCart(w);
      w.ready = false;
      w.readyBy = {};
      return { ok: true };
    }
    case 'ready': {
      if (state.phase !== 'store') return { error: 'Not now.' };
      if (a.on !== false && w.cart.oxen < 2) return { error: 'You need oxen to pull your wagon! Buy at least one yoke (2 oxen).' };
      if (state.opts.mode === 'family') { w.readyBy = { ...(w.readyBy || {}), [pid]: a.on !== false }; w.ready = state.order.every((p) => w.readyBy[p]); }
      else w.ready = a.on !== false;
      if (state.wagons.every((x) => x.ready)) leaveIndependence(state);
      return { ok: true };
    }
    case 'stop': {
      if (state.phase !== 'travel') return { error: 'The wagons aren’t moving.' };
      state.log.push(`✋ ${nameOf(state, pid)} stopped the ${state.opts.mode === 'train' ? 'wagon train' : 'wagon'}.`);
      state.phase = 'menu';
      state.tickAt = null;
      menuVote(state);
      return { ok: true };
    }
    case 'continue': {
      if (state.phase !== 'event') return { error: 'Nothing to continue.' };
      if (a.n != null && a.n !== state.msgs.length) return { ok: true, quiet: true }; // someone else already pressed it
      state.msgs.shift();
      if (!state.msgs.length) enter(state, state.after || 'menu');
      return { ok: true };
    }
    case 'vote': {
      const v = state.vote;
      if (!v) return { error: 'Nothing to vote on right now.' };
      const opt = v.options.find((o) => o.key === a.key);
      if (!opt) return { error: 'That isn’t one of the choices.' };
      if (opt.disabled) return { error: opt.disabled };
      v.picks[pid] = a.key;
      const winner = tally(state);
      if (winner) applyVote(state, v.topic, winner);
      return { ok: true };
    }
    case 'cross': { // wagon train: each wagon picks how to cross
      if (state.phase !== 'river' || state.opts.mode !== 'train') return { error: 'Not now.' };
      const opt = riverOptions(state, w).find((o) => o.key === a.key);
      if (!opt) return { error: 'That isn’t one of the choices.' };
      if (opt.disabled) return { error: opt.disabled };
      if (!living(w).length) return { error: 'Your wagon is gone.' };
      state.river.picks[w.id] = a.key;
      const need = activeWagons(state).filter((x) => x.owners.length);
      if (need.every((x) => state.river.picks[x.id])) resolveRiver(state, Object.fromEntries(activeWagons(state).map((x) => [x.id, state.river.picks[x.id] || 'auto'])));
      return { ok: true };
    }
    case 'rations': {
      if (state.opts.mode !== 'train') return { error: 'Vote to change the rations.' };
      if (!has(RATIONS, a.level)) return { error: 'Pick filling, meager or bare bones.' };
      w.rations = a.level;
      return { ok: true };
    }
    case 'buy': {
      const mult = fortMult(state);
      if (state.phase !== 'menu' || !mult) return { error: 'There’s no store here.' };
      if (!ITEMS.includes(a.item)) return { error: 'They don’t sell that.' };
      const q = Math.max(1, Math.floor(Number(a.qty) || 0));
      const cost = Math.round(priceOf(a.item) * q * mult * 100) / 100;
      if (cost > w.money) return { error: `That costs $${cost.toFixed(2)} and you have $${w.money.toFixed(2)}.` };
      if (a.item === 'food' && w.food + q > MAX_FOOD) return { error: `Your wagon can only hold ${MAX_FOOD} pounds of food.` };
      if (['wheel', 'axle', 'tongue'].includes(a.item) && w[a.item] + q > 3) return { error: 'Your wagon can only carry 3 of each spare part.' };
      w.money = Math.round((w.money - cost) * 100) / 100;
      w[a.item] += q;
      state.log.push(`🛒 ${nameOf(state, pid)} bought ${itemText(a.item, q)} for $${cost.toFixed(2)}.`);
      return { ok: true };
    }
    case 'trade': {
      if (state.phase !== 'menu') return { error: 'Stop the wagons first.' };
      if (w.offer && w.offer.day === state.day) return { error: 'Nobody else wants to trade today.' };
      w.offer = { ...makeOffer(w), day: state.day, by: pid };
      return { ok: true };
    }
    case 'tradeAnswer': {
      const o = w.offer;
      if (!o || o.done) return { error: 'No trade on the table.' };
      if (!a.yes) { o.done = 'no'; return { ok: true }; }
      if (w[o.want.item] < o.want.qty) return { error: `You don’t have ${itemText(o.want.item, o.want.qty)}.` };
      w[o.want.item] -= o.want.qty;
      w[o.give.item] = Math.min(o.give.item === 'food' ? MAX_FOOD : 9999, w[o.give.item] + o.give.qty);
      o.done = 'yes';
      state.log.push(`🤝 ${nameOf(state, pid)} traded ${itemText(o.want.item, o.want.qty)} for ${itemText(o.give.item, o.give.qty)}.`);
      return { ok: true };
    }
    case 'give': {
      if (state.opts.mode !== 'train') return { error: 'Everyone shares one wagon.' };
      if (['travel', 'hunt'].includes(state.phase)) return { error: 'Stop the wagons first.' };
      const to = state.wagons.find((x) => x.id === a.to);
      if (!to || to === w) return { error: 'Pick another wagon.' };
      if (!living(to).length) return { error: 'Nobody is left in that wagon.' };
      if (!ITEMS.includes(a.item) && a.item !== 'money') return { error: 'You can’t give that.' };
      const q = a.item === 'money' ? Math.max(1, Math.floor(Number(a.qty) || 0)) : Math.max(1, Math.floor(Number(a.qty) || 0));
      if (w[a.item] < q) return { error: 'You don’t have that much.' };
      if (a.item === 'food' && to.food + q > MAX_FOOD) return { error: 'Their wagon is full.' };
      w[a.item] -= q;
      to[a.item] += q;
      state.log.push(`🎁 ${nameOf(state, pid)} gave ${a.item === 'money' ? `$${q}` : itemText(a.item, q)} to ${lead(state, to)}’s wagon.`);
      return { ok: true };
    }
    case 'shoot': {
      const H = state.hunt;
      if (state.phase !== 'hunt' || !H) return { error: 'You’re not hunting.' };
      const now = Date.now();
      if (now < H.startAt) return { ok: true, quiet: true };
      if (H.done[pid]) return { error: 'You’ve gone back to the wagon.' };
      if (w.ammo <= 0) return { error: 'You’re out of bullets!' };
      w.ammo -= 1;
      const shot = { by: pid, x: Math.max(0, Math.min(HUNT_W, Number(a.x) || 0)), y: Math.max(0, Math.min(192, Number(a.y) || 0)), at: now - H.startAt, hit: null };
      if (a.animal != null) {
        const an = H.animals.find((x) => x.id === Number(a.animal));
        const t = now - H.startAt;
        if (an && !an.dead && (animalX(an, t) != null || animalX(an, t - 800) != null)) {
          an.dead = { by: pid, x: animalX(an, t) ?? animalX(an, t - 800), at: t };
          H.kills[pid] = (H.kills[pid] || 0) + ANIMALS[an.kind].lb;
          shot.hit = an.id;
        }
      }
      H.shots.push(shot);
      if (H.shots.length > 16) H.shots.shift();
      if (state.order.every((p) => H.done[p] || huntAmmo(state, p) <= 0)) endHunt(state);
      return { ok: true };
    }
    case 'wait': { // a bot hunter watching for animals
      if (state.phase !== 'hunt') return { error: 'Nothing to wait for.' };
      return { ok: true };
    }
    case 'huntDone': {
      if (state.phase !== 'hunt') return { error: 'You’re not hunting.' };
      state.hunt.done[pid] = true;
      if (state.order.every((p) => state.hunt.done[p] || huntAmmo(state, p) <= 0)) endHunt(state);
      return { ok: true };
    }
    default:
      return { error: 'Unknown action.' };
  }
}

function applyVote(state, topic, key) {
  if (topic === 'menu') {
    if (key === 'go') {
      if (!state.at) return startTravel(state); // stopped along the trail
      const routes = ROUTES[state.at];
      if (routes.length > 1) {
        const opts = routes.map((r, i) => ({ key: `route${i}`, label: r[2] }));
        if (state.at === 'dalles') {
          const wagons = activeWagons(state);
          const have = wagons.reduce((s, x) => s + x.money, 0);
          opts[1].label = `Take the Barlow Toll Road ($${BARLOW_TOLL}${wagons.length > 1 ? ' a wagon' : ''})`;
          if (have <= wagons.length * BARLOW_TOLL) opts[1].disabled = 'Not enough money';
        }
        state.phase = 'fork';
        openVote(state, 'fork', opts, state.at === 'dalles' ? 'The trail divides here. How will you finish the journey?' : 'The trail divides here. Which way will you go?');
        return;
      }
      depart(state, 0);
      return startTravel(state);
    }
    if (key === 'cross') return riverVote(state);
    if (key === 'rest1' || key === 'rest3') {
      const n = key === 'rest1' ? 1 : 3;
      const msgs = [];
      for (let d = 0; d < n; d++) { const r = oneDay(state, false); msgs.push(...r.msgs); if (checkEnd(state)) return; }
      msgs.unshift(`You rest for ${plural(n, 'day', 'days')}.`);
      state.log.push(`⛺ Rested ${plural(n, 'day', 'days')}.`);
      return showMsgs(state, msgs, 'menu');
    }
    if (key === 'hunt') return startHunt(state);
    if (key.startsWith('pace:')) { state.pace = key.slice(5); state.log.push(`🐂 Pace set to ${state.pace}.`); return menuVote(state); }
    if (key.startsWith('rations:')) { state.wagons[0].rations = key.slice(8); state.log.push(`🍞 Rations set to ${state.wagons[0].rations === 'bare' ? 'bare bones' : state.wagons[0].rations}.`); return menuVote(state); }
  }
  if (topic === 'fork') {
    const idx = Number(key.slice(5));
    if (state.at === 'dalles') {
      if (idx === 1) {
        if (!payBarlow(state)) { menuVote(state); state.phase = 'menu'; return; }
        state.log.push('💰 Paid the Barlow Road toll.');
        depart(state, 1);
        state.next = 'willamette';
        return startTravel(state);
      }
      return floatColumbia(state);
    }
    depart(state, idx);
    return startTravel(state);
  }
  if (topic === 'river') {
    return resolveRiver(state, { [state.wagons[0].id]: key });
  }
}

// ---------- timers ----------
function deadline(state) {
  if (state.finished) return null;
  if (state.phase === 'travel') return state.tickAt;
  if (state.phase === 'hunt' && state.hunt) return state.hunt.endAt;
  return null;
}
function timeout(state) {
  if (state.phase === 'travel') return travelTick(state);
  if (state.phase === 'hunt') return endHunt(state);
}
function resetClock(state) {
  if (state.phase === 'travel') state.tickAt = Date.now() + DAY_MS();
  if (state.phase === 'hunt' && state.hunt) { const now = Date.now(); const shift = now + 2000 - state.hunt.startAt; state.hunt.startAt += shift; state.hunt.endAt += shift; }
}
function waiting(state) {
  if (state.finished) return [];
  if (state.vote) return state.order.filter((p) => !(p in state.vote.picks));
  if (state.phase === 'setup') return state.order.filter((p) => !(state.setup[p] && state.setup[p].month && state.setup[p].occ));
  if (state.phase === 'store') return state.order.filter((p) => { const w = wagonOf(state, p); return w && !(state.opts.mode === 'family' ? (w.readyBy || {})[p] : w.ready); });
  if (state.phase === 'river' && state.opts.mode === 'train') return state.order.filter((p) => { const w = wagonOf(state, p); return w && living(w).length && !state.river.picks[w.id]; });
  return [];
}

function removePlayer(state, pid) {
  if (!state.order.includes(pid)) return;
  state.order = state.order.filter((p) => p !== pid);
  delete state.setup[pid];
  if (!state.order.length) { state.finished = true; state.aborted = true; state.winners = []; state.phase = 'finished'; return; }
  const w = state.wagons.find((x) => x.owners.includes(pid));
  if (w) {
    w.owners = w.owners.filter((p) => p !== pid);
    for (const p of w.people) if (p.pid === pid) { p.name = nameOf(state, pid); p.pid = null; }
    if (!w.owners.length) w.label = nameOf(state, pid); // their wagon rolls on with the train
    if (w.readyBy) { delete w.readyBy[pid]; w.ready = w.owners.every((p) => w.readyBy[p]); }
    if (state.opts.mode === 'train' && !w.owners.length && state.phase === 'store') { w.cart = suggestCart(w); w.ready = true; }
    if (state.phase === 'store' && state.wagons.every((x) => x.ready)) leaveIndependence(state);
  }
  if (state.phase === 'river' && state.opts.mode === 'train') {
    const need = activeWagons(state).filter((x) => x.owners.length);
    if (need.every((x) => state.river.picks[x.id])) resolveRiver(state, Object.fromEntries(activeWagons(state).map((x) => [x.id, state.river.picks[x.id] || 'auto'])));
  }
  if (state.vote) { delete state.vote.picks[pid]; const t = tally(state); if (t) applyVote(state, state.vote.topic, t); }
  if (state.phase === 'setup' && state.order.every((p) => state.setup[p] && state.setup[p].month && state.setup[p].occ)) finishSetup(state);
}

// ---------- what players see ----------
function wagonView(state, w) {
  return {
    id: w.id,
    owners: w.owners,
    occ: w.occ,
    money: w.money,
    health: healthWord(w.health),
    healthN: Math.round(w.health),
    rations: w.rations,
    food: Math.floor(w.food),
    oxen: w.oxen, clothing: w.clothing, ammo: w.ammo, wheel: w.wheel, axle: w.axle, tongue: w.tongue,
    cart: w.cart,
    cartCost: costOf(w.cart),
    ready: w.ready,
    readyBy: w.readyBy || null,
    broken: w.broken,
    offer: w.offer && w.offer.day === state.day ? w.offer : null,
    people: w.people.map((p) => ({ name: personName(state, p), pid: p.pid, alive: p.alive, sick: p.sick ? p.sick.what : null, died: p.died || null })),
  };
}
function view(state, pid) {
  const w = wagonOf(state, pid);
  const stop = state.at ? STOPS[state.at] : null;
  const next = state.next ? STOPS[state.next] : null;
  const H = state.hunt;
  return {
    type: 'oregon',
    order: state.order,
    opts: state.opts,
    phase: state.phase,
    now: Date.now(),
    date: state.day,
    dateText: dateText(state.day),
    startDay: state.startDay,
    weather: state.weather,
    rain: state.rain,
    pace: state.pace,
    at: state.at,
    atName: stop ? stop.name : null,
    atKind: stop ? stop.kind : null,
    scene: stop ? stop.scene : null,
    talk: stop ? stop.talk : [],
    price: fortMult(state),
    from: state.from || null,
    next: state.next,
    nextName: next ? next.name : null,
    nextKind: next ? next.kind : null,
    nextScene: next ? next.scene : null,
    legMiles: state.legMiles,
    toNext: state.toNext,
    miles: state.miles,
    route: state.route,
    via: state.via,
    mountains: inMountains(state),
    delay: state.delay,
    delayWhy: state.delayWhy,
    tickMs: DAY_MS(),
    wagons: state.wagons.map((x) => wagonView(state, x)),
    myWagon: w ? w.id : null,
    setup: state.setup,
    mySetup: state.setup[pid] || null,
    vote: state.vote ? { topic: state.vote.topic, prompt: state.vote.prompt, options: state.vote.options, picks: state.vote.picks, mine: state.vote.picks[pid] || null } : null,
    river: state.river ? { depth: state.river.depth, width: state.river.width, ferry: state.river.ferry, guide: state.river.guide, picks: state.river.picks, options: riverOptions(state, w) } : null,
    msg: state.msgs[0] ? { ...state.msgs[0], scene: state.msgs[0].arrive ? STOPS[state.msgs[0].arrive].scene : null, place: state.msgs[0].arrive ? STOPS[state.msgs[0].arrive].name : null } : null,
    msgCount: state.msgs.length,
    hunt: H ? { startAt: H.startAt, endAt: H.endAt, animals: H.animals, shots: H.shots, kills: H.kills, done: H.done, plains: H.plains } : null,
    waiting: waiting(state),
    log: state.log.slice(-8),
    finished: state.finished,
    won: !!state.won,
    result: state.result,
    score: state.score,
    total: state.total || 0,
    aborted: !!state.aborted,
    winners: state.finished ? state.winners : null,
    prices: Object.fromEntries(ITEMS.map((i) => [i, priceOf(i)])),
    occupations: OCCUPATIONS,
    botIds: state.botIds || [],
  };
}
function dateText(day) {
  const d = new Date(Date.UTC(1848, 0, 1 + day));
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

module.exports = { meta, create, handle, view, removePlayer, deadline, timeout, resetClock, waiting, animalX, ANIMALS, costOf, priceOf, suggestCart, healthWord, LEVELS, ITEMS };
