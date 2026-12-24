// Spades — server-authoritative rules.
//
// 4 players in two partnerships (partners sit across: seats 0 & 2 vs 1 & 3).
// 13 cards each. Bidding starts left of the dealer. Spades are always trump.
// You must follow suit if you can. Spades can't be led until a spade has been
// played on another suit ("broken"), unless you hold nothing but spades.
//
// Scoring (per partnership):
//   - Contract = the partners' bids added together (nil bids don't count).
//   - Make it: 10 points per trick bid, +1 per extra trick ("bag").
//   - Miss it: lose 10 points per trick bid.
//   - Every 10 bags: lose 100 points (and the bag count drops by 10).
//   - Nil (bid 0): +100 if you take no tricks, -100 if you take any.
//     Tricks taken by a nil bidder don't help the partner's contract; they count as bags.
//   - Blind nil: bid nil before looking at your cards: +200 / -200.
//   - House rule "10 for 200" (host option ten200 = 'on'): a team that bids 10 or more
//     together scores 200 if it makes it (plus bags) and loses 200 if it doesn't.
// Host options: nil = 'none' | 'nil' | 'blind'; target = 250 | 300 | 500; ten200 = 'off' | 'on'.
// The game ends after a hand where a team reaches the target or drops to -200.
// Higher score wins; if the scores are tied, play another hand.

const { shuffle, randInt } = require('./rng');

const SUITS = ['S', 'H', 'C', 'D'];
const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const LOSE_AT = -200;

const meta = {
  id: 'spades',
  name: 'Spades',
  minPlayers: 4,
  maxPlayers: 4,
  defaultOptions: { nil: 'nil', target: 500, partner: 'auto', ten200: 'off' }, // partner: the host's partner (a player id), or 'auto'
};

const cardId = (c) => `${c.r}${c.s}`;

function sortHand(hand) {
  const order = { S: 0, H: 1, C: 2, D: 3 };
  return hand.sort((a, b) => order[a.s] - order[b.s] || b.r - a.r);
}

function create(playerIds, options = {}) {
  const { partner, ...rest } = options; // seating is decided by the server before create()
  const opts = { ...meta.defaultOptions, ...rest };
  delete opts.partner;
  if (!['none', 'nil', 'blind'].includes(opts.nil)) opts.nil = 'nil';
  opts.target = [250, 300, 500].includes(Number(opts.target)) ? Number(opts.target) : 500;
  opts.ten200 = opts.ten200 === 'on' ? 'on' : 'off';
  const order = [...playerIds];
  const state = {
    type: 'spades',
    order,
    opts,
    teams: [[order[0], order[2]], [order[1], order[3]]],
    score: [0, 0],
    bags: [0, 0],
    hand: 0,
    dealer: randInt(4),
    history: [],
    finished: false,
  };
  deal(state);
  return state;
}

const teamOf = (state, pid) => (state.teams[0].includes(pid) ? 0 : 1);

function deal(state) {
  state.hand += 1;
  const deck = [];
  SUITS.forEach((s) => RANKS.forEach((r) => deck.push({ s, r })));
  shuffle(deck);
  state.hands = {};
  state.order.forEach((id) => { state.hands[id] = []; });
  for (let k = 0; k < 52; k++) state.hands[state.order[(state.dealer + 1 + k) % 4]].push(deck[k]);
  state.order.forEach((id) => sortHand(state.hands[id]));
  state.bids = {};
  state.blind = {};
  state.revealed = {};
  state.tricks = {};
  state.order.forEach((id) => {
    state.bids[id] = null;
    state.blind[id] = false;
    state.revealed[id] = state.opts.nil !== 'blind'; // with blind nil on, cards start face down
    state.tricks[id] = 0;
  });
  state.phase = 'bidding';
  state.turn = (state.dealer + 1) % 4;
  state.leader = state.turn;
  state.trick = [];
  state.trickWinner = null;
  state.lastTrick = null;
  state.played = []; // every card played this hand, in order (public — anyone at the table can see it)
  state.spadesBroken = false;
}

