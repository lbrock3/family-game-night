// Flip 7: With a Vengeance — the meaner version of Flip 7. Chosen with the "Version" option
// of Flip 7 (games/flip7.js hands the game over to this file). 2–15 players.
//
// The deck (108 cards): numbers 1–13, as many of each as its value (one 1 … thirteen 13s),
// where one 7 is the Unlucky 7 and one 13 is the Lucky 13, plus The Zero; the modifiers
// ÷2, −2, −4, −6, −8, −10 (one each); and two each of Just One More!, Swap, Steal, Discard
// and Flip Four!.
//
// Same as Flip 7: hit or stay; a number you already have busts you; 7 number cards is a
// Flip 7 (+15, the round ends). What's different:
//   - The Zero: you score 0 unless you Flip 7, and you can't stay — you must keep hitting.
//   - Unlucky 7: throw away all your other cards (you keep just the 7). It never busts you.
//   - Lucky 13: you may have one other 13 (both count toward Flip 7). A third 13 busts.
//   - Modifiers and action cards are handed to any player who hasn't bust — yourself, someone
//     still in, or someone who stayed (they carry it out but don't come back into the round).
//   - Just One More!: that player takes the next card, then must stay.
//   - Swap: swap any two face-up cards between two players (one of them can be you).
//   - Steal: take any face-up card from another player and add it to your line.
//   - Discard: pick a player and one of their cards to throw away (can be your own).
//   - Flip Four!: that player takes the next four cards, stopping if they bust or Flip 7;
//     action and modifier cards among them are dealt with afterwards, in order.
//   - A Swap, Steal or Discard with nothing it can be used on is thrown away.
//   - Getting a number you already have by Steal or Swap busts you too (the rulebook doesn't
//     say; this keeps one rule for every way a card arrives).
//   - Score: add your numbers (0 with The Zero, unless Flip 7), halve for ÷2 (round down),
//     subtract −2…−10, add 15 for a Flip 7. Never below 0 — except in Brutal Mode.
// Brutal Mode: round scores can go below 0, modifiers can be given to players who bust, and
// whoever Flips 7 picks: +15 for themself, or −15 for someone else.
// First to 200 at the end of a round; highest total wins.
const { shuffle } = require('./rng');

const ACTION_NAME = { jom: 'Just One More!', swap: 'Swap', steal: 'Steal', discard: 'Discard', flip4: 'Flip Four!' };
const CARD_PICK = ['swap', 'steal', 'discard'];

function newDeck() {
  const d = [];
  let n = 0;
  const add = (kind, value, sp = null) => d.push({ id: `v${n++}`, kind, value, sp });
  add('num', 0, 'zero');
  for (let v = 1; v <= 13; v++) {
    for (let k = 0; k < v; k++) {
      if (v === 7 && k === 0) add('num', 7, 'unlucky');
      else if (v === 13 && k === 0) add('num', 13, 'lucky');
      else add('num', v);
    }
  }
  for (const m of [2, 4, 6, 8, 10]) add('minus', m);
  add('div', 2);
  for (const a of Object.keys(ACTION_NAME)) for (let k = 0; k < 2; k++) add('action', a);
  return shuffle(d);
}
const cardText = (c) => (c.kind === 'num' ? (c.sp === 'zero' ? 'The Zero' : c.sp === 'unlucky' ? 'Unlucky 7' : c.sp === 'lucky' ? 'Lucky 13' : String(c.value))
  : c.kind === 'minus' ? `−${c.value}` : c.kind === 'div' ? '÷2' : ACTION_NAME[c.value]);
const nameOf = (state, pid) => (state.names && state.names[pid]) || 'Someone';

// Would this number card bust a line holding these number cards?
function wouldBust(nums, card) {
  if (!card || card.kind !== 'num' || card.sp === 'unlucky') return false;
  if (card.value === 13) {
    const k = nums.filter((c) => c.value === 13).length;
    const lucky = card.sp === 'lucky' || nums.some((c) => c.sp === 'lucky');
    return k + 1 > (lucky ? 2 : 1);
  }
  return nums.some((c) => c.value === card.value);
}
// Is a line of number cards already a bust (used after Steal and Swap)?
function lineBusts(nums) {
  const count = {};
  for (const c of nums) count[c.value] = (count[c.value] || 0) + 1;
  const lucky = nums.some((c) => c.sp === 'lucky');
  return Object.entries(count).some(([v, k]) => k > (Number(v) === 13 && lucky ? 2 : 1));
}

