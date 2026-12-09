// Chess. 2 players (or you vs. a bot). Full rules: castling, en passant, promotion, check,
// checkmate, stalemate, and automatic draws (insufficient material, threefold repetition,
// 50-move rule). Players can resign or offer a draw. Colors are random; before the first move
// either player can swap.
// Undo (it's a casual game): a player can take back their last move. If the opponent has already
// replied, both moves go back so it's your turn again. Against a person, the other player is
// asked first; bots always say yes. The host can turn undo off (option undo: 'ask' | 'off').
// Correspondence play (option play: 'mail'): players move whenever they like, days apart if
// they want. With a time limit (turnDays: 1, 3 or 7), a player who doesn't move in time loses.
const E = require('./chess/engine');

const meta = {
  id: 'chess',
  name: 'Chess',
  minPlayers: 2,
  maxPlayers: 2,
  defaultOptions: { undo: 'ask', play: 'live', turnDays: 0 },
};

function create(playerIds, options = {}) {
  const order = Math.random() < 0.5 ? [...playerIds] : [...playerIds].reverse(); // [white, black]
  const pos = E.start();
  return {
    type: 'chess',
    order,
    opts: { undo: options.undo === 'off' ? 'off' : 'ask', play: options.play === 'mail' ? 'mail' : 'live', turnDays: options.play === 'mail' && [1, 3, 7].includes(Number(options.turnDays)) ? Number(options.turnDays) : 0 },
    turnStarted: Date.now(),
    fen: E.toFen(pos),
    history: [], // [{ from, to, promotion, san, fenBefore, by }]
    keys: [E.key(pos)],
    undoRequest: null, // { by, plies }
    drawOffer: null, // pid
    undos: 0,
    finished: false,
    result: null,
    log: [],
  };
}

const nameOf = (state, pid) => (state.names && state.names[pid]) || 'Someone';
const colorOfPid = (state, pid) => (state.order[0] === pid ? 'w' : state.order[1] === pid ? 'b' : null);
const pidOfColor = (state, c) => state.order[c === 'w' ? 0 : 1];

function finish(state, winners, reason) {
  state.finished = true;
  state.phase = 'finished';
  state.winners = winners;
  state.result = reason;
  state.undoRequest = null;
  state.drawOffer = null;
}

function checkEnd(state, pos) {
  const moves = E.legal(pos);
  if (!moves.length) {
    if (E.inCheck(pos)) {
      const winner = pidOfColor(state, pos.turn === 'w' ? 'b' : 'w');
      finish(state, [winner], 'Checkmate!');
    } else finish(state, [...state.order], 'Stalemate — it’s a draw.');
    return;
  }
  if (E.insufficient(pos.board)) return finish(state, [...state.order], 'Draw — not enough pieces left to checkmate.');
  if (pos.half >= 100) return finish(state, [...state.order], 'Draw — 50 moves with no capture or pawn move.');
  const k = E.key(pos);
  if (state.keys.filter((x) => x === k).length >= 3) finish(state, [...state.order], 'Draw — the same position three times.');
}

function undoPlies(state, n) {
  for (let i = 0; i < n && state.history.length; i++) {
    const last = state.history.pop();
    state.fen = last.fenBefore;
    state.keys.pop();
  }
  state.undos += 1;
}

// How many half-moves go back if `pid` asks to undo now (0 = nothing to undo)
function pliesFor(state, pid) {
  const h = state.history;
  if (!h.length) return 0;
  if (h[h.length - 1].by === pid) return 1;
  if (h.length >= 2 && h[h.length - 2].by === pid) return 2;
  return 0;
}

