// A small, complete chess rules engine (no outside libraries).
// Squares are 0–63: index = rank * 8 + file, with rank 0 = rank "1" and file 0 = "a".
// Pieces: 'P N B R Q K' for White, 'p n b r q k' for Black, null for empty.
// A position is { board, turn: 'w'|'b', castling: 'KQkq' subset, ep: square|-1, half, full }.
// Checked with "perft" (counting every legal line a few moves deep) against the published numbers.

const FILES = 'abcdefgh';
const sqName = (s) => FILES[s & 7] + ((s >> 3) + 1);
const sqFrom = (n) => (typeof n === 'string' && /^[a-h][1-8]$/.test(n) ? (Number(n[1]) - 1) * 8 + FILES.indexOf(n[0]) : -1);
const colorOf = (p) => (p ? (p === p.toUpperCase() ? 'w' : 'b') : null);
const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KING = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const ROOK_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BISHOP_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

function start() {
  return fromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
}

function fromFen(fen) {
  const [placement, turn, castling, ep, half, full] = fen.trim().split(/\s+/);
  const board = Array(64).fill(null);
  const ranks = placement.split('/');
  for (let r = 0; r < 8; r++) {
    let f = 0;
    for (const ch of ranks[r]) {
      if (/\d/.test(ch)) f += Number(ch);
      else { board[(7 - r) * 8 + f] = ch; f += 1; }
    }
  }
  return { board, turn: turn || 'w', castling: castling && castling !== '-' ? castling : '', ep: ep && ep !== '-' ? sqFrom(ep) : -1, half: Number(half) || 0, full: Number(full) || 1 };
}

function toFen(pos) {
  const rows = [];
  for (let r = 7; r >= 0; r--) {
    let row = '';
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = pos.board[r * 8 + f];
      if (!p) empty += 1;
      else { if (empty) { row += empty; empty = 0; } row += p; }
    }
    if (empty) row += empty;
    rows.push(row);
  }
  return `${rows.join('/')} ${pos.turn} ${pos.castling || '-'} ${pos.ep >= 0 ? sqName(pos.ep) : '-'} ${pos.half} ${pos.full}`;
}

// Is square `s` attacked by side `by`?
function attacked(board, s, by) {
  const f = s & 7;
  const r = s >> 3;
  const at = (ff, rr) => (ff >= 0 && ff < 8 && rr >= 0 && rr < 8 ? board[rr * 8 + ff] : undefined);
  const mine = (p, type) => p && colorOf(p) === by && p.toUpperCase() === type;
  // pawns
  const pr = by === 'w' ? r - 1 : r + 1;
  if (mine(at(f - 1, pr), 'P') || mine(at(f + 1, pr), 'P')) return true;
  for (const [df, dr] of KNIGHT) if (mine(at(f + df, r + dr), 'N')) return true;
  for (const [df, dr] of KING) if (mine(at(f + df, r + dr), 'K')) return true;
  for (const [dirs, types] of [[ROOK_DIRS, 'RQ'], [BISHOP_DIRS, 'BQ']]) {
    for (const [df, dr] of dirs) {
      let ff = f + df; let rr = r + dr;
      while (ff >= 0 && ff < 8 && rr >= 0 && rr < 8) {
        const p = board[rr * 8 + ff];
        if (p) { if (colorOf(p) === by && types.includes(p.toUpperCase())) return true; break; }
        ff += df; rr += dr;
      }
    }
  }
  return false;
}

const kingSquare = (board, color) => board.indexOf(color === 'w' ? 'K' : 'k');
const inCheck = (pos, color = pos.turn) => attacked(pos.board, kingSquare(pos.board, color), color === 'w' ? 'b' : 'w');

// Moves that follow piece rules, not yet checked for leaving the king in check.
function pseudo(pos) {
  const { board, turn } = pos;
  const moves = [];
  const enemy = turn === 'w' ? 'b' : 'w';
  for (let s = 0; s < 64; s++) {
    const p = board[s];
    if (!p || colorOf(p) !== turn) continue;
    const f = s & 7; const r = s >> 3;
    const type = p.toUpperCase();
    const add = (to, extra = {}) => moves.push({ from: s, to, piece: p, captured: board[to] || null, ...extra });
    if (type === 'P') {
      const dir = turn === 'w' ? 1 : -1;
      const startRank = turn === 'w' ? 1 : 6;
      const lastRank = turn === 'w' ? 7 : 0;
      const pushPromo = (to, extra) => {
        if ((to >> 3) === lastRank) for (const pr of 'QRBN') add(to, { ...extra, promotion: turn === 'w' ? pr : pr.toLowerCase() });
        else add(to, extra);
      };
      const one = s + 8 * dir;
      if (one >= 0 && one < 64 && !board[one]) {
        pushPromo(one);
        const two = s + 16 * dir;
        if (r === startRank && !board[two]) add(two, { double: true });
      }
      for (const df of [-1, 1]) {
        const ff = f + df;
        if (ff < 0 || ff > 7) continue;
        const to = (r + dir) * 8 + ff;
        if (to < 0 || to > 63) continue;
        if (board[to] && colorOf(board[to]) === enemy) pushPromo(to);
        else if (to === pos.ep) add(to, { enPassant: true, captured: turn === 'w' ? 'p' : 'P' });
      }
    } else if (type === 'N' || type === 'K') {
      for (const [df, dr] of type === 'N' ? KNIGHT : KING) {
        const ff = f + df; const rr = r + dr;
        if (ff < 0 || ff > 7 || rr < 0 || rr > 7) continue;
        const to = rr * 8 + ff;
        if (!board[to] || colorOf(board[to]) === enemy) add(to);
      }
      if (type === 'K') {
        const home = turn === 'w' ? 4 : 60;
        if (s === home && !attacked(board, s, enemy)) {
          const [kSide, qSide] = turn === 'w' ? ['K', 'Q'] : ['k', 'q'];
          if (pos.castling.includes(kSide) && !board[s + 1] && !board[s + 2] && board[s + 3] === (turn === 'w' ? 'R' : 'r')
            && !attacked(board, s + 1, enemy) && !attacked(board, s + 2, enemy)) add(s + 2, { castle: 'K' });
          if (pos.castling.includes(qSide) && !board[s - 1] && !board[s - 2] && !board[s - 3] && board[s - 4] === (turn === 'w' ? 'R' : 'r')
            && !attacked(board, s - 1, enemy) && !attacked(board, s - 2, enemy)) add(s - 2, { castle: 'Q' });
        }
      }
    } else {
      const dirs = type === 'R' ? ROOK_DIRS : type === 'B' ? BISHOP_DIRS : [...ROOK_DIRS, ...BISHOP_DIRS];
      for (const [df, dr] of dirs) {
        let ff = f + df; let rr = r + dr;
        while (ff >= 0 && ff < 8 && rr >= 0 && rr < 8) {
          const to = rr * 8 + ff;
          if (board[to]) { if (colorOf(board[to]) === enemy) add(to); break; }
          add(to);
          ff += df; rr += dr;
        }
      }
    }
  }
  return moves;
}