function roundScore(s, brutal) {
  const minus = s.mods.filter((m) => m.kind === 'minus').reduce((a, m) => a + m.value, 0);
  if (s.status === 'bust') return brutal ? -minus - (s.pen15 ? 15 : 0) : 0;
  let n = s.nums.some((c) => c.sp === 'zero') && !s.flip7 ? 0 : s.nums.reduce((a, c) => a + c.value, 0);
  if (s.mods.some((m) => m.kind === 'div')) n = Math.floor(n / 2);
  n -= minus;
  if (s.flip7 && !s.gave15) n += 15;
  if (s.pen15) n -= 15;
  return brutal ? n : Math.max(0, n);
}

function create(playerIds, options = {}) {
  const target = [100, 150, 200, 300].includes(Number(options.target)) ? Number(options.target) : 200;
  const brutal = options.version === 'brutal';
  const state = {
    type: 'flip7',
    variant: brutal ? 'brutal' : 'vengeance',
    brutal,
    order: [...playerIds],
    opts: { target, version: brutal ? 'brutal' : 'vengeance' },
    totals: Object.fromEntries(playerIds.map((p) => [p, 0])),
    round: 0,
    dealer: Math.floor(Math.random() * playerIds.length),
    deck: newDeck(),
    discard: [],
    seats: {},
    phase: 'deal',
    turn: null,
    queue: [],
    pending: null,
    seqs: {},
    seqN: 0,
    flip7: null,
    bonusDone: false,
    last: null,
    log: [],
    history: [],
    finished: false,
    winners: null,
  };
  startRound(state);
  return state;
}

function say(state, text) {
  state.log.push(text);
  if (state.log.length > 40) state.log.splice(0, state.log.length - 40);
}
const seat = (state, pid) => state.seats[pid];
const active = (state, pid) => state.seats[pid] && state.seats[pid].status === 'in';
const alive = (state, pid) => state.seats[pid] && state.seats[pid].status !== 'bust';
const activePlayers = (state) => state.order.filter((p) => active(state, p));
const alivePlayers = (state) => state.order.filter((p) => alive(state, p));

function startRound(state) {
  state.round += 1;
  state.dealer = (state.dealer + 1) % state.order.length;
  state.seats = Object.fromEntries(state.order.map((p) => [p, { nums: [], mods: [], status: 'in', flip7: false, pen15: false, gave15: false }]));
  state.phase = 'deal';
  state.flip7 = null;
  state.bonusDone = false;
  state.queue = [];
  state.pending = null;
  state.seqs = {};
  state.turn = null;
  state.afterTurn = null;
  state.dealNext = 1;
  state.last = null;
  say(state, `Round ${state.round} — ${nameOf(state, state.order[state.dealer])} deals.`);
  run(state);
}

function takeCard(state) {
  if (!state.deck.length) {
    if (!state.discard.length) return null;
    state.deck = shuffle(state.discard);
    state.discard = [];
    say(state, '🔄 The deck ran out — the thrown-away cards are shuffled into a new deck.');
  }
  return state.deck.pop();
}
// The pile the next card will come from
const nextPile = (state) => (state.deck.length ? state.deck : state.discard);

