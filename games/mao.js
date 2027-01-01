// Mao — the card game with secret rules. 3–10 players.
//
// The only rules anyone is told: play a card that matches the top card's suit or number,
// or draw a card. Everything else is a secret, learned from penalties. Break a rule and you
// get a penalty card with a short hint ("Bad card", "Failure to say the right thing",
// "Talking") — never the rule itself.
//
// Hidden rules in play from the start:
//   - Play a spade: say "Spades".
//   - Play a 7: say "Have a nice day" ("Have a very nice day" if it goes on another 7).
//   - Play an Ace: the next player is skipped. Play an 8: the direction reverses.
//   - Play your second-to-last card (one left): say "Mao".
// "Saying" something = tapping phrase buttons before playing a card. Saying things you
// didn't need to = "Talking". Phrases are heard by everyone.
//
// First to get rid of their cards wins the round (a penalty on your last card means you
// didn't). The winner secretly adds one more rule from a list, and the game enforces it.
// After the set number of rounds (host option 3/5/7), most rounds won wins. All the rules
// are revealed at the end.
const { shuffle } = require('./rng');

const meta = {
  id: 'mao',
  name: 'Mao',
  minPlayers: 3,
  maxPlayers: 10,
  defaultOptions: { rounds: 5 },
};

const SUIT_NAME = { S: 'Spades', H: 'Hearts', C: 'Clubs', D: 'Diamonds' };
const RANK = (r) => ({ 11: 'J', 12: 'Q', 13: 'K', 14: 'A' }[r] || String(r));
const SUIT_SYM = { S: '♠', H: '♥', C: '♣', D: '♦' };
const cardName = (c) => `${RANK(c.r)}${SUIT_SYM[c.s]}`;
const red = (c) => c.s === 'H' || c.s === 'D';

// Every rule the game knows. kind: 'say' (phrase(card, ctx) → the phrase needed, or null),
// 'effect' (what happens when it's played), 'wild' (extra cards you're allowed to play).
// group is what the round winner sees in the list.
const RULES = [
  // The starting rules
  { id: 'spades', start: true, kind: 'say', text: 'Play a spade: say "Spades".', phrase: (c) => (c.s === 'S' ? 'Spades' : null) },
  { id: 'seven', start: true, kind: 'say', text: 'Play a 7: say "Have a nice day" ("Have a very nice day" on another 7).', phrase: (c, x) => (c.r === 7 ? (x.top && x.top.r === 7 ? 'Have a very nice day' : 'Have a nice day') : null) },
  { id: 'aceSkip', start: true, kind: 'effect', text: 'An Ace skips the next player.', when: (c) => c.r === 14, skip: 1 },
  { id: 'eightRev', start: true, kind: 'effect', text: 'An 8 reverses the direction of play.', when: (c) => c.r === 8, reverse: true },
  { id: 'mao', start: true, kind: 'say', text: 'When you play your second-to-last card: say "Mao".', phrase: (c, x) => (x.left === 1 ? 'Mao' : null) },
  // Rules a round winner can add
  { id: 'hearts', group: 'Say something', kind: 'say', text: 'Play a heart: say "Hearts".', phrase: (c) => (c.s === 'H' ? 'Hearts' : null) },
  { id: 'clubs', group: 'Say something', kind: 'say', text: 'Play a club: say "Clubs".', phrase: (c) => (c.s === 'C' ? 'Clubs' : null) },
  { id: 'diamonds', group: 'Say something', kind: 'say', text: 'Play a diamond: say "Diamonds".', phrase: (c) => (c.s === 'D' ? 'Diamonds' : null) },
  { id: 'king', group: 'Say something', kind: 'say', text: 'Play a King: say "All hail the King".', phrase: (c) => (c.r === 13 ? 'All hail the King' : null) },
  { id: 'queen', group: 'Say something', kind: 'say', text: 'Play a Queen: say "Long live the Queen".', phrase: (c) => (c.r === 12 ? 'Long live the Queen' : null) },
  { id: 'jack', group: 'Say something', kind: 'say', text: 'Play a Jack: say "Jack attack".', phrase: (c) => (c.r === 11 ? 'Jack attack' : null) },
  { id: 'ten', group: 'Say something', kind: 'say', text: 'Play a 10: say "Ten four".', phrase: (c) => (c.r === 10 ? 'Ten four' : null) },
  { id: 'nine', group: 'Say something', kind: 'say', text: 'Play a 9: say "Nine lives".', phrase: (c) => (c.r === 9 ? 'Nine lives' : null) },
  { id: 'snap', group: 'Say something', kind: 'say', text: 'Play the same number as the top card: say "Snap".', phrase: (c, x) => (x.top && x.top.r === c.r ? 'Snap' : null) },
  { id: 'thanks', group: 'Say something', kind: 'say', text: 'Play a card on a King: say "Thank you".', phrase: (c, x) => (x.top && x.top.r === 13 ? 'Thank you' : null) },
  { id: 'redRed', group: 'Say something', kind: 'say', text: 'Play a red card on a red card: say "Seeing red".', phrase: (c, x) => (x.top && red(c) && red(x.top) ? 'Seeing red' : null) },
  { id: 'kingSkip', group: 'Card effects', kind: 'effect', text: 'A King skips the next player.', when: (c) => c.r === 13, skip: 1 },
  { id: 'queenRev', group: 'Card effects', kind: 'effect', text: 'A Queen reverses the direction of play.', when: (c) => c.r === 12, reverse: true },
  { id: 'twoDraw', group: 'Card effects', kind: 'effect', text: 'A 2 makes the next player draw two cards.', when: (c) => c.r === 2, draw: 2 },
  { id: 'threeDraw', group: 'Card effects', kind: 'effect', text: 'A 3 makes the next player draw a card.', when: (c) => c.r === 3, draw: 1 },
  { id: 'fourAgain', group: 'Card effects', kind: 'effect', text: 'Play a 4: you go again.', when: (c) => c.r === 4, again: true },
  { id: 'sixSkip', group: 'Card effects', kind: 'effect', text: 'A 6 skips the next two players.', when: (c) => c.r === 6, skip: 2 },
  { id: 'jackWild', group: 'Extra plays', kind: 'wild', text: 'A Jack can be played on anything.', ok: (c) => c.r === 11 },
  { id: 'tenWild', group: 'Extra plays', kind: 'wild', text: 'A 10 can be played on anything.', ok: (c) => c.r === 10 },
  { id: 'color', group: 'Extra plays', kind: 'wild', text: 'Any card of the same color (red or black) can be played.', ok: (c, top) => red(c) === red(top) },
  { id: 'upDown', group: 'Extra plays', kind: 'wild', text: 'A card one higher or lower can be played (6 on a 7; an Ace is next to both K and 2).', ok: (c, top) => Math.abs(c.r - top.r) === 1 || (c.r === 14 && top.r === 2) || (c.r === 2 && top.r === 14) },
];
const RULE = Object.fromEntries(RULES.map((r) => [r.id, r]));
// Every phrase any rule could want, plus a few that no rule uses. All of them are always on
// the buttons, so the buttons don't give away which rules are in play.
const PHRASES = ['Spades', 'Hearts', 'Clubs', 'Diamonds', 'Have a nice day', 'Have a very nice day', 'Mao',
  'All hail the King', 'Long live the Queen', 'Jack attack', 'Ten four', 'Nine lives', 'Snap', 'Thank you', 'Seeing red', 'Sorry', 'Point of order'];
