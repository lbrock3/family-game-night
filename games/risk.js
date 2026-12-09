// Risk. 2–6 players (people and bots). Conquer territories with dice battles.
//
// Setup (host option 'setup'):
//   'random' territories are dealt out at random, one army on each
//   'pick'   players take turns claiming empty territories, one army each
// Then everyone places the rest of their starting armies (one player at a time; each places
// all of theirs at once). With 2 players, a Neutral army also holds territories; it never
// attacks but defends.
//
// A turn:
//   1. Reinforce: get territories ÷ 3 armies (at least 3), plus bonuses for whole continents,
//      plus armies for trading in a set of 3 cards (must trade with 5+ cards). Place them.
//   2. Attack (as often as you like): from a territory with 2+ armies to a neighbor you don't
//      own. Attacker rolls up to 3 dice (one fewer than its armies), defender up to 2. Highest
//      dice are compared in pairs; defender wins ties. Win a territory and move armies in.
//      "Blitz" keeps rolling until you win or are down to your last army.
//   3. Fortify (optional): move armies once, between two of your territories that connect
//      through your own territories. Then your turn ends.
// Conquer at least one territory in a turn and you draw a card. Card sets: three of a kind,
// one of each, or any two with a wild. Sets are worth 4, 6, 8, 10, 12, 15, then 5 more each
// time. A card showing a territory you own gives 2 extra armies there. Knock a player out and
// you take their cards.
//
// Goal (host option 'goal'):
//   'classic'   knock out every other player
//   'missions'  each player gets a secret mission; complete it to win (faster)
//   'capitals'  everyone gets a capital; hold every capital to win (faster)
//   'turns'     after a set number of rounds, whoever holds the most territories wins
// Correspondence play (option play: 'mail'): players take their turns whenever they like.
// With a time limit (turnDays: 1, 3 or 7), a player who runs out of time has their turn
// finished for them: their armies are placed, no attacks, and play moves on.
const { shuffle, randInt, rollDie } = require('./rng');
const { MAPS } = require('./risk/maps');

const NEUTRAL = 'neutral';
const meta = {
  id: 'risk',
  name: 'Risk',
  minPlayers: 2,
  maxPlayers: 6,
  defaultOptions: { map: 'classic', setup: 'random', goal: 'classic', rounds: 10, play: 'live', turnDays: 0 },
};

const KINDS = ['infantry', 'cavalry', 'artillery'];
const START = { 2: 40, 3: 35, 4: 30, 5: 25, 6: 20 };
const tradeValue = (n) => (n < 5 ? 4 + 2 * n : 15 + 5 * (n - 5)); // n = sets traded so far
const mapOf = (state) => MAPS[state.opts.map] || MAPS.classic;
const nameOf = (state, pid) => (pid === NEUTRAL ? 'Neutral' : (state.names && state.names[pid]) || 'Someone');

