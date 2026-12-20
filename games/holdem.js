// Texas Hold 'Em poker (pretend chips only). 2–9 players.
// - Everyone gets 2 cards face down. Five shared cards come face up in the middle: three (the
//   flop), then one (the turn), then one (the river). Your hand is the best 5 of your 2 + the 5.
// - The dealer button moves one seat each hand. The two players after it post the small and
//   big blinds. (With two players, the dealer is the small blind and acts first before the flop.)
// - Betting rounds: before the flop (starting after the big blind), and after the flop, turn and
//   river (starting after the dealer). Fold, check, call, bet or raise. A raise must be at least
//   as big as the last bet or raise, unless it's all your chips (all-in).
// - All-in players can only win what they matched from each other player (side pots).
// - Host options:
//     mode: 'tournament' — blinds go up every `blindsUp` hands; lose all your chips and you're
//           out; the last player with chips wins.
//           'rebuy' — run out of chips and you buy back in at the next hand; play as long as you
//           like (the host ends the game). Rankings count rebuys.
//     chips: starting chips (blinds start at 1/100 and 1/50 of that).
const { shuffle } = require('./rng');
const { evaluate } = require('./pokerhands');
const { equity } = require('./bots/holdem');

// Your chance of winning, worked out by dealing the rest of the cards at random a few thousand
// times against the players still in the hand (whose cards nobody can see). Kept for each
// hand + board + number of opponents, so it's only worked out once per card dealt.
const ODDS_SIMS = Number(process.env.HOLDEM_ODDS_SIMS) || 1500;
const oddsCache = new Map();
function winChance(hole, board, opponents) {
  const key = `${hole.map((c) => c.r + c.s).join('')}|${board.map((c) => c.r + c.s).join('')}|${opponents}`;
  if (!oddsCache.has(key)) {
    if (oddsCache.size > 500) oddsCache.clear();
    oddsCache.set(key, Math.round(equity(hole, board, opponents, ODDS_SIMS) * 100));
  }
  return oddsCache.get(key);
}

const meta = {
  id: 'holdem',
  name: "Texas Hold 'Em",
  minPlayers: 2,
  maxPlayers: 9,
  defaultOptions: { mode: 'tournament', chips: 1000, blindsUp: 10, odds: 'on' },
};
const CHIP_CHOICES = [1000, 2000, 5000];
const BLIND_STEPS = [0, 5, 10, 20];
const LEVELS = [1, 1.5, 2, 3, 4, 6, 8, 10, 15, 20, 30, 40, 60, 80, 100, 150, 200];
const SUITS = ['S', 'H', 'D', 'C'];

function create(playerIds, options = {}) {
  const mode = options.mode === 'rebuy' ? 'rebuy' : 'tournament';
  const chips = CHIP_CHOICES.includes(Number(options.chips)) ? Number(options.chips) : 1000;
  let blindsUp = BLIND_STEPS.includes(Number(options.blindsUp)) ? Number(options.blindsUp) : 10;
  if (options.blindsUp === undefined && mode === 'rebuy') blindsUp = 0;
  const state = {
    type: 'holdem',
    order: [...playerIds],
    opts: { mode, chips, blindsUp, odds: options.odds === 'off' ? 'off' : 'on' },
    stacks: Object.fromEntries(playerIds.map((id) => [id, chips])),
    rebuys: Object.fromEntries(playerIds.map((id) => [id, 0])),
    out: [], // tournament: players knocked out, in order
    button: null,
    handNo: 0,
    level: 0,
    finished: false,
    log: [],
    results: null,
  };
  deal(state);
  return state;
}

const nameOf = (state, pid) => (state.names && state.names[pid]) || 'Someone';
const say = (state, text) => { state.log.push(text); if (state.log.length > 40) state.log.shift(); };
const fmt = (n) => n.toLocaleString('en-US');

function blindsFor(state) {
  const base = state.opts.chips / 50;
  const m = LEVELS[Math.min(state.level, LEVELS.length - 1)];
  const bb = Math.round(base * m);
  return { bb, sb: Math.floor(bb / 2) };
}

