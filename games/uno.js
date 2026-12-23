// Uno — server-authoritative rules with the Brock family house rules:
// - Standard 108-card deck, 7 cards each, 2–10 players.
// - No stacking: a Draw Two / Wild Draw Four makes the next player draw and lose their turn.
// - Drawing: if you can't (or don't want to) play, you draw one card at a time until you get a
//   playable card, then play it or keep it.
//   You may then play that card or keep it and pass.
// - UNO: press the UNO button when you're down to one card. If you forget, any other
//   player can catch you (you draw 2) until the next player acts.
// - No 7-0 swapping, no jump-in.
// - Wild Draw Four may be played at any time.
// - First player to empty their hand wins the round. Round wins are tallied.

const COLORS = ['R', 'Y', 'G', 'B'];
const COLOR_NAME = { R: 'Red', Y: 'Yellow', G: 'Green', B: 'Blue' };
const VALUE_NAME = { skip: 'Skip', reverse: 'Reverse', draw2: 'Draw Two', wild: 'Wild', wild4: 'Wild Draw Four' };

const meta = {
  id: 'uno',
  name: 'Uno',
  minPlayers: 2,
  maxPlayers: 15,
  defaultOptions: {},
};

const { shuffle, randInt } = require('./rng');

// One 108-card deck; with more than 10 players, two decks are shuffled together
// (like the real game's advice for big groups) so there's plenty to draw.
function newDeck(decks = 1) {
  const d = [];
  let n = 0;
  const add = (color, value) => d.push({ id: `c${n++}`, color, value });
  for (let copy = 0; copy < decks; copy++) for (const c of COLORS) {
    add(c, '0');
    for (let k = 1; k <= 9; k++) { add(c, String(k)); add(c, String(k)); }
    for (const v of ['skip', 'reverse', 'draw2']) { add(c, v); add(c, v); }
  }
  for (let k = 0; k < 4 * decks; k++) { add('W', 'wild'); add('W', 'wild4'); }
  return shuffle(d);
}

const isWild = (c) => c.color === 'W';
const cardName = (c) => (isWild(c) ? VALUE_NAME[c.value] : `${COLOR_NAME[c.color]} ${VALUE_NAME[c.value] || c.value}`);

function create(playerIds) {
  const order = [...playerIds];
  const wins = {};
  order.forEach((id) => { wins[id] = 0; });
  const state = {
    type: 'uno',
    order,
    wins,
    round: 0,
    dealer: randInt(order.length),
    history: [],
    finished: false,
  };
  deal(state);
  return state;
}

function top(state) {
  return state.discard[state.discard.length - 1];
}

// Take one card from the draw pile, reshuffling the discard pile if needed.
function takeCard(state) {
  if (state.deck.length === 0) {
    if (state.discard.length <= 1) return null;
    const t = state.discard.pop();
    state.deck = shuffle(state.discard);
    state.discard = [t];
    state.reshuffled = true;
  }
  return state.deck.pop();
}

function giveCards(state, pid, n) {
  let got = 0;
  for (let k = 0; k < n; k++) {
    const c = takeCard(state);
    if (!c) break;
    state.hands[pid].push(c);
    got++;
  }
  if (state.hands[pid].length > 1) state.unoCalled[pid] = false;
  return got;
}

function step(state, from, k = 1) {
  const n = state.order.length;
  return (((from + state.dir * k) % n) + n) % n;
}

function say(state, text) {
  state.log.push(text);
  if (state.log.length > 6) state.log.shift();
}