function create(playerIds, options = {}) {
  const opts = {
    map: MAPS[options.map] ? options.map : 'classic',
    setup: options.setup === 'pick' ? 'pick' : 'random',
    goal: ['missions', 'capitals', 'turns'].includes(options.goal) ? options.goal : 'classic',
    rounds: [6, 10, 15].includes(Number(options.rounds)) ? Number(options.rounds) : 10,
    play: options.play === 'mail' ? 'mail' : 'live',
    turnDays: options.play === 'mail' && [1, 3, 7].includes(Number(options.turnDays)) ? Number(options.turnDays) : 0,
  };
  const map = MAPS[opts.map];
  const T = map.territories.length;
  const order = shuffle([...playerIds]);
  const neutral = order.length === 2;
  const holders = neutral ? [...order, NEUTRAL] : [...order];
  const start = Math.max(Math.ceil(T / holders.length) + 4, Math.round((START[order.length] * T) / 42));
  const cards = map.territories.map((_, i) => ({ id: i, t: i, kind: KINDS[i % 3] }));
  cards.push({ id: T, t: null, kind: 'wild' }, { id: T + 1, t: null, kind: 'wild' });
  const state = {
    type: 'risk',
    opts,
    order,
    neutral,
    owner: new Array(T).fill(null),
    armies: new Array(T).fill(0),
    pool: Object.fromEntries(holders.map((p) => [p, start])),
    startArmies: start,
    cur: 0,
    phase: opts.setup === 'pick' ? 'pick' : 'setupPlace',
    cards: Object.fromEntries(order.map((p) => [p, []])),
    deck: shuffle(cards.map((c) => c.id)),
    cardInfo: cards,
    trades: 0,
    conquered: false,
    occupy: null,
    lastBattle: null,
    out: [], // knocked-out players, in order
    round: 1,
    capitals: null,
    missions: null,
    turnNo: 0,
    log: [],
    finished: false,
    turnStarted: Date.now(),
  };
  if (opts.setup === 'random') {
    const ts = shuffle(map.territories.map((_, i) => i));
    ts.forEach((t, k) => { const p = holders[k % holders.length]; state.owner[t] = p; state.armies[t] = 1; state.pool[p] -= 1; });
    if (neutral) placeNeutral(state);
    state.log.push('Territories were dealt out. Place your starting armies!');
  } else {
    state.log.push('Take turns picking territories.');
  }
  return state;
}

function placeNeutral(state) {
  const mine = state.owner.map((o, t) => (o === NEUTRAL ? t : -1)).filter((t) => t >= 0);
  while (state.pool[NEUTRAL] > 0 && mine.length) { state.armies[mine[randInt(mine.length)]] += 1; state.pool[NEUTRAL] -= 1; }
  state.pool[NEUTRAL] = 0;
}

const owned = (state, pid) => state.owner.map((o, t) => (o === pid ? t : -1)).filter((t) => t >= 0);
const alive = (state) => state.order.filter((p) => !state.out.includes(p));
const curPid = (state) => state.order[state.cur];

function reinforcements(state, pid) {
  const map = mapOf(state);
  const n = owned(state, pid).length;
  let total = Math.max(3, Math.floor(n / 3));
  const bonuses = [];
  for (const c of map.continents) if (c.members.every((t) => state.owner[t] === pid)) { total += c.bonus; bonuses.push(c.name); }
  return { total, base: Math.max(3, Math.floor(n / 3)), bonuses };
}

function nextSeat(state, from) {
  for (let k = 1; k <= state.order.length; k++) {
    const i = (from + k) % state.order.length;
    if (!state.out.includes(state.order[i])) return i;
  }
  return from;
}

function startTurn(state) {
  const pid = curPid(state);
  state.phase = 'reinforce';
  state.conquered = false;
  state.occupy = null;
  state.turnNo += 1;
  const r = reinforcements(state, pid);
  state.pool[pid] = r.total;
  state.mustTrade = state.cards[pid].length >= 5;
  state.log.push(`${nameOf(state, pid)} gets ${r.total} armies${r.bonuses.length ? ` (including ${r.bonuses.join(', ')})` : ''}.`);
}

function endSetup(state) {
  if (state.opts.goal === 'capitals') {
    state.capitals = {};
    for (const p of state.order) {
      const ts = owned(state, p);
      const most = Math.max(...ts.map((t) => state.armies[t]));
      const best = ts.filter((t) => state.armies[t] === most);
      state.capitals[p] = best[randInt(best.length)];
    }
    state.log.push('🏰 Capitals are set — hold them all to win!');
  }
  if (state.opts.goal === 'missions') assignMissions(state);
  state.cur = 0;
  state.round = 1;
  startTurn(state);
}