// Seats after `pid` (wrapping), in order, matching `pred`.
function seatsAfter(state, pid, pred) {
  const n = state.order.length;
  const start = Math.max(0, state.order.indexOf(pid));
  const out = [];
  for (let k = 1; k <= n; k++) {
    const id = state.order[(start + k) % n];
    if (pred(id)) out.push(id);
  }
  return out;
}

const inHand = (state, id) => state.dealt.includes(id) && !state.folded[id];
const canAct = (state, id) => inHand(state, id) && !state.allIn[id] && state.stacks[id] > 0;

function deal(state) {
  if (state.opts.mode === 'rebuy') {
    for (const id of state.order) {
      if (state.stacks[id] <= 0) {
        state.stacks[id] = state.opts.chips;
        state.rebuys[id] += 1;
        say(state, `${nameOf(state, id)} bought back in with ${fmt(state.opts.chips)} chips.`);
      }
    }
  }
  const active = state.order.filter((id) => state.stacks[id] > 0);
  if (active.length < 2) { finish(state); return; }
  state.handNo += 1;
  const oldLevel = state.level;
  state.level = state.opts.blindsUp ? Math.floor((state.handNo - 1) / state.opts.blindsUp) : 0;
  const { bb, sb } = blindsFor(state);
  state.bb = bb; state.sb = sb;
  if (state.level > oldLevel) say(state, `Blinds go up to ${fmt(sb)}/${fmt(bb)}!`);

  // Move the button to the next player with chips.
  if (state.button === null || !state.order.includes(state.button)) state.button = active[Math.floor(Math.random() * active.length)];
  else state.button = seatsAfter(state, state.button, (id) => state.stacks[id] > 0)[0];

  const deck = [];
  for (const s of SUITS) for (let r = 2; r <= 14; r++) deck.push({ s, r });
  shuffle(deck);
  state.deck = deck;
  state.dealt = [state.button, ...seatsAfter(state, state.button, (id) => state.stacks[id] > 0 && id !== state.button)];
  state.holes = {};
  for (const id of state.dealt) state.holes[id] = [deck.pop(), deck.pop()];
  state.board = [];
  state.folded = {};
  state.allIn = {};
  state.bets = Object.fromEntries(state.dealt.map((id) => [id, 0]));
  state.contrib = Object.fromEntries(state.dealt.map((id) => [id, 0]));
  state.acted = {};
  state.street = 'preflop';
  state.phase = 'betting';
  state.results = null;
  state.lastAction = null;

  const headsUp = state.dealt.length === 2;
  state.sbPid = headsUp ? state.button : state.dealt[1];
  state.bbPid = headsUp ? state.dealt[1] : state.dealt[2];
  post(state, state.sbPid, sb);
  post(state, state.bbPid, bb);
  state.currentBet = bb;
  state.minRaise = bb;
  const first = seatsAfter(state, state.bbPid, (id) => canAct(state, id))[0];
  state.toAct = first || null;
  settle(state);
}

function post(state, pid, amount) {
  const a = Math.min(amount, state.stacks[pid]);
  state.stacks[pid] -= a;
  state.bets[pid] += a;
  state.contrib[pid] += a;
  if (state.stacks[pid] === 0) state.allIn[pid] = true;
  return a;
}

function roundComplete(state) {
  const actors = state.dealt.filter((id) => canAct(state, id));
  if (!actors.length) return true;
  // Only one player can still bet: they're done unless they still face a bet.
  if (actors.length === 1) return state.bets[actors[0]] >= state.currentBet;
  return actors.every((id) => state.acted[id] && state.bets[id] === state.currentBet);
}