function deal(state) {
  const n = state.order.length;
  state.round += 1;
  state.deck = newDeck(n > 10 ? 2 : 1);
  state.discard = [];
  state.hands = {};
  state.unoCalled = {};
  state.order.forEach((id) => { state.hands[id] = []; state.unoCalled[id] = false; });
  for (let k = 0; k < 7; k++) {
    for (let p = 1; p <= n; p++) state.hands[state.order[(state.dealer + p) % n]].push(state.deck.pop());
  }
  // Flip the starting card; a Wild Draw Four goes back into the deck.
  let first = state.deck.pop();
  while (first.value === 'wild4') {
    state.deck.unshift(first);
    shuffle(state.deck);
    first = state.deck.pop();
  }
  state.discard.push(first);
  state.dir = 1;
  state.color = isWild(first) ? null : first.color;
  state.drawnId = null;
  state.drawCount = 0;
  state.vulnerable = null;
  state.phase = 'playing';
  state.log = [];
  state.roundWinner = null;
  state.reshuffled = false;
  state.turn = step(state, state.dealer);
  say(state, `Round ${state.round}: ${state.order.length} players, 7 cards each.`);
  // Starting-card effects (official rules)
  const fp = state.order[state.turn];
  if (first.value === 'skip') {
    say(state, 'The first card is a Skip — the first player is skipped.');
    state.turn = step(state, state.turn);
  } else if (first.value === 'reverse') {
    if (n === 2) {
      say(state, 'The first card is a Reverse — the first player is skipped.');
      state.turn = step(state, state.turn);
    } else {
      state.dir = -1;
      state.turn = state.dealer;
      say(state, 'The first card is a Reverse — the dealer goes first, going the other way.');
    }
  } else if (first.value === 'draw2') {
    giveCards(state, fp, 2);
    say(state, 'The first card is a Draw Two — the first player draws 2 and is skipped.');
    state.turn = step(state, state.turn);
  } else if (first.value === 'wild') {
    state.phase = 'chooseColor';
    say(state, 'The first card is a Wild — the first player picks the color.');
  }
}

function canPlay(state, card) {
  if (isWild(card)) return true;
  if (state.color === null) return false;
  const t = top(state);
  return card.color === state.color || (!isWild(t) && card.value === t.value);
}

function playable(state, pid) {
  if (state.phase !== 'playing' || state.order[state.turn] !== pid) return [];
  const hand = state.hands[pid];
  if (state.drawnId) {
    const c = hand.find((x) => x.id === state.drawnId);
    return c && canPlay(state, c) ? [c.id] : [];
  }
  if (state.drawCount) return []; // once you start drawing, keep drawing until one fits
  return hand.filter((c) => canPlay(state, c)).map((c) => c.id);
}

function nameOf(state, pid) {
  return (state.names && state.names[pid]) || 'Someone';
}

function advance(state) {
  state.drawnId = null;
  state.drawCount = 0;
  state.turn = step(state, state.turn);
}