function assignMissions(state) {
  const map = mapOf(state);
  const T = map.territories.length;
  const pairs = [];
  const C = map.continents;
  for (let a = 0; a < C.length; a++) for (let b = a + 1; b < C.length; b++) {
    const size = C[a].members.length + C[b].members.length;
    if (size >= T * 0.28 && size <= T * 0.5) pairs.push([a, b]);
  }
  state.missions = {};
  const usedPairs = new Set();
  for (const p of state.order) {
    const kinds = ['conquer', 'hold'];
    if (pairs.length) kinds.push('continents', 'continents');
    if (state.order.length >= 3) kinds.push('destroy');
    const k = kinds[randInt(kinds.length)];
    if (k === 'continents') {
      const free = pairs.filter((pr) => !usedPairs.has(pr.join()));
      const pr = (free.length ? free : pairs)[randInt((free.length ? free : pairs).length)];
      usedPairs.add(pr.join());
      state.missions[p] = { kind: 'continents', continents: pr };
    } else if (k === 'destroy') {
      const others = state.order.filter((x) => x !== p);
      state.missions[p] = { kind: 'destroy', target: others[randInt(others.length)] };
    } else if (k === 'hold') state.missions[p] = { kind: 'hold', count: Math.round(T * 0.43) };
    else state.missions[p] = { kind: 'conquer', count: Math.round(T * 0.57) };
  }
}

function missionText(state, m) {
  if (!m) return '';
  const map = mapOf(state);
  if (m.kind === 'continents') return `Control all of ${map.continents[m.continents[0]].name} and ${map.continents[m.continents[1]].name}.`;
  if (m.kind === 'destroy') return `Knock out ${nameOf(state, m.target)}. (If someone else does it first, your mission becomes: hold ${Math.round(map.territories.length * 0.57)} territories.)`;
  if (m.kind === 'hold') return `Hold ${m.count} territories with at least 2 armies on each.`;
  return `Hold ${m.count} territories.`;
}

function missionDone(state, pid) {
  const m = state.missions && state.missions[pid];
  if (!m) return false;
  const mine = owned(state, pid);
  const map = mapOf(state);
  if (m.kind === 'continents') return m.continents.every((c) => map.continents[c].members.every((t) => state.owner[t] === pid));
  if (m.kind === 'destroy') return state.out.includes(m.target) && m.by === pid;
  if (m.kind === 'hold') return mine.filter((t) => state.armies[t] >= 2).length >= m.count;
  return mine.length >= m.count;
}

function finish(state, winners, text) {
  state.finished = true;
  state.phase = 'finished';
  state.winners = winners;
  state.result = text;
  state.log.push(`🏆 ${text}`);
}

function checkWin(state) {
  if (state.finished) return;
  const live = alive(state);
  if (live.length === 1) return finish(state, live, `${nameOf(state, live[0])} conquered the world!`);
  const pid = curPid(state);
  if (state.opts.goal === 'missions' && missionDone(state, pid)) return finish(state, [pid], `${nameOf(state, pid)} completed their secret mission: ${missionText(state, state.missions[pid])}`);
  if (state.opts.goal === 'capitals' && state.capitals && Object.values(state.capitals).every((t) => state.owner[t] === pid)) return finish(state, [pid], `${nameOf(state, pid)} holds every capital!`);
}

function knockOut(state, loser, by) {
  state.out.push(loser);
  const taken = state.cards[loser] || [];
  state.cards[by].push(...taken);
  state.cards[loser] = [];
  state.log.push(`☠️ ${nameOf(state, by)} knocked out ${nameOf(state, loser)}${taken.length ? ` and took ${taken.length} card${taken.length > 1 ? 's' : ''}` : ''}!`);
  if (state.missions) {
    for (const p of state.order) {
      const m = state.missions[p];
      if (m && m.kind === 'destroy' && m.target === loser) {
        if (p === by) m.by = by;
        else state.missions[p] = { kind: 'conquer', count: Math.round(mapOf(state).territories.length * 0.57) };
      }
    }
  }
  checkWin(state);
  if (!state.finished && state.cards[by].length >= 6) {
    // Must trade down right away and place the armies before attacking again
    // (If they're still choosing how many armies to move in, that comes first.)
    if (state.phase !== 'occupy') state.phase = 'reinforce';
    state.pool[by] = 0;
    state.mustTrade = true;
    state.midAttack = true;
  }
}

