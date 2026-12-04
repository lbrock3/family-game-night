// Yahtzee — server-authoritative rules.
// Standard rules: 13 rounds, 3 rolls per turn, upper bonus 35 at 63+,
// Yahtzee bonus +100 per extra Yahtzee (if the Yahtzee box holds 50),
// official "forced joker" rules for extra Yahtzees.

const UPPER = ['ones', 'twos', 'threes', 'fours', 'fives', 'sixes'];
const LOWER = ['threeKind', 'fourKind', 'fullHouse', 'smStraight', 'lgStraight', 'yahtzee', 'chance'];
const CATEGORIES = [...UPPER, ...LOWER];

const meta = {
  id: 'yahtzee',
  name: 'Yahtzee',
  minPlayers: 1,
  maxPlayers: 8,
  defaultOptions: {},
};

function rollDie() {
  return 1 + Math.floor(Math.random() * 6);
}

function counts(dice) {
  const c = [0, 0, 0, 0, 0, 0, 0];
  dice.forEach((d) => c[d]++);
  return c;
}

const sum = (dice) => dice.reduce((a, b) => a + b, 0);

function isYahtzee(dice) {
  return dice.every((d) => d === dice[0]) && dice[0] > 0;
}

function hasRun(dice, len) {
  const set = new Set(dice);
  for (let start = 1; start + len - 1 <= 6; start++) {
    let ok = true;
    for (let v = start; v < start + len; v++) if (!set.has(v)) ok = false;
    if (ok) return true;
  }
  return false;
}

// Raw score for a category. `joker` = true when extra-Yahtzee joker rules apply.
function scoreFor(cat, dice, joker = false) {
  const c = counts(dice);
  const upperIdx = UPPER.indexOf(cat);
  if (upperIdx >= 0) return c[upperIdx + 1] * (upperIdx + 1);
  const max = Math.max(...c);
  switch (cat) {
    case 'threeKind': return max >= 3 ? sum(dice) : 0;
    case 'fourKind': return max >= 4 ? sum(dice) : 0;
    case 'fullHouse': {
      const nz = c.filter((x) => x > 0).sort();
      return joker || (nz.length === 2 && nz[0] === 2 && nz[1] === 3) ? 25 : 0;
    }
    case 'smStraight': return joker || hasRun(dice, 4) ? 30 : 0;
    case 'lgStraight': return joker || hasRun(dice, 5) ? 40 : 0;
    case 'yahtzee': return isYahtzee(dice) ? 50 : 0;
    case 'chance': return sum(dice);
    default: return 0;
  }
}

// Which categories may be chosen right now, and what each would score.
function legalMoves(sheet, dice) {
  const open = CATEGORIES.filter((k) => sheet[k] === undefined);
  const jokerActive = isYahtzee(dice) && sheet.yahtzee !== undefined;
  const result = {};
  if (!jokerActive) {
    open.forEach((k) => { result[k] = scoreFor(k, dice); });
    return { moves: result, joker: false };
  }
  // Forced joker: must use matching upper box if open.
  const upperCat = UPPER[dice[0] - 1];
  if (sheet[upperCat] === undefined) {
    result[upperCat] = scoreFor(upperCat, dice);
    return { moves: result, joker: true };
  }
  const openLower = open.filter((k) => LOWER.includes(k));
  if (openLower.length) {
    openLower.forEach((k) => { result[k] = scoreFor(k, dice, true); });
    return { moves: result, joker: true };
  }
  open.forEach((k) => { result[k] = scoreFor(k, dice); }); // upper boxes, score 0
  return { moves: result, joker: true };
}

function totals(sheet, yBonus) {
  const upper = UPPER.reduce((a, k) => a + (sheet[k] || 0), 0);
  const upperBonus = upper >= 63 ? 35 : 0;
  const lower = LOWER.reduce((a, k) => a + (sheet[k] || 0), 0);
  const yahtzeeBonus = (yBonus || 0) * 100;
  return { upper, upperBonus, lower, yahtzeeBonus, total: upper + upperBonus + lower + yahtzeeBonus };
}