function run(state) {
  for (let guard = 0; guard < 500; guard++) {
    if (state.phase === 'roundEnd' || state.finished) return;
    if (state.pending) return;
    if (state.flip7) {
      if (state.brutal && !state.bonusDone && state.order.length > 1) {
        state.bonusDone = true;
        state.pending = { by: state.flip7, card: null, kind: 'bonus', options: [...state.order] };
        return;
      }
      return endRound(state);
    }
    if (state.queue.length) { exec(state, state.queue.shift()); continue; }
    if (!activePlayers(state).length) return endRound(state);
    if (state.phase === 'deal') {
      if (state.dealNext > state.order.length) { state.phase = 'play'; state.turn = nextActive(state, state.dealer); continue; }
      const pid = state.order[(state.dealer + state.dealNext) % state.order.length];
      state.dealNext += 1;
      if (active(state, pid)) state.queue.push({ t: 'card', pid, seq: null });
      continue;
    }
    if (state.afterTurn != null) {
      const from = state.order.indexOf(state.afterTurn);
      state.afterTurn = null;
      state.turn = nextActive(state, from < 0 ? 0 : from);
      if (!state.turn) return endRound(state);
      continue;
    }
    if (!active(state, state.turn)) { state.turn = nextActive(state, Math.max(0, state.order.indexOf(state.turn))); if (!state.turn) return endRound(state); }
    return;
  }
}
function nextActive(state, fromIdx) {
  const n = state.order.length;
  for (let k = 1; k <= n; k++) {
    const p = state.order[(fromIdx + k) % n];
    if (active(state, p)) return p;
  }
  return null;
}

function bust(state, pid) {
  const s = seat(state, pid);
  s.status = 'bust';
  dropTasks(state, pid);
  for (const [id, seq] of Object.entries(state.seqs)) if (seq.pid === pid) { state.discard.push(...seq.held); delete state.seqs[id]; }
}
function dropTasks(state, pid) {
  for (const t of state.queue) if (t.pid === pid && t.card) state.discard.push(t.card);
  state.queue = state.queue.filter((t) => t.pid !== pid);
}
function checkFlip7(state, pid) {
  const s = seat(state, pid);
  if (s.status !== 'bust' && s.nums.length >= 7 && !state.flip7) {
    s.flip7 = true;
    if (s.status === 'in') s.status = 'stayed';
    state.flip7 = pid;
    say(state, `🎉 ${nameOf(state, pid)} FLIPS 7! +15 bonus, and the round ends.`);
    return true;
  }
  return false;
}

function exec(state, task) {
  const s = seat(state, task.pid);
  if (task.t === 'endFlip') {
    const seq = state.seqs[task.seq];
    delete state.seqs[task.seq];
    if (!seq) return;
    if (!alive(state, task.pid)) { state.discard.push(...seq.held); return; }
    state.queue.unshift(...seq.held.map((card) => ({ t: 'act', pid: task.pid, card })));
    return;
  }
  if (task.t === 'act') {
    if (!alive(state, task.pid)) { state.discard.push(task.card); return; }
    offer(state, task.pid, task.card);
    return;
  }
  // t === 'card'
  if (!alive(state, task.pid)) return;
  const card = takeCard(state);
  const who = nameOf(state, task.pid);
  if (!card) { say(state, 'No cards left to draw!'); if (s.status === 'in') s.status = 'stayed'; return; }
  state.last = { pid: task.pid, card, n: (state.last ? state.last.n : 0) + 1 };
  if (card.kind === 'num') {
    if (card.sp === 'unlucky') {
      state.discard.push(...s.nums, ...s.mods);
      s.nums = [card];
      s.mods = [];
      for (const [id, seq] of Object.entries(state.seqs)) if (seq.pid === task.pid) { state.discard.push(...seq.held); seq.held = []; }
      state.last.what = 'unlucky';
      say(state, `😱 ${who} drew the Unlucky 7 — all their other cards are thrown away!`);
    } else if (wouldBust(s.nums, card)) {
      s.nums.push(card);
      state.last.what = 'bust';
      say(state, `💥 ${who} drew another ${card.value} and busts!`);
      bust(state, task.pid);
      return;
    } else {
      s.nums.push(card);
      if (card.value === 13 && s.nums.filter((c) => c.value === 13).length === 2) state.last.what = 'lucky';
      if (!checkFlip7(state, task.pid)) say(state, `${who} drew ${card.sp === 'zero' ? 'The Zero — they score nothing unless they Flip 7!' : card.sp === 'lucky' ? 'the Lucky 13' : `a ${card.value}`}.`);
      else state.last.what = 'flip7';
    }
    if (task.jom && s.status === 'in') { s.status = 'stayed'; say(state, `✋ ${who} must stay now.`); }
    return;
  }
  // Modifier or action: during Flip Four it waits until the four cards are done
  say(state, `${who} drew ${cardText(card)}.`);
  if (task.seq != null && state.seqs[task.seq]) state.seqs[task.seq].held.push(card);
  else offer(state, task.pid, card);
  if (task.jom && s.status === 'in') { s.status = 'stayed'; say(state, `✋ ${who} must stay now.`); }
}