function handle(state, pid, action) {
  if (state.finished) return { error: 'The game is over.' };
  const color = colorOfPid(state, pid);
  if (!color) return { error: "You're not in this game." };
  const a = action || {};
  const pos = E.fromFen(state.fen);
  const other = pidOfColor(state, color === 'w' ? 'b' : 'w');

  switch (a.type) {
    case 'move': {
      if (pos.turn !== color) return { error: "It's not your turn." };
      if (state.undoRequest) return { error: 'Waiting for an answer to the take-back.' };
      const from = E.sqFrom(a.from);
      const to = E.sqFrom(a.to);
      const moves = E.legal(pos);
      const cand = moves.filter((m) => m.from === from && m.to === to);
      if (!cand.length) return { error: 'That move isn’t allowed.' };
      let m = cand[0];
      if (cand.length > 1) {
        const want = String(a.promotion || 'q').toUpperCase();
        m = cand.find((x) => x.promotion && x.promotion.toUpperCase() === want) || cand.find((x) => x.promotion && x.promotion.toUpperCase() === 'Q');
      }
      const san = E.san(pos, m, moves);
      const next = E.make(pos, m);
      state.history.push({ from: E.sqName(m.from), to: E.sqName(m.to), promotion: m.promotion || null, san, fenBefore: state.fen, by: pid, captured: m.captured || null });
      state.fen = E.toFen(next);
      state.keys.push(E.key(next));
      state.undoRequest = null;
      state.turnStarted = Date.now();
      if (state.drawOffer && state.drawOffer !== pid) state.drawOffer = null; // moving instead of answering declines
      checkEnd(state, next);
      return { ok: true };
    }

    case 'undo': {
      if (state.opts.undo === 'off') return { error: 'Undo is turned off for this game.' };
      const n = pliesFor(state, pid);
      if (!n) return { error: 'You have no move to take back yet.' };
      if (state.undoRequest) return { error: 'Already waiting for an answer.' };
      state.undoRequest = { by: pid, plies: n };
      return { ok: true };
    }
    case 'cancelUndo':
      if (state.undoRequest && state.undoRequest.by === pid) state.undoRequest = null;
      return { ok: true };
    case 'acceptUndo': {
      const r = state.undoRequest;
      if (!r || r.by === pid) return { error: 'No take-back to answer.' };
      // The game may have moved on since the request (re-check how far back to go)
      const n = pliesFor(state, r.by);
      state.undoRequest = null;
      if (n) {
        undoPlies(state, n);
        state.turnStarted = Date.now();
        state.log.push(`${nameOf(state, r.by)} took back a move.`);
      }
      return { ok: true };
    }
    case 'declineUndo':
      if (!state.undoRequest || state.undoRequest.by === pid) return { error: 'No take-back to answer.' };
      state.undoRequest = null;
      state.log.push(`${nameOf(state, pid)} said no to the take-back.`);
      return { ok: true };

    case 'offerDraw':
      if (state.drawOffer) return { error: 'A draw has already been offered.' };
      state.drawOffer = pid;
      return { ok: true };
    case 'acceptDraw':
      if (!state.drawOffer || state.drawOffer === pid) return { error: 'No draw offer to accept.' };
      finish(state, [...state.order], 'Draw by agreement.');
      return { ok: true };
    case 'declineDraw':
      if (!state.drawOffer || state.drawOffer === pid) return { error: 'No draw offer to answer.' };
      state.drawOffer = null;
      state.log.push(`${nameOf(state, pid)} declined the draw.`);
      return { ok: true };
    case 'resign':
      finish(state, [other], `${nameOf(state, pid)} resigned.`);
      return { ok: true };

    case 'swap':
      if (state.history.length) return { error: 'Colors can only be swapped before the first move.' };
      state.order = [state.order[1], state.order[0]];
      return { ok: true };

    default:
      return { error: 'Unknown action.' };
  }
}

// Correspondence time limit (the server calls these)
const DAY = () => Number(process.env.CORR_MS_PER_DAY) || 24 * 60 * 60 * 1000;
function deadline(state) {
  if (state.finished || state.opts.play !== 'mail' || !state.opts.turnDays) return null;
  return (state.turnStarted || Date.now()) + state.opts.turnDays * DAY();
}
function timeout(state) {
  if (state.finished) return;
  const pos = E.fromFen(state.fen);
  const late = pidOfColor(state, pos.turn);
  const other = pidOfColor(state, pos.turn === 'w' ? 'b' : 'w');
  finish(state, [other], `${nameOf(state, late)} ran out of time.`);
}
// Who the game is waiting for (for the "Your games" list)
function waiting(state) {
  if (state.finished) return [];
  if (state.undoRequest) return state.order.filter((p) => p !== state.undoRequest.by);
  if (state.drawOffer) return state.order.filter((p) => p !== state.drawOffer);
  return [pidOfColor(state, E.fromFen(state.fen).turn)];
}

function removePlayer(state, pid) {
  if (state.finished || !state.order.includes(pid)) return;
  finish(state, state.order.filter((x) => x !== pid), `${nameOf(state, pid)} left the game.`);
  state.aborted = true;
}

function view(state, pid) {
  const pos = E.fromFen(state.fen);
  const myColor = colorOfPid(state, pid);
  const current = state.finished ? null : pidOfColor(state, pos.turn);
  const myTurn = !!current && current === pid;
  const legal = myTurn && !state.undoRequest ? E.legal(pos).map((m) => ({ from: E.sqName(m.from), to: E.sqName(m.to), promotion: m.promotion ? m.promotion.toUpperCase() : null })) : [];
  const last = state.history[state.history.length - 1] || null;
  const inCheck = !state.finished || state.result === 'Checkmate!' ? E.inCheck(pos) : false;
  const kingSq = inCheck ? E.sqName(pos.board.indexOf(pos.turn === 'w' ? 'K' : 'k')) : null;
  return {
    type: 'chess',
    order: state.order,
    opts: state.opts,
    fen: state.fen,
    board: pos.board,
    turn: pos.turn,
    myColor,
    current,
    myTurn,
    legal,
    lastMove: last ? { from: last.from, to: last.to } : null,
    checkSquare: kingSq,
    moves: state.history.map((m) => m.san),
    captured: state.history.filter((m) => m.captured).map((m) => m.captured),
    canUndo: state.opts.undo !== 'off' && !!myColor && !state.finished && !state.undoRequest && pliesFor(state, pid) > 0,
    canSwap: !state.history.length && !state.finished,
    undoRequest: state.undoRequest,
    drawOffer: state.drawOffer,
    log: state.log.slice(-3),
    result: state.result,
    finished: state.finished,
    aborted: !!state.aborted,
    winners: state.finished ? state.winners : null,
    deadlineAt: deadline(state),
  };
}

module.exports = { meta, create, handle, view, removePlayer, deadline, timeout, waiting };