function create(playerIds) {
  const order = [...playerIds];
  const scores = {};
  const yBonus = {};
  order.forEach((id) => { scores[id] = {}; yBonus[id] = 0; });
  return {
    type: 'yahtzee',
    order,
    turn: 0,
    round: 1,
    dice: [0, 0, 0, 0, 0],
    held: [false, false, false, false, false],
    rollsLeft: 3,
    rollId: 0,
    scores,
    yBonus,
    log: [],
    finished: false,
  };
}

function current(state) {
  return state.order[state.turn];
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  if (pid !== current(state)) return { error: "It's not your turn." };
  switch (action.type) {
    case 'roll': {
      if (state.rollsLeft <= 0) return { error: 'No rolls left — pick a box to score.' };
      if (state.rollsLeft === 3) state.held = [false, false, false, false, false];
      state.dice = state.dice.map((d, i) => (state.held[i] ? d : rollDie()));
      state.rollsLeft -= 1;
      state.rollId += 1;
      return { ok: true };
    }
    case 'hold': {
      const i = action.index;
      if (!Number.isInteger(i) || i < 0 || i > 4) return { error: 'Bad die.' };
      if (state.rollsLeft === 3) return { error: 'Roll first.' };
      if (state.rollsLeft === 0) return { error: 'No rolls left.' };
      state.held[i] = !state.held[i];
      return { ok: true };
    }
    case 'score': {
      if (state.rollsLeft === 3) return { error: 'Roll first.' };
      const sheet = state.scores[pid];
      const { moves } = legalMoves(sheet, state.dice);
      if (!(action.cat in moves)) return { error: "You can't score there." };
      // Yahtzee bonus
      let bonusNote = '';
      if (isYahtzee(state.dice) && sheet.yahtzee === 50) {
        state.yBonus[pid] += 1;
        bonusNote = ' + Yahtzee bonus!';
      }
      sheet[action.cat] = moves[action.cat];
      state.log.push({ pid, cat: action.cat, pts: moves[action.cat], note: bonusNote });
      if (state.log.length > 30) state.log.shift();
      // next turn
      state.turn += 1;
      if (state.turn >= state.order.length) {
        state.turn = 0;
        state.round += 1;
      }
      state.rollsLeft = 3;
      state.held = [false, false, false, false, false];
      state.dice = [0, 0, 0, 0, 0];
      if (state.round > 13) {
        state.finished = true;
        state.round = 13;
      }
      return { ok: true };
    }
    default:
      return { error: 'Unknown action.' };
  }
}

function view(state, pid) {
  const totalsBy = {};
  state.order.forEach((id) => { totalsBy[id] = totals(state.scores[id], state.yBonus[id]); });
  const cur = current(state);
  let moves = null;
  let joker = false;
  if (!state.finished && state.rollsLeft < 3) {
    const lm = legalMoves(state.scores[cur], state.dice);
    moves = lm.moves;
    joker = lm.joker;
  }
  let winners = null;
  if (state.finished) {
    const best = Math.max(...state.order.map((id) => totalsBy[id].total));
    winners = state.order.filter((id) => totalsBy[id].total === best);
  }
  return {
    type: 'yahtzee',
    order: state.order,
    current: cur,
    myTurn: cur === pid && !state.finished,
    round: state.round,
    dice: state.dice,
    held: state.held,
    rollsLeft: state.rollsLeft,
    rollId: state.rollId,
    scores: state.scores,
    yBonus: state.yBonus,
    totals: totalsBy,
    moves,
    joker,
    log: state.log.slice(-8),
    finished: state.finished,
    winners,
  };
}

// When a player leaves mid-game, drop them from the turn order.
function removePlayer(state, pid) {
  const idx = state.order.indexOf(pid);
  if (idx < 0) return;
  const wasCurrent = idx === state.turn;
  state.order.splice(idx, 1);
  if (state.order.length === 0) { state.finished = true; return; }
  if (idx < state.turn) state.turn -= 1;
  if (state.turn >= state.order.length) { state.turn = 0; state.round += 1; }
  if (wasCurrent) {
    state.rollsLeft = 3;
    state.held = [false, false, false, false, false];
    state.dice = [0, 0, 0, 0, 0];
  }
  if (state.round > 13) { state.finished = true; state.round = 13; }
}

module.exports = { meta, create, handle, view, removePlayer, scoreFor, legalMoves, totals, CATEGORIES };