// After every action (and at the start of a hand / street): move the hand along.
function settle(state) {
  for (;;) {
    const live = state.dealt.filter((id) => inHand(state, id));
    if (live.length === 1) { awardUncontested(state, live[0]); return; }
    if (!roundComplete(state)) {
      const needs = (id) => canAct(state, id) && (!state.acted[id] || state.bets[id] < state.currentBet);
      if (!state.toAct || !needs(state.toAct)) {
        const from = state.toAct || state.button;
        state.toAct = seatsAfter(state, from, needs)[0] || null;
      }
      if (state.toAct) return;
    }
    // Betting round over.
    returnUncalled(state);
    for (const id of state.dealt) state.bets[id] = 0;
    state.currentBet = 0;
    state.minRaise = state.bb;
    state.acted = {};
    if (state.street === 'river') { showdown(state); return; }
    if (state.street === 'preflop') { state.board.push(state.deck.pop(), state.deck.pop(), state.deck.pop()); state.street = 'flop'; }
    else if (state.street === 'flop') { state.board.push(state.deck.pop()); state.street = 'turn'; }
    else { state.board.push(state.deck.pop()); state.street = 'river'; }
    state.toAct = seatsAfter(state, state.button, (id) => canAct(state, id))[0] || null;
    if (state.dealt.filter((id) => canAct(state, id)).length < 2) {
      state.toAct = null; // everyone (or all but one) is all-in: deal out the rest
      continue;
    }
    return;
  }
}

// A bet nobody else matched comes back to the player who made it.
function returnUncalled(state) {
  const ids = state.dealt;
  let top = null;
  for (const id of ids) if (top === null || state.bets[id] > state.bets[top]) top = id;
  if (top === null) return;
  const second = Math.max(0, ...ids.filter((id) => id !== top).map((id) => state.bets[id]));
  const extra = state.bets[top] - second;
  if (extra > 0) {
    state.bets[top] -= extra;
    state.contrib[top] -= extra;
    state.stacks[top] += extra;
    if (state.stacks[top] > 0) delete state.allIn[top];
  }
}

const potTotal = (state) => Object.values(state.contrib).reduce((a, b) => a + b, 0);

function awardUncontested(state, pid) {
  returnUncalled(state);
  const pot = potTotal(state);
  state.stacks[pid] += pot;
  say(state, `${nameOf(state, pid)} wins ${fmt(pot)} — everyone else folded.`);
  state.results = { pots: [{ amount: pot, winners: [pid], hand: null }], shown: {}, uncontested: pid, board: [...state.board] };
  endHand(state);
}

function showdown(state) {
  const live = state.dealt.filter((id) => inHand(state, id));
  const hands = {};
  for (const id of live) hands[id] = evaluate([...state.holes[id], ...state.board]);
  const levels = [...new Set(state.dealt.map((id) => state.contrib[id]).filter((x) => x > 0))].sort((a, b) => a - b);
  const pots = [];
  let prev = 0;
  for (const lvl of levels) {
    let amount = 0;
    for (const id of state.dealt) amount += Math.min(state.contrib[id], lvl) - Math.min(state.contrib[id], prev);
    let eligible = live.filter((id) => state.contrib[id] >= lvl);
    if (!eligible.length) eligible = live; // shouldn't happen once uncalled bets are returned
    if (amount > 0) {
      const last = pots[pots.length - 1];
      if (last && last.eligible.length === eligible.length && last.eligible.every((x) => eligible.includes(x))) last.amount += amount;
      else pots.push({ amount, eligible });
    }
    prev = lvl;
  }
  const order = [...seatsAfter(state, state.button, () => true)];
  const out = [];
  for (const p of pots) {
    const best = Math.max(...p.eligible.map((id) => hands[id].score));
    const winners = order.filter((id) => p.eligible.includes(id) && hands[id].score === best);
    const share = Math.floor(p.amount / winners.length);
    let rem = p.amount - share * winners.length;
    for (const w of winners) { state.stacks[w] += share + (rem > 0 ? 1 : 0); if (rem > 0) rem -= 1; }
    out.push({ amount: p.amount, winners, hand: hands[winners[0]].name });
  }
  out.forEach((p, i) => {
    const label = out.length > 1 ? (i === 0 ? 'the main pot' : `side pot ${i}`) : 'the pot';
    say(state, `${p.winners.map((w) => nameOf(state, w)).join(' & ')} ${p.winners.length > 1 ? 'split' : 'wins'} ${label} (${fmt(p.amount)}) with ${p.hand}.`);
  });
  state.results = {
    pots: out,
    shown: Object.fromEntries(live.map((id) => [id, { cards: state.holes[id], name: hands[id].name, best: hands[id].best }])),
    board: [...state.board],
  };
  endHand(state);
}