const HINT = { bad: 'Bad card', say: 'Failure to say the right thing', talk: 'Talking' };

const nameOf = (state, pid) => (state.names && state.names[pid]) || 'Someone';

function newDeck(decks) {
  const d = [];
  let n = 0;
  for (let k = 0; k < decks; k++) for (const s of 'SHCD') for (let r = 2; r <= 14; r++) d.push({ id: `m${n++}`, s, r });
  return shuffle(d);
}

function create(playerIds, options = {}) {
  const rounds = [3, 5, 7].includes(Number(options.rounds)) ? Number(options.rounds) : 5;
  const state = {
    type: 'mao',
    order: [...playerIds],
    opts: { rounds },
    rules: RULES.filter((r) => r.start).map((r) => ({ id: r.id, by: null, round: 0 })),
    wins: Object.fromEntries(playerIds.map((p) => [p, 0])),
    penalties: Object.fromEntries(playerIds.map((p) => [p, 0])),
    seen: {}, // how many times each rule has been shown at the table (for the bots' learning)
    round: 0,
    dealer: Math.floor(Math.random() * playerIds.length),
    hands: {},
    deck: [],
    pile: [],
    dir: 1,
    turn: null,
    phase: 'play',
    chooser: null,
    last: null,
    n: 0,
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

function startRound(state) {
  state.round += 1;
  const n = state.order.length;
  state.deck = newDeck(n >= 6 ? 2 : 1);
  state.pile = [];
  state.hands = {};
  const size = n >= 8 ? 5 : 7;
  for (const p of state.order) state.hands[p] = state.deck.splice(0, size);
  state.pile.push(state.deck.shift());
  state.dir = 1;
  state.dealer = (state.dealer + 1) % n;
  state.turn = state.order[(state.dealer + 1) % n];
  state.phase = 'play';
  state.chooser = null;
  state.last = null;
  say(state, `🃏 Round ${state.round} of ${state.opts.rounds}. The first card is ${cardName(state.pile[0])}.`);
}

function drawOne(state, pid) {
  if (!state.deck.length && state.pile.length > 1) {
    const top = state.pile.pop();
    state.deck = shuffle(state.pile);
    state.pile = [top];
  }
  const c = state.deck.shift();
  if (c) state.hands[pid].push(c);
  return c;
}
function penalize(state, pid, count) {
  for (let k = 0; k < count; k++) drawOne(state, pid);
  state.penalties[pid] = (state.penalties[pid] || 0) + count;
}

const active = (state, kind) => state.rules.map((x) => RULE[x.id]).filter((r) => r && (!kind || r.kind === kind));
function legal(state, card, top) {
  if (!top) return true;
  if (card.s === top.s || card.r === top.r) return true;
  return active(state, 'wild').some((r) => r.ok(card, top));
}
function step(state, from, k) {
  const n = state.order.length;
  const i = state.order.indexOf(from);
  return state.order[(((i + state.dir * k) % n) + n) % n];
}
const seen = (state, id) => { state.seen[id] = (state.seen[id] || 0) + 1; };

function play(state, pid, cardId, said) {
  const hand = state.hands[pid];
  const idx = hand.findIndex((c) => c.id === cardId);
  if (idx < 0) return { error: "You don't have that card." };
  const card = hand[idx];
  const top = state.pile[state.pile.length - 1];
  const words = [...new Set((Array.isArray(said) ? said : []).filter((w) => PHRASES.includes(w)))];
  const who = nameOf(state, pid);
  const spoken = words.length ? ` — “${words.join('”, “')}”` : '';
  state.n += 1;

  if (!legal(state, card, top)) {
    // The card goes back; a penalty card; your turn is over
    penalize(state, pid, 1);
    state.last = { n: state.n, pid, card, said: words, bad: true, hints: [HINT.bad] };
    say(state, `⚠️ ${who} tried ${cardName(card)}${spoken}. Penalty: ${HINT.bad}.`);
    state.turn = step(state, pid, 1);
    return { ok: true };
  }
  if (top && card.s !== top.s && card.r !== top.r) {
    for (const r of active(state, 'wild')) if (r.ok(card, top)) seen(state, r.id);
  }
  hand.splice(idx, 1);
  state.pile.push(card);
  const ctx = { top, left: hand.length };
  const needed = [];
  for (const r of active(state, 'say')) {
    const p = r.phrase(card, ctx);
    if (p) { needed.push(p); seen(state, r.id); }
  }
  const missing = needed.filter((p) => !words.includes(p));
  const extra = words.filter((w) => !needed.includes(w));
  const hints = [];
  if (missing.length) { penalize(state, pid, missing.length); for (let k = 0; k < missing.length; k++) hints.push(HINT.say); }
  if (extra.length) { penalize(state, pid, 1); hints.push(HINT.talk); }
  state.last = { n: state.n, pid, card, said: words, bad: false, hints };
  say(state, `${who} played ${cardName(card)}${spoken}.${hints.length ? ` Penalty: ${hints.join(', ')}.` : ''}`);

  // Won the round? (Only with an empty hand after any penalties.)
  if (!hand.length) { endRound(state, pid); return { ok: true }; }

  // Card effects
  let skip = 0;
  let draw = 0;
  let again = false;
  for (const r of active(state, 'effect')) {
    if (!r.when(card)) continue;
    seen(state, r.id);
    if (r.reverse) state.dir = -state.dir;
    skip += r.skip || 0;
    draw += r.draw || 0;
    if (r.again) again = true;
  }
  if (draw) {
    const victim = step(state, pid, 1);
    for (let k = 0; k < draw; k++) drawOne(state, victim); // the card's effect, not a penalty
    say(state, `${nameOf(state, victim)} draws ${draw}.`);
  }
  state.turn = again ? pid : step(state, pid, 1 + skip);
  return { ok: true };
}

function endRound(state, pid) {
  state.wins[pid] = (state.wins[pid] || 0) + 1;
  state.history.push({ round: state.round, winner: pid, cards: Object.fromEntries(state.order.map((p) => [p, state.hands[p].length])) });
  say(state, `🎉 ${nameOf(state, pid)} wins round ${state.round}!`);
  state.turn = null;
  if (state.round >= state.opts.rounds) return finish(state);
  const options = pickable(state);
  if (!options.length) { startRound(state); return; }
  state.phase = 'newRule';
  state.chooser = pid;
}
function pickable(state) {
  const have = new Set(state.rules.map((x) => x.id));
  return RULES.filter((r) => !r.start && !have.has(r.id));
}
function finish(state) {
  state.phase = 'finished';
  state.finished = true;
  state.turn = null;
  const top = Math.max(...state.order.map((p) => state.wins[p] || 0));
  state.winners = state.order.filter((p) => (state.wins[p] || 0) === top);
  say(state, `🏆 ${state.winners.map((p) => nameOf(state, p)).join(' & ')} win${state.winners.length > 1 ? '' : 's'} with ${top} round${top === 1 ? '' : 's'}! All the rules are shown now.`);
}

function handle(state, pid, action) {
  if (!state.order.includes(pid)) return { error: "You're not in this game." };
  if (state.finished) return { error: 'The game is over.' };
  const a = action || {};
  switch (a.type) {
    case 'play': {
      if (state.phase !== 'play') return { error: 'Wait for the next round.' };
      if (state.turn !== pid) return { error: "It's not your turn." };
      return play(state, pid, a.card, a.say);
    }
    case 'draw': {
      if (state.phase !== 'play') return { error: 'Wait for the next round.' };
      if (state.turn !== pid) return { error: "It's not your turn." };
      const words = [...new Set((Array.isArray(a.say) ? a.say : []).filter((w) => PHRASES.includes(w)))];
      const c = drawOne(state, pid);
      state.n += 1;
      const hints = [];
      if (words.length) { penalize(state, pid, 1); hints.push(HINT.talk); }
      state.last = { n: state.n, pid, card: null, drew: true, said: words, bad: false, hints };
      say(state, `${nameOf(state, pid)} ${c ? 'drew a card' : 'passed (no cards left to draw)'}${words.length ? ` — “${words.join('”, “')}”. Penalty: ${HINT.talk}` : ''}.`);
      state.turn = step(state, pid, 1);
      return { ok: true };
    }
    case 'pickRule': {
      if (state.phase !== 'newRule') return { error: 'No rule to make right now.' };
      if (state.chooser !== pid) return { error: `Waiting for ${nameOf(state, state.chooser)} to make a rule.` };
      const r = pickable(state).find((x) => x.id === a.id);
      if (!r) return { error: 'Pick one of the rules on the list.' };
      state.rules.push({ id: r.id, by: pid, round: state.round });
      say(state, `🤫 ${nameOf(state, pid)} added a secret rule.`);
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
  const hand = state.hands[pid] || [];
  state.deck.push(...hand);
  if (state.turn === pid) state.turn = state.order.length > 1 ? step(state, pid, 1) : null;
  state.order.splice(i, 1);
  delete state.hands[pid];
  if (state.dealer >= state.order.length) state.dealer = 0;
  if (state.order.length < 2) return finish(state);
  if (state.phase === 'newRule' && state.chooser === pid) startRound(state);
}

function view(state, pid) {
  const top = state.pile[state.pile.length - 1] || null;
  const isBot = !!(state.botIds && state.botIds.includes(pid));
  const L = state.last;
  const v = {
    type: 'mao',
    order: state.order,
    opts: state.opts,
    round: state.round,
    rounds: state.opts.rounds,
    phase: state.phase,
    dir: state.dir,
    turn: state.turn,
    myTurn: state.phase === 'play' && state.turn === pid,
    top,
    pileCount: state.pile.length,
    deckCount: state.deck.length,
    hand: state.hands[pid] ? [...state.hands[pid]] : [],
    counts: Object.fromEntries(state.order.map((p) => [p, (state.hands[p] || []).length])),
    wins: state.wins,
    penalties: state.penalties,
    phrases: PHRASES,
    last: L ? { n: L.n, pid: L.pid, card: L.card, said: L.said, bad: L.bad, drew: !!L.drew, hints: L.hints } : null,
    chooser: state.chooser,
    mustPick: state.phase === 'newRule' && state.chooser === pid,
    ruleCount: state.rules.length,
    // The rules you made yourself (you know those)
    myRules: state.rules.filter((x) => x.by === pid).map((x) => RULE[x.id].text),
    log: state.log.slice(-12),
    history: state.history,
    finished: state.finished,
    winners: state.winners,
  };
  if (v.mustPick) v.choices = pickable(state).map((r) => ({ id: r.id, text: r.text, group: r.group }));
  if (state.finished) v.allRules = state.rules.map((x) => ({ text: RULE[x.id].text, by: x.by, round: x.round }));
  // Bots "remember" what they've seen at the table; their module decides what they've worked out
  if (isBot) v.botInfo = { rules: state.rules.map((x) => ({ id: x.id, by: x.by })), seen: { ...state.seen } };
  return v;
}

module.exports = { meta, create, handle, view, removePlayer, RULES, RULE, PHRASES, HINT, legal, newDeck, _startRound: startRound };