function make(pos, m) {
  const board = pos.board.slice();
  const turn = pos.turn;
  board[m.to] = m.promotion || m.piece;
  board[m.from] = null;
  if (m.enPassant) board[m.to + (turn === 'w' ? -8 : 8)] = null;
  if (m.castle === 'K') { board[m.from + 1] = board[m.from + 3]; board[m.from + 3] = null; }
  if (m.castle === 'Q') { board[m.from - 1] = board[m.from - 4]; board[m.from - 4] = null; }
  let castling = pos.castling;
  if (castling) {
    const drop = (chars) => { for (const c of chars) castling = castling.replace(c, ''); };
    if (m.piece === 'K') drop('KQ');
    if (m.piece === 'k') drop('kq');
    for (const s of [m.from, m.to]) {
      if (s === 0) drop('Q'); if (s === 7) drop('K'); if (s === 56) drop('q'); if (s === 63) drop('k');
    }
  }
  return {
    board,
    turn: turn === 'w' ? 'b' : 'w',
    castling,
    ep: m.double ? (m.from + m.to) / 2 : -1,
    half: m.piece.toUpperCase() === 'P' || m.captured ? 0 : pos.half + 1,
    full: turn === 'b' ? pos.full + 1 : pos.full,
  };
}

function legal(pos) {
  const out = [];
  for (const m of pseudo(pos)) {
    const next = make(pos, m);
    if (!attacked(next.board, kingSquare(next.board, pos.turn), next.turn)) out.push(m);
  }
  return out;
}

// Standard algebraic notation, e.g. "Nf3", "exd5", "O-O", "e8=Q+", "Qh7#"
function san(pos, m, all = legal(pos)) {
  let s;
  const type = m.piece.toUpperCase();
  if (m.castle) s = m.castle === 'K' ? 'O-O' : 'O-O-O';
  else if (type === 'P') {
    s = (m.captured ? `${FILES[m.from & 7]}x` : '') + sqName(m.to) + (m.promotion ? `=${m.promotion.toUpperCase()}` : '');
  } else {
    const twins = all.filter((o) => o !== m && o.piece === m.piece && o.to === m.to && o.from !== m.from);
    let dis = '';
    if (twins.length) {
      const sameFile = twins.some((o) => (o.from & 7) === (m.from & 7));
      const sameRank = twins.some((o) => (o.from >> 3) === (m.from >> 3));
      if (!sameFile) dis = FILES[m.from & 7];
      else if (!sameRank) dis = String((m.from >> 3) + 1);
      else dis = sqName(m.from);
    }
    s = type + dis + (m.captured ? 'x' : '') + sqName(m.to);
  }
  const next = make(pos, m);
  if (inCheck(next)) s += legal(next).length ? '+' : '#';
  return s;
}

// Position key for repetition (board, side to move, castling, en passant if it matters)
function key(pos) {
  return toFen(pos).split(' ').slice(0, 4).join(' ');
}

function insufficient(board) {
  const pcs = board.filter(Boolean).filter((p) => p.toUpperCase() !== 'K');
  if (!pcs.length) return true;
  if (pcs.length === 1 && 'NB'.includes(pcs[0].toUpperCase())) return true;
  if (pcs.every((p) => p.toUpperCase() === 'B')) {
    const colors = new Set();
    board.forEach((p, s) => { if (p && p.toUpperCase() === 'B') colors.add(((s & 7) + (s >> 3)) % 2); });
    return colors.size === 1;
  }
  return false;
}

function perft(pos, depth) {
  if (depth === 0) return 1;
  let n = 0;
  for (const m of legal(pos)) n += depth === 1 ? 1 : perft(make(pos, m), depth - 1);
  return n;
}

module.exports = { start, fromFen, toFen, legal, make, san, inCheck, attacked, key, insufficient, perft, sqName, sqFrom, colorOf };