function endHand(state) {
  state.phase = 'roundEnd';
  state.toAct = null;
  if (state.opts.mode === 'tournament') {
    // Knocked out this hand (smaller starting stacks go out first).
    const busted = state.dealt.filter((id) => state.stacks[id] === 0 && !state.out.includes(id))
      .sort((a, b) => state.contrib[a] - state.contrib[b]);
    for (const id of busted) { state.out.push(id); say(state, `${nameOf(state, id)} is out of chips!`); }
    const alive = state.order.filter((id) => state.stacks[id] > 0);
    if (alive.length < 2) finish(state);
  }
}

function finish(state) {
  state.finished = true;
  state.phase = 'finished';
  state.toAct = null;
  const alive = state.order.filter((id) => state.stacks[id] > 0);
  if (state.opts.mode === 'tournament' && alive.length === 1) state.winners = alive;
  else {
    const net = (id) => state.stacks[id] - state.opts.chips * (1 + (state.rebuys[id] || 0));
    const best = Math.max(...state.order.map(net));
    state.winners = state.order.filter((id) => net(id) === best);
  }
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  if (!state.order.includes(pid)) return { error: "You're not in this game." };
  const a = action || {};
  if (a.type === 'next') {
    if (state.phase !== 'roundEnd') return { error: 'The hand is still going.' };
    deal(state);
    return { ok: true };
  }
  if (state.phase !== 'betting') return { error: 'Wait for the next hand.' };
  if (state.toAct !== pid) return { error: "It's not your turn." };
  const toCall = Math.min(state.currentBet - state.bets[pid], state.stacks[pid]);

  switch (a.type) {
    case 'fold':
      state.folded[pid] = true;
      state.acted[pid] = true;
      state.lastAction = { pid, text: 'Fold' };
      say(state, `${nameOf(state, pid)} folds.`);
      break;
    case 'check':
      if (state.bets[pid] < state.currentBet) return { error: `You need to call ${fmt(toCall)} or fold.` };
      state.acted[pid] = true;
      state.lastAction = { pid, text: 'Check' };
      break;
    case 'call': {
      if (toCall <= 0) return { error: 'Nothing to call — you can check.' };
      post(state, pid, toCall);
      state.acted[pid] = true;
      state.lastAction = { pid, text: state.allIn[pid] ? 'All-in' : `Call ${fmt(toCall)}` };
      if (state.allIn[pid]) say(state, `${nameOf(state, pid)} calls all-in for ${fmt(toCall)}.`);
      break;
    }
    case 'raise': {
      const to = Number(a.to);
      const maxTo = state.bets[pid] + state.stacks[pid];
      if (!Number.isInteger(to) || to <= state.currentBet) return { error: 'Pick an amount bigger than the current bet.' };
      if (to > maxTo) return { error: "You don't have that many chips." };
      if (state.acted[pid] && state.bets[pid] < state.currentBet) {
        return { error: "The last all-in wasn't a full raise, so you can only call or fold." };
      }
      if (maxTo <= state.currentBet) return { error: "You don't have enough chips to raise — you can call all-in." };
      const minTo = state.currentBet + state.minRaise;
      if (to < minTo && to !== maxTo) return { error: `The smallest ${state.currentBet ? 'raise' : 'bet'} is to ${fmt(minTo)} (or go all-in).` };
      const raiseBy = to - state.currentBet;
      const wasBet = state.currentBet === 0;
      post(state, pid, to - state.bets[pid]);
      if (raiseBy >= state.minRaise) { state.minRaise = raiseBy; state.acted = { [pid]: true }; }
      else state.acted[pid] = true; // a short all-in doesn't reopen the betting
      state.currentBet = to;
      const verb = state.allIn[pid] ? 'All-in' : wasBet ? 'Bet' : 'Raise to';
      state.lastAction = { pid, text: `${verb} ${fmt(to)}` };
      say(state, `${nameOf(state, pid)} ${state.allIn[pid] ? 'goes all-in' : wasBet ? 'bets' : 'raises to'} ${fmt(to)}.`);
      break;
    }
    default:
      return { error: 'Unknown action.' };
  }
  state.toAct = pid;
  settle(state);
  return { ok: true };
}