function playable(state, pid) {
  if (state.phase !== 'playing' || state.order[state.turn] !== pid) return [];
  const hand = state.hands[pid];
  if (state.trick.length === 0) {
    const nonSpades = hand.filter((c) => c.s !== 'S');
    if (!state.spadesBroken && nonSpades.length) return nonSpades.map(cardId);
    return hand.map(cardId);
  }
  const lead = state.trick[0].card.s;
  const follow = hand.filter((c) => c.s === lead);
  return (follow.length ? follow : hand).map(cardId);
}

function beats(a, b, lead) {
  if (a.s === b.s) return a.r > b.r;
  if (a.s === 'S') return true;
  if (b.s === 'S') return false;
  return a.s === lead;
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  const me = state.order.indexOf(pid);
  if (me < 0) return { error: "You're not in this game." };

  switch (action.type) {
    case 'reveal': {
      if (state.revealed[pid]) return { ok: true };
      if (state.bids[pid] !== null) return { error: 'Already bid.' };
      state.revealed[pid] = true;
      return { ok: true };
    }
    case 'bid': {
      if (state.phase !== 'bidding') return { error: 'Not bidding now.' };
      if (state.turn !== me) return { error: "It's not your turn to bid." };
      const b = action.bid;
      const blind = !!action.blind;
      if (!Number.isInteger(b) || b < 0 || b > 13) return { error: 'Invalid bid.' };
      if (blind) {
        if (state.opts.nil !== 'blind') return { error: 'Blind nil is turned off.' };
        if (state.revealed[pid]) return { error: "You've already looked at your cards — blind nil isn't allowed." };
        if (b !== 0) return { error: 'A blind bid must be nil.' };
      } else {
        if (!state.revealed[pid]) return { error: 'Look at your cards first (or bid blind nil).' };
        if (b === 0 && state.opts.nil === 'none') return { error: 'Nil bids are turned off — bid at least 1.' };
      }
      state.bids[pid] = b;
      state.blind[pid] = blind;
      state.revealed[pid] = true;
      if (state.order.every((id) => state.bids[id] !== null)) {
        state.phase = 'playing';
        state.turn = state.leader;
      } else {
        state.turn = (state.turn + 1) % 4;
      }
      return { ok: true };
    }
    case 'play': {
      if (state.phase !== 'playing') return { error: 'Not time to play a card.' };
      if (state.turn !== me) return { error: "It's not your turn." };
      const legal = playable(state, pid);
      if (!legal.includes(action.card)) {
        if (state.trick.length === 0) return { error: "Spades haven't been broken yet — lead another suit." };
        return { error: 'You must follow suit if you can.' };
      }
      const hand = state.hands[pid];
      const [card] = hand.splice(hand.findIndex((c) => cardId(c) === action.card), 1);
      (state.played = state.played || []).push({ pid, c: cardId(card), lead: state.trick.length ? state.trick[0].card.s : card.s });
      if (card.s === 'S' && state.trick.length > 0 && state.trick[0].card.s !== 'S') state.spadesBroken = true;
      if (card.s === 'S' && state.trick.length === 0) state.spadesBroken = true;
      state.trick.push({ pid, card });
      if (state.trick.length < 4) {
        state.turn = (state.turn + 1) % 4;
        return { ok: true };
      }
      const lead = state.trick[0].card.s;
      let best = state.trick[0];
      for (const t of state.trick.slice(1)) if (beats(t.card, best.card, lead)) best = t;
      state.tricks[best.pid] += 1;
      state.trickWinner = best.pid;
      state.phase = 'trickEnd';
      return { ok: true, pause: 1800 };
    }
    case 'next': {
      if (state.phase !== 'roundEnd') return { error: 'Not yet.' };
      state.dealer = (state.dealer + 1) % 4;
      deal(state);
      return { ok: true };
    }
    default:
      return { error: 'Unknown action.' };
  }
}