function isSet(cs) {
  if (cs.length !== 3) return false;
  const kinds = cs.map((c) => c.kind);
  const wild = kinds.filter((k) => k === 'wild').length;
  if (wild >= 1) return true;
  return new Set(kinds).size === 1 || new Set(kinds).size === 3;
}

function battle(state, from, to, attDice) {
  const a = Array.from({ length: attDice }, () => rollDie()).sort((x, y) => y - x);
  const dDice = Math.min(2, state.armies[to]);
  const d = Array.from({ length: dDice }, () => rollDie()).sort((x, y) => y - x);
  let al = 0;
  let dl = 0;
  for (let i = 0; i < Math.min(a.length, d.length); i++) { if (a[i] > d[i]) dl++; else al++; }
  state.armies[from] -= al;
  state.armies[to] -= dl;
  return { a, d, al, dl };
}

// Every action goes through here; when the turn passes to someone else, their clock starts.
function handle(state, pid, action) {
  const before = state.cur;
  const res = play(state, pid, action);
  if (state.cur !== before) state.turnStarted = Date.now();
  return res;
}

function play(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  if (!state.order.includes(pid)) return { error: "You're not in this game." };
  const a = action || {};
  const map = mapOf(state);
  const T = map.territories.length;
  const tid = (x) => (Number.isInteger(Number(x)) && Number(x) >= 0 && Number(x) < T ? Number(x) : null);
  if (curPid(state) !== pid) return { error: "It's not your turn." };

  switch (state.phase) {
    case 'pick': {
      if (a.type !== 'pick') return { error: 'Pick an empty territory.' };
      const t = tid(a.t);
      if (t === null || state.owner[t] !== null) return { error: 'That territory is taken.' };
      state.owner[t] = pid;
      state.armies[t] = 1;
      state.pool[pid] -= 1;
      // With 2 players, Neutral takes a random territory after each pick
      if (state.neutral) {
        const free = state.owner.map((o, i) => (o === null ? i : -1)).filter((i) => i >= 0);
        if (free.length && state.cur === state.order.length - 1) {
          const n = free[randInt(free.length)];
          state.owner[n] = NEUTRAL; state.armies[n] = 1; state.pool[NEUTRAL] -= 1;
        }
      }
      if (state.owner.every((o) => o !== null)) {
        if (state.neutral) placeNeutral(state);
        state.phase = 'setupPlace';
        state.cur = 0;
        state.log.push('Every territory is taken. Now place the rest of your armies.');
      } else state.cur = (state.cur + 1) % state.order.length;
      return { ok: true };
    }

    case 'setupPlace':
    case 'reinforce': {
      if (a.type === 'trade') {
        if (state.phase !== 'reinforce') return { error: 'You can trade cards at the start of your turn.' };
        const ids = Array.isArray(a.cards) ? a.cards.map(Number) : [];
        const mine = state.cards[pid];
        if (ids.length !== 3 || new Set(ids).size !== 3 || !ids.every((i) => mine.includes(i))) return { error: 'Pick 3 of your cards.' };
        const cs = ids.map((i) => state.cardInfo[i]);
        if (!isSet(cs)) return { error: 'That isn’t a set: 3 of a kind, 1 of each, or any 2 with a wild.' };
        const value = tradeValue(state.trades);
        state.trades += 1;
        state.pool[pid] += value;
        state.cards[pid] = mine.filter((i) => !ids.includes(i));
        state.deck.push(...ids);
        const bonusT = cs.find((c) => c.t !== null && state.owner[c.t] === pid);
        if (bonusT) state.armies[bonusT.t] += 2;
        state.log.push(`🃏 ${nameOf(state, pid)} traded in cards for ${value} armies${bonusT ? ` (+2 on ${map.territories[bonusT.t].name})` : ''}.`);
        state.mustTrade = state.cards[pid].length >= 5;
        return { ok: true };
      }
      if (a.type !== 'place') return { error: 'Place your armies first.' };
      if (state.phase === 'reinforce' && state.mustTrade) return { error: 'You have too many cards — trade in a set first.' };
      const t = tid(a.t);
      if (t === null || state.owner[t] !== pid) return { error: 'Place armies on your own territories.' };
      const n = Math.max(1, Math.min(state.pool[pid], Math.floor(Number(a.n) || 1)));
      if (state.pool[pid] <= 0) return { error: 'No armies left to place.' };
      state.armies[t] += n;
      state.pool[pid] -= n;
      if (state.pool[pid] === 0) {
        if (state.phase === 'setupPlace') {
          const next = state.order.findIndex((p) => state.pool[p] > 0);
          if (next < 0) endSetup(state);
          else state.cur = next;
        } else {
          state.phase = 'attack';
          state.midAttack = false;
        }
      }
      return { ok: true };
    }

    case 'attack': {
      if (a.type === 'endAttack') { state.phase = 'fortify'; state.lastBattle = null; return { ok: true }; }
      if (a.type !== 'attack') return { error: 'Attack, or press “Done attacking”.' };
      const from = tid(a.from);
      const to = tid(a.to);
      if (from === null || to === null || state.owner[from] !== pid) return { error: 'Attack from one of your territories.' };
      if (state.owner[to] === pid) return { error: 'You already own that territory.' };
      if (!map.neighbors[from].includes(to)) return { error: 'Those territories don’t border each other.' };
      if (state.armies[from] < 2) return { error: 'You need at least 2 armies to attack.' };
      const defender = state.owner[to];
      const rolls = [];
      let al = 0;
      let dl = 0;
      const stopAt = Math.max(1, Math.floor(Number(a.keep) || 1)); // blitz stops when the attacker is down to this many (plus one that must stay)
      do {
        const dice = Math.min(3, state.armies[from] - 1, Math.max(1, Math.floor(Number(a.dice) || 3)));
        const r = battle(state, from, to, dice);
        rolls.push(r);
        al += r.al; dl += r.dl;
      } while (a.blitz && state.armies[to] > 0 && state.armies[from] > stopAt && rolls.length < 200);
      const last = rolls[rolls.length - 1];
      state.lastBattle = { from, to, attacker: pid, defender, a: last.a, d: last.d, al, dl, rolls: rolls.length, won: state.armies[to] === 0 };
      if (state.armies[to] === 0) {
        state.owner[to] = pid;
        const minMove = last.a.length;
        state.occupy = { from, to, min: Math.min(minMove, state.armies[from] - 1), max: state.armies[from] - 1 };
        state.conquered = true;
        state.log.push(`⚔️ ${nameOf(state, pid)} conquered ${map.territories[to].name} from ${nameOf(state, defender)}${rolls.length > 1 ? ` (${al} lost, ${dl} defeated)` : ''}.`);
        if (state.occupy.min === state.occupy.max) {
          state.armies[to] = state.occupy.min; state.armies[from] -= state.occupy.min; state.occupy = null;
        } else state.phase = 'occupy';
        if (defender !== NEUTRAL && !state.owner.includes(defender)) knockOut(state, defender, pid);
        checkWin(state);
      } else if (rolls.length > 1) {
        state.log.push(`⚔️ ${nameOf(state, pid)} attacked ${map.territories[to].name}: lost ${al}, defeated ${dl}.`);
      }
      return { ok: true };
    }

    case 'occupy': {
      if (a.type !== 'move') return { error: 'Choose how many armies to move in.' };
      const o = state.occupy;
      const n = Math.max(o.min, Math.min(o.max, Math.floor(Number(a.n))));
      if (!Number.isFinite(n)) return { error: 'How many?' };
      state.armies[o.to] = n;
      state.armies[o.from] -= n;
      state.occupy = null;
      state.phase = state.midAttack ? 'reinforce' : 'attack';
      checkWin(state);
      return { ok: true };
    }

    case 'fortify': {
      if (a.type === 'endTurn') { endTurn(state); return { ok: true }; }
      if (a.type !== 'fortify') return { error: 'Move armies, or end your turn.' };
      const from = tid(a.from);
      const to = tid(a.to);
      if (from === null || to === null || from === to || state.owner[from] !== pid || state.owner[to] !== pid) return { error: 'Move between two of your territories.' };
      if (!connected(state, map, pid, from, to)) return { error: 'Those territories aren’t connected through your own territories.' };
      const n = Math.floor(Number(a.n));
      if (!(n >= 1 && n <= state.armies[from] - 1)) return { error: `You can move 1 to ${state.armies[from] - 1} armies.` };
      state.armies[from] -= n;
      state.armies[to] += n;
      state.log.push(`🚚 ${nameOf(state, pid)} moved ${n} from ${map.territories[from].name} to ${map.territories[to].name}.`);
      endTurn(state);
      return { ok: true };
    }
    default:
      return { error: 'Not now.' };
  }
}