function removePlayer(state, pid) {
  const idx = state.order.indexOf(pid);
  if (idx < 0) return;
  if (!state.finished && state.phase === 'betting' && state.dealt.includes(pid) && !state.folded[pid]) {
    state.folded[pid] = true;
    state.acted[pid] = true;
    say(state, `${nameOf(state, pid)} left and folds.`);
    if (state.toAct === pid) settle(state);
    else if (state.dealt.filter((id) => inHand(state, id)).length === 1) settle(state);
  }
  if (state.button === pid) {
    const n = state.order.length;
    state.button = n > 1 ? state.order[(idx - 1 + n) % n] : null;
  }
  if (state.toAct === pid) state.toAct = seatsAfter(state, pid, (id) => canAct(state, id) && id !== pid)[0] || null;
  state.order.splice(idx, 1);
  delete state.stacks[pid];
  state.out = state.out.filter((id) => id !== pid);
  if (state.button === pid) state.button = state.order[0] || null;
  if (!state.finished && state.order.filter((id) => state.stacks[id] > 0 || state.opts.mode === 'rebuy').length < 2) {
    state.aborted = state.order.length < 2;
    finish(state);
  }
}

function view(state, pid) {
  const me = state.order.includes(pid) ? pid : null;
  const betting = state.phase === 'betting';
  const myTurn = betting && state.toAct === pid;
  let actions = null;
  if (myTurn) {
    const toCall = Math.min(state.currentBet - state.bets[pid], state.stacks[pid]);
    const maxTo = state.bets[pid] + state.stacks[pid];
    const blockedRaise = state.acted[pid] && state.bets[pid] < state.currentBet;
    const canRaise = !blockedRaise && maxTo > state.currentBet && state.dealt.some((id) => id !== pid && canAct(state, id));
    actions = {
      toCall,
      canCheck: toCall === 0,
      canRaise,
      minTo: Math.min(state.currentBet + state.minRaise, maxTo),
      maxTo,
      isBet: state.currentBet === 0,
    };
  }
  const shown = state.results ? state.results.shown : {};
  let odds = null;
  const hole = me && state.holes && state.holes[pid];
  // (bots work out their own chances, so they're skipped here)
  if (hole && betting && inHand(state, pid) && !(state.botIds || []).includes(pid)) {
    const opponents = state.dealt.filter((id) => id !== pid && inHand(state, id)).length;
    const made = evaluate([...hole, ...(state.board || [])]);
    odds = { win: opponents ? winChance(hole, state.board || [], opponents) : 100, opponents, made: made.name, cat: made.cat, shown: state.opts.odds !== 'off' };
    if (!odds.shown) { delete odds.win; }
  }
  return {
    type: 'holdem',
    order: state.order,
    opts: state.opts,
    handNo: state.handNo,
    blinds: { sb: state.sb, bb: state.bb },
    nextLevelIn: state.opts.blindsUp ? state.opts.blindsUp - ((state.handNo - 1) % state.opts.blindsUp) : null,
    nextBlinds: state.opts.blindsUp ? (() => { const s = { ...state, level: state.level + 1 }; return blindsFor(s); })() : null,
    phase: state.phase,
    street: state.street,
    button: state.button,
    sbPid: state.sbPid,
    bbPid: state.bbPid,
    dealt: state.dealt || [],
    board: state.board || [],
    stacks: state.stacks,
    bets: state.bets || {},
    contrib: state.contrib || {},
    pot: state.contrib && state.phase === 'betting' ? potTotal(state) : 0,
    folded: state.folded || {},
    allIn: state.allIn || {},
    toAct: state.toAct,
    current: state.toAct,
    myTurn,
    actions,
    myCards: me && state.holes && state.holes[pid] ? state.holes[pid] : null,
    odds,
    shown,
    lastAction: state.lastAction,
    results: state.results ? { pots: state.results.pots, uncontested: state.results.uncontested || null } : null,
    out: state.out,
    rebuys: state.rebuys,
    log: state.log.slice(-6),
    finished: state.finished,
    aborted: !!state.aborted,
    winners: state.finished ? state.winners : null,
  };
}

module.exports = { meta, create, handle, view, removePlayer, potTotal };