// Cards on the table that can be picked (face up = not bust)
function tableCards(state, filter) {
  const out = [];
  for (const p of state.order) {
    if (!alive(state, p) || (filter && !filter(p))) continue;
    for (const c of [...seat(state, p).nums, ...seat(state, p).mods]) out.push({ pid: p, id: c.id });
  }
  return out;
}
// Someone has to decide where a modifier or action card goes (or how it's used)
function offer(state, by, card) {
  const who = nameOf(state, by);
  if (card.kind === 'minus' || card.kind === 'div') {
    const options = state.brutal ? [...state.order] : alivePlayers(state);
    state.pending = { by, card, kind: 'mod', options };
    return;
  }
  const kind = card.value;
  if (kind === 'jom' || kind === 'flip4') { state.pending = { by, card, kind, options: alivePlayers(state) }; return; }
  let cards;
  if (kind === 'steal') cards = tableCards(state, (p) => p !== by);
  else if (kind === 'discard') cards = tableCards(state);
  else cards = tableCards(state);
  const owners = new Set(cards.map((c) => c.pid));
  if (!cards.length || (kind === 'swap' && owners.size < 2)) {
    state.discard.push(card);
    say(state, `${who}'s ${ACTION_NAME[kind]} has nothing to use it on — thrown away.`);
    return;
  }
  state.pending = { by, card, kind, options: [...owners], cards };
}
const findCard = (s, id) => {
  let i = s.nums.findIndex((c) => c.id === id);
  if (i >= 0) return ['nums', i];
  i = s.mods.findIndex((c) => c.id === id);
  return i >= 0 ? ['mods', i] : null;
};