function connected(state, map, pid, from, to) {
  const seen = new Set([from]);
  const q = [from];
  while (q.length) {
    const r = q.shift();
    if (r === to) return true;
    for (const n of map.neighbors[r]) if (!seen.has(n) && state.owner[n] === pid) { seen.add(n); q.push(n); }
  }
  return false;
}

function endTurn(state) {
  const pid = curPid(state);
  if (state.conquered && state.deck.length) {
    state.cards[pid].push(state.deck.shift());
  }
  state.lastBattle = null;
  const next = nextSeat(state, state.cur);
  if (next <= state.cur) state.round += 1;
  state.cur = next;
  if (state.opts.goal === 'turns' && state.round > state.opts.rounds) {
    const score = (p) => owned(state, p).length * 1000 + owned(state, p).reduce((s, t) => s + state.armies[t], 0);
    const live = alive(state);
    const best = Math.max(...live.map(score));
    const winners = live.filter((p) => score(p) === best);
    return finish(state, winners, `After ${state.opts.rounds} rounds, ${winners.map((p) => nameOf(state, p)).join(' & ')} hold${winners.length > 1 ? '' : 's'} the most territories!`);
  }
  startTurn(state);
}

// Correspondence time limit (the server calls these)
const DAY = () => Number(process.env.CORR_MS_PER_DAY) || 24 * 60 * 60 * 1000;
function deadline(state) {
  if (state.finished || state.opts.play !== 'mail' || !state.opts.turnDays) return null;
  return (state.turnStarted || Date.now()) + state.opts.turnDays * DAY();
}
// Finish the late player's turn for them: place armies at random, no attacks, move on.
function timeout(state) {
  if (state.finished) return;
  const late = curPid(state);
  state.log.push(`⏰ ${nameOf(state, late)} ran out of time — their turn was finished for them.`);
  for (let i = 0; i < 300 && !state.finished && curPid(state) === late; i++) {
    const mine = owned(state, late);
    let a;
    if (state.phase === 'pick') {
      const free = state.owner.map((o, t) => (o === null ? t : -1)).filter((t) => t >= 0);
      a = { type: 'pick', t: free[randInt(free.length)] };
    } else if (state.phase === 'setupPlace' || state.phase === 'reinforce') {
      if (state.phase === 'reinforce' && state.mustTrade) {
        const cs = state.cards[late];
        let set = null;
        for (let x = 0; x < cs.length && !set; x++) for (let y = x + 1; y < cs.length && !set; y++) for (let z = y + 1; z < cs.length && !set; z++) {
          if (isSet([cs[x], cs[y], cs[z]].map((id) => state.cardInfo[id]))) set = [cs[x], cs[y], cs[z]];
        }
        a = set ? { type: 'trade', cards: set } : null;
        if (!a) state.mustTrade = false;
      }
      if (!a) a = { type: 'place', t: mine[randInt(mine.length)], n: 1 + Math.floor(state.pool[late] / 2) };
    } else if (state.phase === 'occupy') a = { type: 'move', n: state.occupy.min };
    else if (state.phase === 'attack') a = { type: 'endAttack' };
    else a = { type: 'endTurn' };
    handle(state, late, a);
  }
  state.turnStarted = Date.now();
}
// Who the game is waiting for (for the "Your games" list)
function waiting(state) {
  return state.finished ? [] : [curPid(state)];
}