// Any action by someone other than the player with one card ends the catch window.
function closeCatchWindow(state, pid) {
  if (state.vulnerable && state.vulnerable !== pid) state.vulnerable = null;
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  const n = state.order.length;
  const me = state.order.indexOf(pid);
  if (me < 0) return { error: "You're not in this game." };

  switch (action.type) {
    case 'chooseStartColor': {
      if (state.phase !== 'chooseColor') return { error: 'Not now.' };
      if (state.order[state.turn] !== pid) return { error: "It's not your turn." };
      if (!COLORS.includes(action.color)) return { error: 'Pick a color.' };
      state.color = action.color;
      state.phase = 'playing';
      say(state, `${nameOf(state, pid)} picked ${COLOR_NAME[action.color]}.`);
      return { ok: true };
    }

    case 'play': {
      if (state.phase !== 'playing') return { error: 'Not time to play.' };
      if (state.order[state.turn] !== pid) return { error: "It's not your turn." };
      const hand = state.hands[pid];
      const idx = hand.findIndex((c) => c.id === action.card);
      if (idx < 0) return { error: "You don't have that card." };
      const card = hand[idx];
      if (!playable(state, pid).includes(card.id)) {
        return { error: state.drawnId ? 'You can only play the card you just drew.' : "That card doesn't match." };
      }
      if (isWild(card) && !COLORS.includes(action.color)) return { error: 'Pick a color for your Wild.' };
      closeCatchWindow(state, pid);
      hand.splice(idx, 1);
      state.discard.push(card);
      state.color = isWild(card) ? action.color : card.color;
      const who = nameOf(state, pid);
      let msg = `${who} played ${cardName(card)}${isWild(card) ? ` → ${COLOR_NAME[state.color]}` : ''}.`;

      // UNO check
      if (hand.length === 1 && !state.unoCalled[pid]) state.vulnerable = pid;
      if (hand.length !== 1) state.unoCalled[pid] = false;

      // Round over?
      if (hand.length === 0) {
        if (card.value === 'draw2' || card.value === 'wild4') {
          const victim = state.order[step(state, me)];
          giveCards(state, victim, card.value === 'draw2' ? 2 : 4);
        }
        state.wins[pid] += 1;
        state.roundWinner = pid;
        state.vulnerable = null;
        state.phase = 'roundEnd';
        state.history.push({ round: state.round, winner: pid, cardsLeft: Object.fromEntries(state.order.map((id) => [id, state.hands[id].length])) });
        say(state, `${msg} ${who} wins the round!`);
        return { ok: true };
      }

      state.drawnId = null;
      state.drawCount = 0;
      if (card.value === 'skip') {
        const skipped = state.order[step(state, me)];
        msg += ` ${nameOf(state, skipped)} is skipped.`;
        state.turn = step(state, me, 2);
      } else if (card.value === 'reverse') {
        if (n === 2) {
          msg += ` ${nameOf(state, state.order[step(state, me)])} is skipped.`;
          state.turn = me; // in 2-player, reverse acts like skip
        } else {
          state.dir *= -1;
          msg += ' Direction reversed.';
          state.turn = step(state, me);
        }
      } else if (card.value === 'draw2' || card.value === 'wild4') {
        const vIdx = step(state, me);
        const victim = state.order[vIdx];
        const k = card.value === 'draw2' ? 2 : 4;
        giveCards(state, victim, k);
        msg += ` ${nameOf(state, victim)} draws ${k} and is skipped.`;
        state.turn = step(state, me, 2);
      } else {
        state.turn = step(state, me);
      }
      say(state, msg);
      return { ok: true };
    }

    case 'draw': {
      if (state.phase !== 'playing') return { error: 'Not time to draw.' };
      if (state.order[state.turn] !== pid) return { error: "It's not your turn." };
      if (state.drawnId) return { error: 'You already drew — play that card or pass.' };
      closeCatchWindow(state, pid);
      // One card at a time, like the real game
      const c = takeCard(state);
      const who = nameOf(state, pid);
      if (!c) {
        say(state, `${who} drew ${state.drawCount || 0} card${state.drawCount === 1 ? '' : 's'} and the deck ran out — turn passes.`);
        advance(state);
        return { ok: true, drew: 0 };
      }
      state.hands[pid].push(c);
      state.drawCount = (state.drawCount || 0) + 1;
      if (state.hands[pid].length > 1) state.unoCalled[pid] = false;
      if (state.vulnerable === pid) state.vulnerable = null;
      const n = state.drawCount;
      const line = `${who} drew ${n} card${n === 1 ? '' : 's'}${canPlay(state, c) ? '.' : '…'}`;
      if (n > 1 && state.log.length && state.log[state.log.length - 1].startsWith(`${who} drew `)) state.log[state.log.length - 1] = line;
      else say(state, line);
      if (canPlay(state, c)) state.drawnId = c.id;
      return { ok: true, drew: 1 };
    }

    case 'pass': {
      if (state.phase !== 'playing') return { error: 'Not now.' };
      if (state.order[state.turn] !== pid) return { error: "It's not your turn." };
      if (!state.drawnId) return { error: 'You have to draw before you can pass.' };
      say(state, `${nameOf(state, pid)} kept the card and passed.`);
      advance(state);
      return { ok: true };
    }

    case 'uno': {
      if (state.phase !== 'playing' && state.phase !== 'chooseColor') return { error: 'Not now.' };
      const hand = state.hands[pid];
      const myTurn = state.order[state.turn] === pid;
      if (hand.length === 1 || (hand.length === 2 && myTurn)) {
        if (state.unoCalled[pid]) return { ok: true };
        state.unoCalled[pid] = true;
        if (state.vulnerable === pid) state.vulnerable = null;
        say(state, `${nameOf(state, pid)} says UNO!`);
        return { ok: true, uno: true };
      }
      return { error: 'You can only call UNO when you have one card left (or two on your turn).' };
    }

    case 'catch': {
      const target = action.target;
      if (!state.vulnerable || state.vulnerable !== target) return { error: 'Too late — nobody to catch.' };
      if (target === pid) return { error: 'Press UNO instead!' };
      giveCards(state, target, 2);
      state.vulnerable = null;
      say(state, `${nameOf(state, pid)} caught ${nameOf(state, target)} without UNO — ${nameOf(state, target)} draws 2!`);
      return { ok: true, caught: true };
    }

    case 'next': {
      if (state.phase !== 'roundEnd') return { error: 'Not yet.' };
      state.dealer = (state.dealer + 1) % n;
      deal(state);
      return { ok: true };
    }

    default:
      return { error: 'Unknown action.' };
  }
}

