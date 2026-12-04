// Family Game Night server: rooms, games, text chat and voice-chat signaling.
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');
const { shuffle, randInt } = require('./games/rng');

const GAMES = {
  yahtzee: require('./games/yahtzee'),
  ohhell: require('./games/ohhell'),
  uno: require('./games/uno'),
  wahoo: require('./games/wahoo'),
  spades: require('./games/spades'),
  hearts: require('./games/hearts'),
  rummy: require('./games/rummy'),
  gin: require('./games/gin'),
};
const MAX_ROOM = 10;
const scoresLib = require('./scores');

// ---- High score storage ----
let store = scoresLib.makeStore();
store.init()
  .then(() => console.log(`High scores are saved in: ${store.name}`))
  .catch((e) => {
    console.error(`Could not open the high score database (${e.message}). Falling back to a local file.`);
    store = new scoresLib.FileStore(require('path').join(__dirname, 'data', 'scores.json'));
  });

const PORT = process.env.PORT || 3000;
const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.get('/healthz', (_req, res) => res.send('ok'));

// Leaderboards for one game: /api/scores?game=yahtzee
app.get('/api/scores', async (req, res) => {
  const game = String(req.query.game || '');
  if (!GAMES[game]) return res.status(400).json({ error: 'Unknown game' });
  try {
    res.json(scoresLib.buildBoards(game, await store.forGame(game)));
  } catch (e) {
    console.error('Reading scores failed:', e.message);
    res.status(500).json({ error: 'Could not load high scores right now.' });
  }
});

// ICE servers for voice chat. STUN works for most home networks; set TURN_* env
// vars if some family members can't hear each other (strict school/work networks).
app.get('/config', (_req, res) => {
  const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (process.env.TURN_URL) {
    iceServers.push({
      urls: process.env.TURN_URL.split(',').map((s) => s.trim()),
      username: process.env.TURN_USER || '',
      credential: process.env.TURN_PASS || '',
    });
  }
  res.json({ iceServers, games: Object.values(GAMES).map((g) => g.meta) });
});

const server = http.createServer(app);
const io = new Server(server, { pingInterval: 10000, pingTimeout: 20000 });

const rooms = new Map();
const COLORS = ['#e4572e', '#2e86ab', '#76b041', '#f2a541', '#9b5de5', '#f15bb5', '#00a6a6', '#8d6e63', '#c0ca33', '#5c6bc0'];

const publicId = (token) => crypto.createHash('sha256').update(String(token)).digest('hex').slice(0, 12);

function makeCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do {
    code = Array.from({ length: 4 }, () => letters[randInt(letters.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function cleanName(name) {
  const n = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 20);
  return n || 'Player';
}

function newRoom(hostId) {
  const room = {
    code: makeCode(),
    hostId,
    players: [],
    gameType: 'yahtzee',
    options: { ...GAMES.yahtzee.meta.defaultOptions },
    game: null,
    chat: [],
    voice: new Set(),
    lastActive: Date.now(),
    pauseTimer: null,
  };
  rooms.set(room.code, room);
  return room;
}

function roomSummary(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    players: room.players.map((p) => ({ id: p.id, name: p.name, color: p.color, connected: p.connected })),
    gameType: room.gameType,
    options: room.options,
    inGame: !!room.game,
    voice: [...room.voice],
  };
}

function broadcast(room) {
  room.lastActive = Date.now();
  const summary = roomSummary(room);
  const mod = room.game ? GAMES[room.game.type] : null;
  for (const p of room.players) {
    if (!p.socketId) continue;
    const s = io.sockets.sockets.get(p.socketId);
    if (!s) continue;
    s.emit('state', {
      me: p.id,
      room: summary,
      game: mod ? mod.view(room.game, p.id) : null,
    });
  }
}

// Save any games/rounds that just finished, and announce new top-3 scores.
async function saveResults(room) {
  const g = room.game;
  if (!g) return;
  const names = { ...(g.names || {}), ...Object.fromEntries(room.players.map((p) => [p.id, p.name])) };
  const recs = scoresLib.collectResults(g, names);
  for (const rec of recs) {
    try {
      const before = rec.kind === 'game' && scoresLib.BEST[rec.game] ? await store.forGame(rec.game) : null;
      await store.add(rec);
      if (rec.kind !== 'game') continue;
      systemChat(room, `🏆 Saved to the ${GAMES[rec.game].meta.name} high score board.`);
      if (!before) continue;
      const cfg = scoresLib.BEST[rec.game];
      const all = [...before, rec];
      const seen = new Set();
      for (const p of rec.players) {
        if (cfg.team || (rec.game === 'hearts' && !p.won)) continue;
        const rank = scoresLib.rankOf(rec.game, all, p.score);
        if (rank && rank <= 3 && !seen.has(p.name)) {
          seen.add(p.name);
          systemChat(room, `🎉 New high score! ${p.name}'s ${p.score} is #${rank} all-time in ${GAMES[rec.game].meta.name}.`);
        }
      }
      if (cfg.team) {
        const t = rec.players.find((p) => p.won);
        if (t) {
          const rank = scoresLib.rankOf(rec.game, all, t.score);
          if (rank && rank <= 3) systemChat(room, `🎉 New high score! ${rec.teams[t.team].join(' & ')}'s ${t.score} is #${rank} all-time in Spades.`);
        }
      }
    } catch (e) {
      console.error('Saving a result failed:', e.message);
    }
  }
}

function systemChat(room, text) {
  const msg = { id: crypto.randomUUID(), from: null, text, at: Date.now() };
  room.chat.push(msg);
  if (room.chat.length > 200) room.chat.shift();
  io.to(room.code).emit('chat', msg);
}

function attach(socket, room, player) {
  // Kick any older socket for the same player (e.g., a second tab).
  if (player.socketId && player.socketId !== socket.id) {
    const old = io.sockets.sockets.get(player.socketId);
    if (old) {
      old.emit('kicked', 'You opened the game in another tab.');
      old.data.code = null;
      old.leave(room.code);
    }
    if (room.voice.has(player.id)) {
      room.voice.delete(player.id);
      io.to(room.code).emit('voice:left', { id: player.id });
    }
  }
  player.socketId = socket.id;
  player.connected = true;
  socket.data.code = room.code;
  socket.data.pid = player.id;
  socket.join(room.code);
  socket.emit('chat:history', room.chat.slice(-100));
}

function getCtx(socket) {
  const room = rooms.get(socket.data.code);
  if (!room) return {};
  const player = room.players.find((p) => p.id === socket.data.pid);
  return { room, player };
}

function startGame(room) {
  const mod = GAMES[room.gameType];
  const ids = room.players.filter((p) => p.connected).map((p) => p.id);
  if (ids.length < mod.meta.minPlayers) return `${mod.meta.name} needs at least ${mod.meta.minPlayers} players.`;
  if (ids.length > mod.meta.maxPlayers) return `${mod.meta.name} allows at most ${mod.meta.maxPlayers} players.`;
  room.game = mod.create(shuffleCopy(ids), room.options);
  syncNames(room);
  return null;
}

// Games that write messages (Uno) look up names here.
function syncNames(room) {
  if (!room.game) return;
  room.game.names = Object.fromEntries(room.players.map((p) => [p.id, p.name]));
}

function shuffleCopy(a) {
  return shuffle([...a]);
}

io.on('connection', (socket) => {
  const reply = (ack, payload) => { if (typeof ack === 'function') ack(payload); };

  socket.on('create', ({ name, token } = {}, ack) => {
    if (!token) return reply(ack, { error: 'Missing token' });
    const id = publicId(token);
    const room = newRoom(id);
    const player = { id, name: cleanName(name), color: COLORS[0], connected: true, socketId: null };
    room.players.push(player);
    attach(socket, room, player);
    reply(ack, { ok: true, code: room.code });
    broadcast(room);
  });

  socket.on('join', ({ code, name, token } = {}, ack) => {
    const room = rooms.get(String(code || '').toUpperCase().trim());
    if (!room) return reply(ack, { error: 'No game room with that code.' });
    if (!token) return reply(ack, { error: 'Missing token' });
    const id = publicId(token);
    let player = room.players.find((p) => p.id === id);
    if (!player) {
      if (room.players.length >= MAX_ROOM) return reply(ack, { error: `This room is full (${MAX_ROOM} players).` });
      const used = new Set(room.players.map((p) => p.color));
      player = { id, name: cleanName(name), color: COLORS.find((c) => !used.has(c)) || COLORS[0], connected: true, socketId: null };
      room.players.push(player);
      if (room.game) systemChat(room, `${player.name} joined and will play in the next game.`);
      else systemChat(room, `${player.name} joined.`);
    } else {
      if (name) player.name = cleanName(name);
      if (!player.connected) systemChat(room, `${player.name} is back.`);
    }
    attach(socket, room, player);
    reply(ack, { ok: true, code: room.code });
    broadcast(room);
  });

  socket.on('rename', ({ name } = {}) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    player.name = cleanName(name);
    broadcast(room);
  });

  socket.on('leave', () => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    removeFromRoom(room, player, `${player.name} left.`);
    socket.leave(room.code);
    socket.data.code = null;
  });

  socket.on('setGame', ({ gameType, options } = {}, ack) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    if (player.id !== room.hostId) return reply(ack, { error: 'Only the host can choose the game.' });
    if (room.game) return reply(ack, { error: 'A game is in progress.' });
    if (gameType && GAMES[gameType] && gameType !== room.gameType) {
      room.gameType = gameType;
      room.options = { ...GAMES[gameType].meta.defaultOptions };
    }
    if (options && typeof options === 'object') {
      const allowed = Object.keys(GAMES[room.gameType].meta.defaultOptions);
      for (const k of allowed) if (k in options) room.options[k] = options[k];
    }
    reply(ack, { ok: true });
    broadcast(room);
  });

  socket.on('start', (_d, ack) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    if (player.id !== room.hostId) return reply(ack, { error: 'Only the host can start.' });
    if (room.game) return reply(ack, { error: 'A game is already running.' });
    const err = startGame(room);
    if (err) return reply(ack, { error: err });
    systemChat(room, `New game of ${GAMES[room.gameType].meta.name} started!`);
    reply(ack, { ok: true });
    broadcast(room);
  });

  socket.on('endGame', (_d, ack) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    if (player.id !== room.hostId) return reply(ack, { error: 'Only the host can end the game.' });
    if (room.pauseTimer) { clearTimeout(room.pauseTimer); room.pauseTimer = null; }
    room.game = null;
    reply(ack, { ok: true });
    broadcast(room);
  });

  socket.on('action', (action = {}, ack) => {
    const { room, player } = getCtx(socket);
    if (!room || !room.game) return reply(ack, { error: 'No game running.' });
    const mod = GAMES[room.game.type];
    if (!room.game.order.includes(player.id)) return reply(ack, { error: "You're watching this game — you'll join the next one." });
    syncNames(room);
    const res = mod.handle(room.game, player.id, action);
    reply(ack, res);
    if (res.error) return;
    if (res.pause && mod.resume) {
      const game = room.game;
      room.pauseTimer = setTimeout(() => {
        room.pauseTimer = null;
        if (room.game !== game) return;
        mod.resume(game);
        broadcast(room);
        saveResults(room);
      }, res.pause);
    }
    broadcast(room);
    saveResults(room);
  });

  socket.on('kick', ({ id } = {}, ack) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    if (player.id !== room.hostId) return reply(ack, { error: 'Only the host can remove players.' });
    const target = room.players.find((p) => p.id === id);
    if (!target || target.id === player.id) return reply(ack, { error: 'Cannot remove that player.' });
    const s = target.socketId && io.sockets.sockets.get(target.socketId);
    if (s) { s.emit('kicked', 'The host removed you from the room.'); s.leave(room.code); s.data.code = null; }
    removeFromRoom(room, target, `${target.name} was removed by the host.`);
    reply(ack, { ok: true });
  });

  socket.on('chat', ({ text } = {}) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    const t = String(text || '').trim().slice(0, 400);
    if (!t) return;
    const msg = { id: crypto.randomUUID(), from: player.id, text: t, at: Date.now() };
    room.chat.push(msg);
    if (room.chat.length > 200) room.chat.shift();
    io.to(room.code).emit('chat', msg);
  });

  socket.on('react', ({ emoji } = {}) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    const allowed = ['👏', '😂', '😱', '🎲', '🔥', '😭', '🎉', '👍'];
    if (!allowed.includes(emoji)) return;
    io.to(room.code).emit('react', { from: player.id, emoji });
  });

  // ---- Voice chat signaling (WebRTC mesh) ----
  socket.on('voice:join', () => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    const existing = [...room.voice].filter((id) => id !== player.id);
    room.voice.add(player.id);
    socket.emit('voice:peers', existing); // the newcomer calls everyone already in voice
    broadcast(room);
  });

  socket.on('voice:leave', () => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    if (room.voice.delete(player.id)) {
      io.to(room.code).emit('voice:left', { id: player.id });
      broadcast(room);
    }
  });

  socket.on('voice:signal', ({ to, data } = {}) => {
    const { room, player } = getCtx(socket);
    if (!room || !room.voice.has(player.id)) return;
    const target = room.players.find((p) => p.id === to);
    if (!target || !target.socketId || !room.voice.has(to)) return;
    io.to(target.socketId).emit('voice:signal', { from: player.id, data });
  });

  socket.on('voice:state', ({ muted, speaking } = {}) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    socket.to(room.code).emit('voice:state', { id: player.id, muted: !!muted, speaking: !!speaking });
  });

  socket.on('disconnect', () => {
    const { room, player } = getCtx(socket);
    if (!room || !player || player.socketId !== socket.id) return;
    player.connected = false;
    player.socketId = null;
    if (room.voice.delete(player.id)) io.to(room.code).emit('voice:left', { id: player.id });
    systemChat(room, `${player.name} disconnected.`);
    // hand host to someone online
    if (room.hostId === player.id) {
      const next = room.players.find((p) => p.connected);
      if (next) room.hostId = next.id;
    }
    broadcast(room);
  });
});

function removeFromRoom(room, player, message) {
  room.players = room.players.filter((p) => p !== player);
  if (room.voice.delete(player.id)) io.to(room.code).emit('voice:left', { id: player.id });
  if (room.game && room.game.order.includes(player.id)) {
    GAMES[room.game.type].removePlayer(room.game, player.id);
  }
  if (room.hostId === player.id) {
    const next = room.players.find((p) => p.connected) || room.players[0];
    room.hostId = next ? next.id : null;
  }
  if (room.players.length === 0) {
    rooms.delete(room.code);
    return;
  }
  systemChat(room, message);
  broadcast(room);
}

// Remove rooms nobody has touched in 12 hours.
setInterval(() => {
  const cutoff = Date.now() - 12 * 60 * 60 * 1000;
  for (const [code, room] of rooms) {
    if (room.lastActive < cutoff && !room.players.some((p) => p.connected)) rooms.delete(code);
  }
}, 30 * 60 * 1000).unref();

server.listen(PORT, () => {
  console.log(`Family Game Night running at http://localhost:${PORT}`);
});