function removePlayer(state, pid) {
  if (!state.order.includes(pid) || state.finished) return;
  const wasCur = curPid(state) === pid;
  // Their territories go to Neutral
  state.owner = state.owner.map((o) => (o === pid ? NEUTRAL : o));
  if (!state.out.includes(pid)) state.out.push(pid);
  state.log.push(`${nameOf(state, pid)} left; their armies are now Neutral.`);
  const live = alive(state);
  if (live.length <= 1) { finish(state, live, live.length ? `${nameOf(state, live[0])} wins!` : 'Game over.'); state.aborted = !live.length; return; }
  if (state.phase === 'pick' || state.phase === 'setupPlace') {
    state.pool[pid] = 0;
    if (wasCur) {
      if (state.phase === 'pick') state.cur = nextSeat(state, state.cur);
      else { const n = state.order.findIndex((p) => state.pool[p] > 0 && !state.out.includes(p)); if (n < 0) endSetup(state); else state.cur = n; }
    }
    return;
  }
  if (wasCur) { state.conquered = false; state.cur = nextSeat(state, state.cur); startTurn(state); }
}

function view(state, pid) {
  const map = mapOf(state);
  const cur = state.finished ? null : curPid(state);
  const holders = state.neutral ? [...state.order, NEUTRAL] : state.order;
  const stats = Object.fromEntries(holders.map((p) => {
    const ts = owned(state, p);
    return [p, { territories: ts.length, armies: ts.reduce((s, t) => s + state.armies[t], 0), cards: state.cards[p] ? state.cards[p].length : 0, continents: map.continents.map((c, i) => (c.members.every((t) => state.owner[t] === p) ? i : -1)).filter((i) => i >= 0) }];
  }));
  return {
    type: 'risk',
    opts: state.opts,
    map: { id: map.id, name: map.name, theme: map.theme, continents: map.continents, territories: map.territories, edges: map.edges, neighbors: map.neighbors },
    order: state.order,
    neutral: state.neutral,
    owner: state.owner,
    armies: state.armies,
    phase: state.phase,
    current: cur,
    myTurn: !!cur && cur === pid,
    pool: cur ? state.pool[cur] || 0 : 0,
    myPool: state.pool[pid] || 0,
    setupLeft: state.phase === 'setupPlace' ? Object.fromEntries(state.order.map((p) => [p, state.pool[p]])) : null,
    reinforce: cur && state.phase === 'reinforce' ? reinforcements(state, cur) : null,
    mustTrade: !!state.mustTrade && cur === pid,
    myCards: (state.cards[pid] || []).map((i) => state.cardInfo[i]),
    nextTrade: tradeValue(state.trades),
    occupy: state.occupy,
    lastBattle: state.lastBattle,
    conqueredThisTurn: !!state.conquered && cur === pid,
    stats,
    out: state.out,
    round: state.round,
    capitals: state.capitals,
    myMission: state.missions && state.missions[pid] ? missionText(state, state.missions[pid]) : null,
    missions: state.finished && state.missions ? Object.fromEntries(Object.entries(state.missions).map(([p, m]) => [p, missionText(state, m)])) : null,
    log: state.log.slice(-5),
    finished: state.finished,
    result: state.result || null,
    aborted: !!state.aborted,
    winners: state.finished ? state.winners : null,
    deadlineAt: deadline(state),
  };
}

module.exports = { meta, create, handle, view, removePlayer, deadline, timeout, waiting, isSet, tradeValue, reinforcements, NEUTRAL, MAPS };