function applyChoice(state, a) {
  const P = state.pending;
  const who = nameOf(state, P.by);
  const name = (p) => (p === P.by ? 'themself' : nameOf(state, p));
  if (P.kind === 'bonus') {
    if (!P.options.includes(a.to)) return { error: 'Pick a player.' };
    state.pending = null;
    if (a.to === P.by) say(state, `🎉 ${who} takes the +15.`);
    else { seat(state, P.by).gave15 = true; seat(state, a.to).pen15 = true; say(state, `😈 ${who} gives ${nameOf(state, a.to)} −15 instead of taking +15!`); }
    return { ok: true };
  }
  if (!CARD_PICK.includes(P.kind)) {
    if (!P.options.includes(a.to)) return { error: 'Pick a player who hasn’t bust.' };
    state.pending = null;
    if (P.kind === 'mod') {
      seat(state, a.to).mods.push(P.card);
      say(state, `${P.card.kind === 'div' ? '➗' : '➖'} ${who} gives ${cardText(P.card)} to ${name(a.to)}.`);
    } else if (P.kind === 'jom') {
      state.discard.push(P.card);
      say(state, `☝️ ${who} makes ${name(a.to)} take Just One More card!`);
      state.queue.unshift({ t: 'card', pid: a.to, seq: null, jom: true });
    } else if (P.kind === 'flip4') {
      state.discard.push(P.card);
      const id = ++state.seqN;
      state.seqs[id] = { pid: a.to, held: [] };
      say(state, `🔁 ${who} makes ${name(a.to)} flip four cards!`);
      state.queue.unshift(...[0, 1, 2, 3].map(() => ({ t: 'card', pid: a.to, seq: id })), { t: 'endFlip', pid: a.to, seq: id });
    }
    return { ok: true };
  }
  // Steal / Discard: one card; Swap: two cards of two different players
  const ok = (ref) => ref && P.cards.some((c) => c.pid === ref.pid && c.id === ref.id);
  const A = a.card;
  if (!ok(A)) return { error: 'Pick one of the cards on the table.' };
  if (P.kind === 'swap') {
    const Bc = a.card2;
    if (!ok(Bc) || Bc.pid === A.pid) return { error: 'Pick two cards from two different players.' };
    state.pending = null;
    const sa = seat(state, A.pid); const sb = seat(state, Bc.pid);
    const [la, ia] = findCard(sa, A.id); const [lb, ib] = findCard(sb, Bc.id);
    const ca = sa[la][ia]; const cb = sb[lb][ib];
    sa[la].splice(ia, 1); sb[lb].splice(ib, 1);
    (cb.kind === 'num' ? sa.nums : sa.mods).push(cb);
    (ca.kind === 'num' ? sb.nums : sb.mods).push(ca);
    state.discard.push(P.card);
    say(state, `🔀 ${who} swaps ${nameOf(state, A.pid)}'s ${cardText(ca)} with ${nameOf(state, Bc.pid)}'s ${cardText(cb)}.`);
    for (const p of [A.pid, Bc.pid]) if (lineBusts(seat(state, p).nums)) { say(state, `💥 ${nameOf(state, p)} now has a repeat number and busts!`); bust(state, p); }
    for (const p of [A.pid, Bc.pid]) checkFlip7(state, p);
    return { ok: true };
  }
  state.pending = null;
  const sv = seat(state, A.pid);
  const [l, i] = findCard(sv, A.id);
  const c = sv[l].splice(i, 1)[0];
  state.discard.push(P.card);
  if (P.kind === 'discard') {
    state.discard.push(c);
    say(state, `🗑️ ${who} throws away ${A.pid === P.by ? 'their own' : `${nameOf(state, A.pid)}'s`} ${cardText(c)}.`);
    return { ok: true };
  }
  const me = seat(state, P.by);
  (c.kind === 'num' ? me.nums : me.mods).push(c);
  say(state, `🫳 ${who} steals ${nameOf(state, A.pid)}'s ${cardText(c)}.`);
  if (lineBusts(me.nums)) { say(state, `💥 ${who} now has a repeat number and busts!`); bust(state, P.by); } else checkFlip7(state, P.by);
  return { ok: true };
}

function endRound(state) {
  state.phase = 'roundEnd';
  state.turn = null;
  if (state.pending && state.pending.card) state.discard.push(state.pending.card);
  state.pending = null;
  for (const t of state.queue) if (t.card) state.discard.push(t.card);
  state.queue = [];
  for (const seq of Object.values(state.seqs)) state.discard.push(...seq.held);
  state.seqs = {};
  const scores = {};
  for (const p of state.order) {
    scores[p] = roundScore(state.seats[p], state.brutal);
    state.totals[p] += scores[p];
  }
  state.history.push({ round: state.round, scores, flip7: state.flip7 });
  const best = Math.max(...state.order.map((p) => scores[p]));
  say(state, `Round ${state.round} over. ${state.order.filter((p) => scores[p] === best && best > 0).map((p) => nameOf(state, p)).join(' & ') || 'Nobody'} scored the most (${best}).`);
  const top = Math.max(...state.order.map((p) => state.totals[p]));
  if (top >= state.opts.target) {
    state.finished = true;
    state.phase = 'finished';
    state.winners = state.order.filter((p) => state.totals[p] === top);
    say(state, `🏆 ${state.winners.map((p) => nameOf(state, p)).join(' & ')} win${state.winners.length > 1 ? '' : 's'} with ${top} points!`);
  }
}

function handle(state, pid, action) {
  if (!state.order.includes(pid)) return { error: "You're not in this game." };
  if (state.finished) return { error: 'The game is over.' };
  const a = action || {};
  switch (a.type) {
    case 'hit':
    case 'stay': {
      if (state.phase !== 'play' || state.pending || state.queue.length) return { error: 'Wait a moment.' };
      if (state.turn !== pid) return { error: "It's not your turn." };
      const s = seat(state, pid);
      if (a.type === 'stay') {
        if (s.nums.some((c) => c.sp === 'zero')) return { error: 'With The Zero you have to keep hitting!' };
        s.status = 'stayed';
        say(state, `✋ ${nameOf(state, pid)} stays with ${roundScore(s, state.brutal)} points.`);
      } else state.queue.push({ t: 'card', pid, seq: null });
      state.afterTurn = pid;
      run(state);
      return { ok: true };
    }
    case 'target': {
      const P = state.pending;
      if (!P) return { error: 'Nothing to choose.' };
      if (P.by !== pid) return { error: `Waiting for ${nameOf(state, P.by)} to choose.` };
      const r = applyChoice(state, a);
      if (r.ok) run(state);
      return r;
    }
    case 'next': {
      if (state.phase !== 'roundEnd') return { error: 'The round is still going.' };
      for (const s of Object.values(state.seats)) state.discard.push(...s.nums, ...s.mods);
      startRound(state);
      return { ok: true };
    }
    default:
      return { error: 'Unknown action.' };
  }
}

function removePlayer(state, pid) {
  const i = state.order.indexOf(pid);
  if (i < 0) return;
  const wasTurn = state.turn === pid;
  const s = state.seats[pid];
  if (s) state.discard.push(...s.nums, ...s.mods);
  state.order.splice(i, 1);
  delete state.seats[pid];
  delete state.totals[pid];
  dropTasks(state, pid);
  for (const [id, seq] of Object.entries(state.seqs)) if (seq.pid === pid) { state.discard.push(...seq.held); delete state.seqs[id]; }
  if (state.order.length < 1) { state.finished = true; state.phase = 'finished'; state.winners = []; return; }
  if (state.dealer >= state.order.length) state.dealer = 0;
  if (state.flip7 === pid) state.flip7 = null;
  const P = state.pending;
  if (P) {
    if (P.by === pid) { if (P.card) state.discard.push(P.card); state.pending = null; }
    else {
      P.options = P.options.filter((p) => p !== pid);
      if (P.cards) P.cards = P.cards.filter((c) => c.pid !== pid);
      const dead = P.cards ? (!P.cards.length || (P.kind === 'swap' && new Set(P.cards.map((c) => c.pid)).size < 2)) : !P.options.length;
      if (dead) { if (P.card) state.discard.push(P.card); state.pending = null; }
    }
  }
  if (state.phase === 'roundEnd') return;
  if (state.afterTurn === pid) state.afterTurn = null;
  if (wasTurn) { state.turn = null; state.afterTurn = state.order[(i - 1 + state.order.length) % state.order.length]; }
  run(state);
}

// Exact chance that the next card busts each player still holding cards
function bustChances(state) {
  const pile = nextPile(state);
  const out = {};
  for (const p of state.order) {
    const s = state.seats[p];
    if (!s || s.status === 'bust' || !pile.length) { out[p] = 0; continue; }
    out[p] = pile.filter((c) => wouldBust(s.nums, c)).length / pile.length;
  }
  return out;
}

const cardView = (c) => ({ id: c.id, kind: c.kind, value: c.value, sp: c.sp || null, text: cardText(c) });
function view(state, pid) {
  const P = state.pending;
  return {
    type: 'flip7',
    variant: state.variant,
    brutal: state.brutal,
    order: state.order,
    opts: state.opts,
    round: state.round,
    phase: state.phase,
    dealer: state.order[state.dealer],
    turn: state.turn,
    myTurn: state.phase === 'play' && state.turn === pid && !P && !state.queue.length,
    pending: P ? { by: P.by, kind: P.kind, options: P.options, cards: P.cards || null, card: P.card ? cardView(P.card) : null } : null,
    mustChoose: !!(P && P.by === pid),
    seats: Object.fromEntries(state.order.map((p) => {
      const s = state.seats[p];
      return [p, { nums: s.nums.map(cardView), mods: s.mods.map(cardView), status: s.status, flip7: s.flip7, pen15: s.pen15, gave15: s.gave15,
        zero: s.nums.some((c) => c.sp === 'zero'), score: roundScore(s, state.brutal) }];
    })),
    totals: state.totals,
    target: state.opts.target,
    deckCount: state.deck.length,
    discardCount: state.discard.length,
    last: state.last ? { pid: state.last.pid, text: cardText(state.last.card), kind: state.last.card.kind, value: state.last.card.value, sp: state.last.card.sp || null, what: state.last.what || null, n: state.last.n } : null,
    history: state.history.slice(-10),
    log: state.log.slice(-12),
    finished: state.finished,
    winners: state.winners,
    bust: bustChances(state),
    pileLeft: nextPile(state).length,
  };
}

module.exports = { create, handle, view, removePlayer, roundScore, newDeck, wouldBust, lineBusts, cardText, ACTION_NAME, _startRound: startRound };