function view(state, pid) {
  const handCounts = {};
  state.order.forEach((id) => { handCounts[id] = state.hands[id].length; });
  const n = state.order.length;
  const meIdx = state.order.indexOf(pid);
  const current = ['playing', 'chooseColor'].includes(state.phase) ? state.order[state.turn] : null;
  const myHand = state.hands[pid] || null;
  let canUno = false;
  if (myHand && (state.phase === 'playing' || state.phase === 'chooseColor') && !state.unoCalled[pid]) {
    canUno = myHand.length === 1 || (myHand.length === 2 && current === pid);
  }
  return {
    type: 'uno',
    order: state.order,
    round: state.round,
    phase: state.phase,
    current,
    myTurn: current === pid,
    dealer: state.order[state.dealer],
    dir: state.dir,
    color: state.color,
    top: top(state),
    deckCount: state.deck.length,
    hand: myHand,
    handCounts,
    playable: myHand ? playable(state, pid) : [],
    drawnId: current === pid ? state.drawnId : null,
    drawCount: current === pid ? state.drawCount || 0 : 0,
    vulnerable: state.vulnerable,
    unoCalled: state.unoCalled,
    canUno,
    wins: state.wins,
    roundWinner: state.roundWinner,
    history: state.history,
    log: state.log,
    finished: state.finished,
    aborted: !!state.aborted,
    winners: null,
    seatsFromMe: meIdx < 0 ? state.order : state.order.map((_, k) => state.order[(meIdx + k) % n]),
  };
}

// Uno can carry on without a player: their cards go to the bottom of the deck.
function removePlayer(state, pid) {
  const idx = state.order.indexOf(pid);
  if (idx < 0) return;
  const cards = state.hands[pid] || [];
  state.deck.unshift(...cards);
  delete state.hands[pid];
  if (state.vulnerable === pid) state.vulnerable = null;
  const wasTurn = idx === state.turn;
  state.order.splice(idx, 1);
  if (state.order.length < 2) {
    state.finished = true;
    state.aborted = true;
    state.phase = 'finished';
    return;
  }
  if (idx < state.turn) state.turn -= 1;
  if (idx < state.dealer) state.dealer -= 1;
  state.turn %= state.order.length;
  state.dealer %= state.order.length;
  if (wasTurn) {
    state.drawnId = null;
    state.drawCount = 0;
    if (state.dir === -1) state.turn = step(state, state.turn); // moving backwards
  }
}

module.exports = { meta, create, handle, view, removePlayer, canPlay };