function scoreHand(state) {
  const result = { teams: [] };
  for (let t = 0; t < 2; t++) {
    const members = state.teams[t];
    let points = 0;
    let bagsAdded = 0;
    const nils = [];
    let contract = 0;
    let made = 0;
    let nilTricks = 0;
    for (const id of members) {
      if (state.bids[id] === 0) {
        const worth = state.blind[id] ? 200 : 100;
        const ok = state.tricks[id] === 0;
        points += ok ? worth : -worth;
        nils.push({ id, blind: state.blind[id], ok, pts: ok ? worth : -worth });
        nilTricks += state.tricks[id];
      } else {
        contract += state.bids[id];
        made += state.tricks[id];
      }
    }
    // Contract: 10 per trick bid if made, minus 10 per trick bid if not.
    let contractPts = 0;
    const big = state.opts.ten200 === 'on' && contract >= 10; // house rule: 10 for 200
    if (contract > 0) {
      if (made >= contract) {
        contractPts = big ? 200 : contract * 10;
        bagsAdded += made - contract;
      } else {
        contractPts = big ? -200 : -contract * 10;
      }
    } else {
      bagsAdded += made; // both partners bid nil: any tricks are bags
    }
    bagsAdded += nilTricks; // tricks taken by a nil bidder are bags
    const bagPts = bagsAdded; // +1 point per bag
    points += contractPts + bagPts;
    let bags = state.bags[t] + bagsAdded;
    let bagPenalty = 0;
    while (bags >= 10) { bags -= 10; bagPenalty -= 100; }
    points += bagPenalty;
    state.bags[t] = bags;
    state.score[t] += points;
    result.teams.push({ contract, made, ten200: big, contractPts, bagPts, nils, bagsAdded, bagPenalty, points, total: state.score[t], bags });
  }
  return result;
}

function resume(state) {
  if (state.phase !== 'trickEnd') return;
  const winnerIdx = state.order.indexOf(state.trickWinner);
  state.lastTrick = { cards: state.trick, winner: state.trickWinner };
  state.trick = [];
  state.trickWinner = null;
  if (state.hands[state.order[0]].length > 0) {
    state.phase = 'playing';
    state.turn = winnerIdx;
    return;
  }
  const res = scoreHand(state);
  state.history.push({
    hand: state.hand,
    bids: { ...state.bids },
    blind: { ...state.blind },
    tricks: { ...state.tricks },
    teams: res.teams,
  });
  const [a, b] = state.score;
  const target = state.opts.target;
  const over = a >= target || b >= target || a <= LOSE_AT || b <= LOSE_AT;
  if (over && a !== b) {
    state.finished = true;
    state.phase = 'finished';
    state.winningTeam = a > b ? 0 : 1;
  } else {
    state.phase = 'roundEnd';
  }
}

function view(state, pid) {
  const me = state.order.indexOf(pid);
  const handCounts = {};
  state.order.forEach((id) => { handCounts[id] = state.hands[id].length; });
  const myTeam = me >= 0 ? teamOf(state, pid) : null;
  const current = ['bidding', 'playing'].includes(state.phase) ? state.order[state.turn] : null;
  const showHand = me >= 0 && state.revealed[pid];
  return {
    type: 'spades',
    order: state.order,
    opts: state.opts,
    teams: state.teams,
    myTeam,
    partner: me >= 0 ? state.order[(me + 2) % 4] : null,
    score: state.score,
    bags: state.bags,
    hand: state.hand,
    dealer: state.order[state.dealer],
    phase: state.phase,
    current,
    myTurn: current === pid,
    bids: state.bids,
    blind: state.blind,
    tricks: state.tricks,
    trick: state.trick,
    trickWinner: state.trickWinner,
    lastTrick: state.lastTrick,
    spadesBroken: state.spadesBroken,
    played: state.played || [],
    revealed: me >= 0 ? !!state.revealed[pid] : true,
    myCards: showHand ? state.hands[pid] : null,
    handCounts,
    playable: me >= 0 ? playable(state, pid) : [],
    history: state.history,
    finished: state.finished,
    aborted: !!state.aborted,
    winningTeam: state.finished ? state.winningTeam ?? null : null,
    winners: state.finished && state.winningTeam !== undefined ? state.teams[state.winningTeam] : null,
    seatsFromMe: me < 0 ? state.order : [0, 1, 2, 3].map((k) => state.order[(me + k) % 4]),
  };
}

function removePlayer(state, pid) {
  if (!state.order.includes(pid) || state.finished) return;
  state.finished = true;
  state.aborted = true;
  state.phase = 'finished';
}

module.exports = { meta, create, handle, resume, view, removePlayer, scoreHand, playable };
