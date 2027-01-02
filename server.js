// Family Game Night server: rooms, games, text chat and voice-chat signaling.
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');
const { shuffle, randInt } = require('./games/rng');
const saves = require('./store');
const bots = require('./games/bots');
// How long a bot "thinks" before moving (tests make it quicker).
const BOT_DELAY_MS = Number(process.env.BOT_DELAY_MS || 1100);
// The pause that shows a finished trick (tests shorten it).
const PAUSE_SCALE = Number(process.env.PAUSE_SCALE || 1);

const GAMES = {
  yahtzee: require('./games/yahtzee'),
  ohhell: require('./games/ohhell'),
  uno: require('./games/uno'),
  wahoo: require('./games/wahoo'),
  spades: require('./games/spades'),
  hearts: require('./games/hearts'),
  rummy: require('./games/rummy'),
  jacktionary: require('./games/jacktionary'),
  president: require('./games/president'),
  mexicantrain: require('./games/mexicantrain'),
  holdem: require('./games/holdem'),
  spite: require('./games/spite'),
  taboo: require('./games/taboo'),
  balderdash: require('./games/balderdash'),
  pictionary: require('./games/pictionary'),
  mancala: require('./games/mancala'),
  chess: require('./games/chess'),
  boggle: require('./games/boggle'),
  wumpus: require('./games/wumpus'),
  oregon: require('./games/oregon'),
  flip7: require('./games/flip7'),
  mao: require('./games/mao'),
  risk: require('./games/risk'),
};
const MAX_ROOM = 15;

const PORT = process.env.PORT || 3000;
const app = express();

// Hosts like GoDaddy tell browsers to keep .js and .css files for weeks, so after an
// update people would keep running the old page. The page asks for "app.js?v=<fingerprint>"
// instead; the fingerprint changes whenever the file does, so browsers fetch the new one.
// The page itself (index.html) is never cached.
const PUBLIC = path.join(__dirname, 'public');
const fs = require('fs');
const fingerprint = (file) => crypto.createHash('sha256').update(fs.readFileSync(path.join(PUBLIC, file))).digest('hex').slice(0, 10);
// Every local script and stylesheet in the page gets a fingerprint (risk-geo.js was missed
// once, and iPhones kept an old copy).
const indexHtml = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8')
  .replace(/(src|href)="([\w.-]+\.(?:js|css))"/g, (m, attr, file) => (fs.existsSync(path.join(PUBLIC, file)) ? `${attr}="${file}?v=${fingerprint(file)}"` : m));
app.get(['/', '/index.html'], (_req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.type('html').send(indexHtml);
});
app.use(express.static(PUBLIC, { index: false }));
app.get('/healthz', (_req, res) => res.send('ok'));
// Drawing errors reported by browsers (messages only, no names), to help fix screens that fail on some phones
app.get('/debug/client-errors', (_req, res) => res.json(typeof clientErrors === 'undefined' ? [] : clientErrors));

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
const COLORS = ['#e4572e', '#2e86ab', '#76b041', '#f2a541', '#9b5de5', '#f15bb5', '#00a6a6', '#8d6e63', '#c0ca33', '#5c6bc0', '#ffd166', '#06d6a0', '#ef476f', '#118ab2', '#b5838d'];

const publicId = (token) => crypto.createHash('sha256').update(String(token)).digest('hex').slice(0, 12);

// A new code must not clash with a live room or with a saved game on this site.
async function makeCode(site) {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (let i = 0; i < 50; i++) {
    const code = Array.from({ length: 4 }, () => letters[randInt(letters.length)]).join('');
    if (rooms.has(code)) continue;
    let saved = null;
    try { saved = await saves.get(site, code); } catch { /* database hiccup: a live-room check is enough */ }
    if (!saved && !rooms.has(code)) return code;
  }
  throw new Error('Could not make a room code.');
}

// The web address a player connected through: "brockgame.com", the GoDaddy
// preview link, "localhost"... Saved games are kept separately for each one.
function siteOf(socket) {
  const h = socket.handshake.headers;
  const raw = String(h['x-forwarded-host'] || h.host || 'local').split(',')[0].trim().toLowerCase();
  return raw.replace(/:\d+$/, '').replace(/^www\./, '').slice(0, 190) || 'local';
}

const isFinished = (game) => !!game && (game.phase === 'finished' || game.finished === true);
// Bots are always "connected", so anything that asks "is anybody here?" must ask about people.
const humanHere = (room) => room.players.some((p) => p.connected && !p.bot);
// Correspondence games (Chess, Risk) carry on while nobody has the page open: bots still
// move and turn time limits still run.
const isCorr = (room) => !!(room && room.game && room.game.opts && room.game.opts.play === 'mail' && !isFinished(room.game));
const keepsGoing = (room) => humanHere(room) || isCorr(room);

function cleanName(name) {
  const n = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 20);
  return n || 'Player';
}

function newRoom(hostId, code, site) {
  const room = {
    code,
    site,
    hostId,
    claims: [],
    saveTimer: null,
    players: [],
    gameType: 'yahtzee',
    options: { ...GAMES.yahtzee.meta.defaultOptions },
    game: null,
    chat: [],
    voice: new Set(),
    lastActive: Date.now(),
    pauseTimer: null,
    turnTimer: null,
    botTimer: null,
  };
  rooms.set(room.code, room);
  return room;
}

function roomSummary(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    players: room.players.map((p) => ({ id: p.id, name: p.name, color: p.color, connected: p.connected, bot: p.bot ? p.bot.level : null })),
    botGames: bots.games,
    gameType: room.gameType,
    options: room.options,
    inGame: !!room.game,
    voice: [...room.voice],
    // "Same room" voice groups: who is sitting together, and which device in each group is the
    // room speaker (the only one there that plays the others and uses its mic).
    voiceGroups: Object.fromEntries(room.players.filter((p) => p.voiceGroup).map((p) => [p.id, p.voiceGroup])),
    voiceSpeakers: voiceSpeakers(room),
    // Seats in the current game whose player isn't here: someone on a new device can ask to take one.
    openSeats: room.game && !isFinished(room.game)
      ? room.game.order.filter((id) => !room.players.some((p) => p.id === id && p.connected))
        .map((id) => { const p = room.players.find((q) => q.id === id); return { id, name: p ? p.name : 'Player', color: p ? p.color : '#888' }; })
      : [],
    claims: room.claims.map((c) => ({ from: c.from, seat: c.seat })),
  };
}

// Keep one room speaker per "same room" group, chosen from the group's devices in voice.
// The first to join is the speaker; if the speaker leaves voice, the next one takes over.
function fixVoiceSpeakers(room) {
  room.voiceSpeaker = room.voiceSpeaker || {};
  const groups = new Set(room.players.filter((p) => p.voiceGroup).map((p) => p.voiceGroup));
  for (const g of Object.keys(room.voiceSpeaker)) if (!groups.has(g)) delete room.voiceSpeaker[g];
  for (const g of groups) {
    const inVoice = room.players.filter((p) => p.voiceGroup === g && room.voice.has(p.id));
    const cur = room.voiceSpeaker[g];
    if (!inVoice.some((p) => p.id === cur)) {
      if (inVoice.length) room.voiceSpeaker[g] = inVoice[0].id;
      else delete room.voiceSpeaker[g];
    }
  }
}
function voiceSpeakers(room) {
  fixVoiceSpeakers(room);
  return { ...room.voiceSpeaker };
}

// ---------- Saving games ----------
// A running game is saved shortly after every change, so a server restart, an
// update, or everyone closing their browsers never loses it.
function saveRecord(room) {
  const mod = GAMES[room.game.type];
  const seated = room.game.order.map((id) => room.players.find((p) => p.id === id)).filter(Boolean);
  return {
    site: room.site,
    code: room.code,
    updatedAt: Date.now(),
    summary: {
      gameType: room.game.type,
      title: mod.meta.name,
      players: seated.map((p) => ({ id: p.id, name: p.name, color: p.color, ...(p.bot ? { bot: true } : {}) })),
      ...(isCorr(room) ? { corr: true, waiting: mod.waiting ? mod.waiting(room.game) : [], deadline: mod.deadline ? mod.deadline(room.game) : null } : {}),
    },
    data: {
      v: 1,
      hostId: room.hostId,
      gameType: room.gameType,
      options: room.options,
      players: room.players.map((p) => ({ id: p.id, name: p.name, color: p.color, ...(p.bot ? { bot: p.bot } : {}) })),
      game: room.game,
      chat: room.chat.slice(-50),
    },
  };
}

function scheduleSave(room) {
  if (!room.game) return;
  if (isFinished(room.game)) {
    // A finished game has nothing to resume.
    clearTimeout(room.saveTimer); room.saveTimer = null;
    forgetSave(room);
    return;
  }
  if (room.saveTimer) return;
  room.saveTimer = setTimeout(() => guard('save', () => saveNow(room)), 600);
}

// Database writes for one room go one after another. Otherwise a save that is still
// on its way could land after the delete for a finished game and bring it back.
function queueStore(room, label, op) {
  room.storeQueue = (room.storeQueue || Promise.resolve())
    .then(op)
    .catch((e) => console.error(`Could not ${label} game ${room.code}:`, e.message));
  return room.storeQueue;
}

function saveNow(room) {
  clearTimeout(room.saveTimer);
  room.saveTimer = null;
  if (!room.game || isFinished(room.game)) return room.storeQueue || Promise.resolve();
  const rec = JSON.parse(JSON.stringify(saveRecord(room))); // a snapshot of this moment
  return queueStore(room, 'save', () => saves.put(rec));
}

function forgetSave(room) {
  clearTimeout(room.saveTimer);
  room.saveTimer = null;
  return queueStore(room, 'delete the save of', () => saves.remove(room.site, room.code));
}

// Rebuild a room from its save (after a restart, or when nobody had it open).
const restoring = new Map();
function restoreRoom(site, code) {
  if (rooms.has(code)) return Promise.resolve(rooms.get(code));
  const key = `${site}|${code}`;
  if (!restoring.has(key)) {
    restoring.set(key, (async () => {
      const rec = await saves.get(site, code);
      if (!rec || rooms.has(code)) return rooms.get(code) || null;
      const d = rec.data;
      if (!d || !d.game || !GAMES[d.game.type]) return null;
      const room = newRoom(d.hostId, code, site);
      room.gameType = d.gameType;
      room.options = d.options;
      room.players = d.players.map((p) => ({ ...p, connected: !!p.bot, socketId: null }));
      room.game = d.game;
      room.chat = Array.isArray(d.chat) ? d.chat : [];
      const mod = GAMES[room.game.type];
      if (mod.resume) mod.resume(room.game); // finish a trick that was on display when it was saved
      if (!isCorr(room)) resetClock(room); // a fresh turn timer for whoever's turn it is (correspondence deadlines are fixed dates)
      syncNames(room);
      systemChat(room, `Saved game of ${mod.meta.name} reopened.`);
      return room;
    })().finally(() => restoring.delete(key)));
  }
  return restoring.get(key);
}

// ---------- Turn timers ----------
// Games with a turn timer (Scrabble) tell the server when the current turn ends.
// The clock only runs while someone is in the room, so a saved game doesn't time out overnight.
function scheduleDeadline(room) {
  clearTimeout(room.turnTimer);
  room.turnTimer = null;
  const mod = room.game && GAMES[room.game.type];
  if (!mod || !mod.deadline || !keepsGoing(room)) return;
  const at = mod.deadline(room.game);
  if (!at) return;
  const game = room.game;
  room.turnTimer = setTimeout(() => guard('turn timer', () => {
    room.turnTimer = null;
    if (room.game !== game || mod.deadline(game) !== at) return;
    syncNames(room);
    mod.timeout(game);
    broadcast(room);
  }), Math.max(0, at - Date.now()) + 50);
}

function resetClock(room) {
  const mod = room.game && GAMES[room.game.type];
  if (mod && mod.resetClock) mod.resetClock(room.game);
}

// Apply a game action for a seated player (a person or a bot), then update everyone.
function runAction(room, pid, action, answer) {
  const mod = GAMES[room.game.type];
  syncNames(room);
  const res = mod.handle(room.game, pid, action);
  if (answer) answer(res);
  if (res.error || res.quiet) return res; // a quiet answer (like a score preview) changes nothing
  if (res.pause && mod.resume) {
    const game = room.game;
    clearTimeout(room.pauseTimer);
    room.pauseTimer = setTimeout(() => guard('trick pause', () => {
      room.pauseTimer = null;
      if (room.game !== game) return;
      mod.resume(game);
      broadcast(room);
    }), res.pause * PAUSE_SCALE);
  }
  broadcast(room);
  return res;
}

// ---------- Bots ----------
// After every change, see whether a bot has something to do; if so it moves after a short
// "thinking" pause. Bots only play while at least one person is in the room, so a saved
// game never plays itself.
function findBotMove(room) {
  const g = room.game;
  if (!g || isFinished(g) || !bots.supports(g.type) || !keepsGoing(room)) return null;
  const mod = GAMES[g.type];
  const seated = g.order.map((id) => room.players.find((p) => p.id === id));
  // In games where everyone plays at once (Boggle), bots take turns at random
  if (mod.meta.simultaneous) for (let i = seated.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [seated[i], seated[j]] = [seated[j], seated[i]]; }
  // Interruptions (catching a missing UNO, calling Rummy, challenging a word) come first;
  // otherwise whichever bot has a move. Quick follow-ups (holding dice, laying down a set
  // before discarding) happen faster than a full "thinking" pause.
  let found = null;
  for (const p of seated) {
    if (!p || !p.bot) continue;
    const action = bots.decide(g.type, mod.view(g, p.id), p.bot.level, p.id);
    if (!action) continue;
    if (action._priority) { found = { pid: p.id, action }; break; }
    if (!found) found = { pid: p.id, action };
  }
  if (found) {
    const { _priority: priority, _fast: fast, _wait: wait, ...action } = found.action;
    const delay = wait > 0 ? Math.round(wait * BOT_DELAY_MS / 1100) : fast ? Math.round(BOT_DELAY_MS * 0.35) : BOT_DELAY_MS + Math.floor(Math.random() * BOT_DELAY_MS * 0.5);
    return { pid: found.pid, action, delay: priority ? Math.round(BOT_DELAY_MS * 0.8) : delay };
  }
  // Between hands, people press "Next hand". If only bots are playing (people watching), a bot does it.
  if (g.phase === 'roundEnd' && seated.every((p) => p && p.bot)) {
    return { pid: seated[0].id, action: { type: 'next' }, delay: BOT_DELAY_MS * 5 };
  }
  return null;
}

function scheduleBots(room) {
  if (room.botTimer) return; // a bot is already about to move (it re-checks then)
  const first = guard('bot planning', () => findBotMove(room));
  if (!first) return;
  room.botTimer = setTimeout(() => guard('bot move', () => {
    room.botTimer = null;
    const mv = findBotMove(room); // the table may have changed while the bot was "thinking"
    if (!mv) return;
    const res = runAction(room, mv.pid, mv.action);
    if (res.error) console.error(`Bot move refused in ${room.code}:`, res.error, JSON.stringify(mv.action));
  }), first.delay);
}

function broadcast(room) {
  room.lastActive = Date.now();
  scheduleBots(room);
  scheduleSave(room);
  scheduleDeadline(room);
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
  if (!player) return {}; // removed from the room: treat as not in a room
  return { room, player };
}

// A socket that creates or joins a room while still in another one leaves the old one
// first, so it doesn't stay behind as a "connected" ghost player.
function detach(socket, exceptCode) {
  const { room, player } = getCtx(socket);
  if (!room || room.code === exceptCode) return;
  socket.leave(room.code);
  socket.data.code = null;
  if (player.socketId === socket.id) goOffline(room, player, `${player.name} left.`);
}

function startGame(room) {
  const mod = GAMES[room.gameType];
  const ids = room.players.filter((p) => p.connected).map((p) => p.id);
  const isBot = (id) => !!(room.players.find((p) => p.id === id) || {}).bot;
  if (ids.some(isBot) && !bots.supports(room.gameType)) {
    return `${mod.meta.name} is for people only. Remove the bots (✕) to play it.`;
  }
  if (ids.length < mod.meta.minPlayers) return `${mod.meta.name} needs at least ${mod.meta.minPlayers} players.`;
  if (ids.length > mod.meta.maxPlayers) return `${mod.meta.name} allows at most ${mod.meta.maxPlayers} players.`;
  let order = shuffleCopy(ids);
  const partner = room.gameType === 'spades' ? room.options.partner : null;
  if (partner && partner !== 'auto' && ids.includes(partner) && ids.includes(room.hostId) && partner !== room.hostId) {
    // The host picked a partner: they sit across from each other (seats 1 & 3).
    const others = shuffleCopy(ids.filter((id) => id !== room.hostId && id !== partner));
    order = shuffleCopy([[room.hostId, others[0], partner, others[1]], [others[0], room.hostId, others[1], partner]])[0];
  } else if (room.gameType === 'spades' && ids.some(isBot)) {
    // People sit as partners (seats 1 & 3), bots fill the other seats.
    const people = shuffleCopy(ids.filter((id) => !isBot(id)));
    const botIds = shuffleCopy(ids.filter(isBot));
    const seats = [0, 2, 1, 3];
    order = [];
    [...people, ...botIds].forEach((id, k) => { order[seats[k]] = id; });
  }
  room.game = mod.create(order, room.options);
  syncNames(room);
  return null;
}

// Games that write messages (Uno) look up names here.
function syncNames(room) {
  if (!room.game) return;
  room.game.names = Object.fromEntries(room.players.map((p) => [p.id, p.name]));
  room.game.botIds = room.players.filter((p) => p.bot).map((p) => p.id);
}

function shuffleCopy(a) {
  return shuffle([...a]);
}

// Run a callback, logging (not crashing on) any error. One bad message or a bug in
// one game must never take down every room on the server.
const clientErrors = []; // the last few drawing errors reported by browsers
function guard(label, fn) {
  try { return fn(); } catch (e) { console.error(`Error in ${label}:`, e); return undefined; }
}

io.on('connection', (socket) => {
  const reply = (ack, payload) => { if (typeof ack === 'function') ack(payload); };
  // Every event goes through here: the data is always an object (whatever a client
  // sends), the reply function is found wherever it is, and errors are caught.
  const on = (event, handler) => socket.on(event, async (...args) => {
    const ack = typeof args[args.length - 1] === 'function' ? args[args.length - 1] : null;
    const data = args[0] && typeof args[0] === 'object' && !Array.isArray(args[0]) ? args[0] : {};
    let answered = false;
    const once = ack ? (payload) => { if (!answered) { answered = true; ack(payload); } } : null;
    try {
      await handler(data, once);
    } catch (e) {
      console.error(`Error handling "${event}":`, e);
      if (once) once({ error: 'Something went wrong — please try again.' });
    }
  });

  on('create', async ({ name, token } = {}, ack) => {
    if (!token) return reply(ack, { error: 'Missing token' });
    detach(socket);
    const id = publicId(token);
    const site = siteOf(socket);
    let code;
    try { code = await makeCode(site); } catch { return reply(ack, { error: 'Could not create a room. Try again.' }); }
    const room = newRoom(id, code, site);
    const player = { id, name: cleanName(name), color: COLORS[0], connected: true, socketId: null };
    room.players.push(player);
    attach(socket, room, player);
    reply(ack, { ok: true, code: room.code });
    broadcast(room);
  });

  on('join', async ({ code, name, token } = {}, ack) => {
    const c = String(code || '').toUpperCase().trim().slice(0, 8);
    if (!token) return reply(ack, { error: 'Missing token' });
    let room = rooms.get(c);
    if (!room) {
      try { room = await restoreRoom(siteOf(socket), c); } catch (e) {
        console.error('Could not open saved game:', e.message);
        return reply(ack, { error: 'Could not open the saved game right now. Try again in a minute.' });
      }
    }
    if (!room) return reply(ack, { error: 'No game room with that code.' });
    detach(socket, room.code);
    const id = publicId(token);
    // Nobody can approve seats or start games without a host, so the first person
    // to arrive becomes host if the host isn't here.
    const hostHere = room.players.some((p) => p.id === room.hostId && p.connected);
    if (!humanHere(room) && !isCorr(room)) resetClock(room); // the clock was paused while the room was empty
    let player = room.players.find((p) => p.id === id);
    if (!player) {
      if (room.players.length >= MAX_ROOM) return reply(ack, { error: `This room is full (${MAX_ROOM} players).` });
      const used = new Set(room.players.map((p) => p.color));
      player = { id, name: cleanName(name), color: COLORS.find((c) => !used.has(c)) || COLORS[0], connected: true, socketId: null };
      room.players.push(player);
      if (room.game && seatsOpen(room)) systemChat(room, `${player.name} joined.`);
      else if (room.game) systemChat(room, `${player.name} joined and will play in the next game.`);
      else systemChat(room, `${player.name} joined.`);
    } else {
      if (name) player.name = cleanName(name);
      if (!player.connected) systemChat(room, `${player.name} is back.`);
    }
    if (!hostHere && room.hostId !== player.id) room.hostId = player.id;
    attach(socket, room, player);
    reply(ack, { ok: true, code: room.code });
    broadcast(room);
  });

  on('rename', ({ name } = {}) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    player.name = cleanName(name);
    broadcast(room);
  });

  // A browser that failed to draw a screen tells us why (kept in memory; see /debug/client-errors)
  on('clientError', ({ msg, ua } = {}) => {
    const entry = { at: new Date().toISOString(), msg: String(msg || '').slice(0, 1500), ua: String(ua || '').slice(0, 200) };
    if (clientErrors.some((x) => x.msg === entry.msg && x.ua === entry.ua)) return;
    clientErrors.push(entry);
    if (clientErrors.length > 30) clientErrors.shift();
    console.error('Client error:', entry.msg, '|', entry.ua);
  });

  on('leave', () => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    socket.leave(room.code);
    socket.data.code = null;
    if (room.game && !isFinished(room.game) && room.game.order.includes(player.id)) {
      // Leaving mid-game keeps your seat, so the game can be finished later.
      // (The host can still remove someone for good with Remove.)
      goOffline(room, player, `${player.name} left — their seat is saved. Room code ${room.code} brings them back.`);
      return;
    }
    removeFromRoom(room, player, `${player.name} left.`);
  });

  // Someone on a different device (or a new browser) takes over a seat in a saved game.
  on('claimSeat', ({ seat } = {}, ack) => {
    const { room, player } = getCtx(socket);
    if (!room || !room.game) return reply(ack, { error: 'No game running.' });
    if (room.game.order.includes(player.id)) return reply(ack, { error: 'You already have a seat.' });
    if (!seatIsOpen(room, seat)) return reply(ack, { error: 'That seat is not free.' });
    if (player.id === room.hostId) {
      takeSeat(room, player, seat);
      return reply(ack, { ok: true });
    }
    room.claims = room.claims.filter((c) => c.from !== player.id);
    room.claims.push({ from: player.id, seat });
    const seatName = (room.players.find((p) => p.id === seat) || {}).name || 'a player';
    systemChat(room, `${player.name} asked to take ${seatName}'s seat. The host can allow it.`);
    reply(ack, { ok: true, pending: true });
    broadcast(room);
  });

  on('answerClaim', ({ from, allow } = {}, ack) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    if (player.id !== room.hostId) return reply(ack, { error: 'Only the host can answer.' });
    const claim = room.claims.find((c) => c.from === from);
    if (!claim) return reply(ack, { error: 'That request is gone.' });
    room.claims = room.claims.filter((c) => c !== claim);
    const claimer = room.players.find((p) => p.id === from);
    if (!claimer) { reply(ack, { ok: true }); broadcast(room); return; }
    if (!allow) {
      systemChat(room, `The host said no to ${claimer.name}'s seat request.`);
      reply(ack, { ok: true });
      broadcast(room);
      return;
    }
    if (!seatIsOpen(room, claim.seat) || room.game.order.includes(claimer.id)) {
      reply(ack, { error: 'That seat is no longer free.' });
      broadcast(room);
      return;
    }
    takeSeat(room, claimer, claim.seat);
    reply(ack, { ok: true });
  });

  on('setGame', ({ gameType, options } = {}, ack) => {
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
      if (room.gameType === 'spades' && typeof room.options.partner !== 'string') room.options.partner = 'auto';
    }
    reply(ack, { ok: true });
    broadcast(room);
  });

  on('start', (_d, ack) => {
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

  on('endGame', (_d, ack) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    if (player.id !== room.hostId) return reply(ack, { error: 'Only the host can end the game.' });
    if (room.pauseTimer) { clearTimeout(room.pauseTimer); room.pauseTimer = null; }
    room.game = null;
    room.claims = [];
    clearTimeout(room.turnTimer);
    clearTimeout(room.botTimer); room.botTimer = null;
    forgetSave(room);
    reply(ack, { ok: true });
    broadcast(room);
  });

  // Host only: start the same game again with the same players and options, without going
  // back to the lobby (offered at the end of Flip 7).
  on('playAgain', (_d, ack) => {
    const { room, player } = getCtx(socket);
    if (!room || !room.game) return reply(ack, { error: 'No game running.' });
    if (player.id !== room.hostId) return reply(ack, { error: 'Only the host can start a new game.' });
    if (!room.game.finished) return reply(ack, { error: 'The game is still going.' });
    const old = room.game;
    clearTimeout(room.turnTimer);
    clearTimeout(room.botTimer); room.botTimer = null;
    room.game = null;
    room.claims = [];
    forgetSave(room);
    const err = startGame(room);
    if (err) { room.game = old; return reply(ack, { error: err }); }
    systemChat(room, `New game of ${GAMES[room.gameType].meta.name} started!`);
    reply(ack, { ok: true });
    broadcast(room);
  });

  on('action', (action, ack) => {
    const { room, player } = getCtx(socket);
    if (!room || !room.game) return reply(ack, { error: 'No game running.' });
    if (!room.game.order.includes(player.id)) return reply(ack, { error: "You're watching this game — you'll join the next one." });
    runAction(room, player.id, action, (res) => reply(ack, res));
  });

  // ---- Bots (host only, in the lobby) ----
  on('addBot', ({ level } = {}, ack) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    if (player.id !== room.hostId) return reply(ack, { error: 'Only the host can add bots.' });
    if (room.game) return reply(ack, { error: 'Add bots between games.' });
    if (!bots.supports(room.gameType)) return reply(ack, { error: `${GAMES[room.gameType].meta.name} is for people only — no bots.` });
    if (!bots.LEVELS.includes(level)) return reply(ack, { error: 'Pick Easy, Normal or Hard.' });
    const seated = room.players.filter((p) => p.connected).length;
    if (seated >= GAMES[room.gameType].meta.maxPlayers || room.players.length >= MAX_ROOM) return reply(ack, { error: 'The table is full.' });
    const usedNames = new Set(room.players.map((p) => p.name));
    const base = bots.NAMES.find((n) => !usedNames.has(`🤖 ${n}`)) || `Bot ${room.players.length + 1}`;
    const usedColors = new Set(room.players.map((p) => p.color));
    const bot = {
      id: `bot-${crypto.randomBytes(5).toString('hex')}`,
      name: `🤖 ${base}`,
      color: COLORS.find((c) => !usedColors.has(c)) || COLORS[0],
      connected: true,
      socketId: null,
      bot: { level },
    };
    room.players.push(bot);
    systemChat(room, `${bot.name} (${bots.LEVEL_NAMES[level]}) joined the table.`);
    reply(ack, { ok: true });
    broadcast(room);
  });

  // The host hands the host role to another person in the room
  on('makeHost', ({ id } = {}, ack) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    if (player.id !== room.hostId) return reply(ack, { error: 'Only the host can do that.' });
    const target = room.players.find((p) => p.id === id);
    if (!target || target.id === player.id) return reply(ack, { error: 'Pick someone else.' });
    if (target.bot) return reply(ack, { error: 'A bot can’t be the host.' });
    if (!target.connected) return reply(ack, { error: `${target.name} isn’t here right now.` });
    room.hostId = target.id;
    systemChat(room, `👑 ${player.name} made ${target.name} the host.`);
    broadcast(room);
    reply(ack, { ok: true });
  });

  on('kick', ({ id } = {}, ack) => {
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

  // ---- Saved games list (home screen) ----
  // Only games this device played in are listed, so a visitor to the site can't see the
  // family's games, names or room codes. (Anyone with the room code can still join.)
  on('saves:list', async ({ token } = {}, ack) => {
    const site = siteOf(socket);
    const me = token ? publicId(token) : null;
    if (!me) return reply(ack, { ok: true, keepDays: saves.KEEP_DAYS, games: [] });
    try {
      const list = (await saves.list(site)).filter((r) => GAMES[r.summary.gameType] && r.summary.players.some((p) => p.id === me)); // skip games that were removed
      // Correspondence games that aren't open right now (after a restart, say) are reopened
      // here, so a bot whose turn it is moves and a turn that ran out of time is settled.
      for (const r of list) {
        if (!r.summary.corr || rooms.has(r.code)) continue;
        const waitingOnBot = (r.summary.waiting || []).some((id) => r.summary.players.some((p) => p.id === id && p.bot));
        const late = r.summary.deadline && r.summary.deadline <= Date.now();
        if (waitingOnBot || late) {
          const room = await restoreRoom(site, r.code).catch(() => null);
          if (room) { syncNames(room); broadcast(room); }
        }
      }
      // Whose turn it is, from the open game if there is one
      const corrInfo = (r) => {
        const live = rooms.get(r.code);
        if (live && live.site === site && live.game) {
          if (!isCorr(live)) return null;
          const mod = GAMES[live.game.type];
          return { waiting: mod.waiting ? mod.waiting(live.game) : [], deadline: mod.deadline ? mod.deadline(live.game) : null };
        }
        return r.summary.corr ? { waiting: r.summary.waiting || [], deadline: r.summary.deadline || null } : null;
      };
      const nameIn = (r, id) => { const p = r.summary.players.find((q) => q.id === id); return p ? p.name : 'someone'; };
      reply(ack, {
        ok: true,
        keepDays: saves.KEEP_DAYS,
        games: list.map((r) => {
          const live = rooms.get(r.code);
          return {
            code: r.code,
            gameType: r.summary.gameType,
            title: (GAMES[r.summary.gameType] && GAMES[r.summary.gameType].meta.name) || r.summary.title,
            players: r.summary.players.map((p) => ({ name: p.name, color: p.color })),
            mine: !!me && r.summary.players.some((p) => p.id === me),
            updatedAt: live && live.game && live.site === site ? live.lastActive : r.updatedAt,
            playingNow: !!(live && live.site === site && humanHere(live)),
            ...(() => {
              const c = corrInfo(r);
              if (!c) return {};
              return { corr: true, myTurn: c.waiting.includes(me), waitingFor: c.waiting.filter((id) => id !== me).map((id) => nameIn(r, id)), deadline: c.deadline };
            })(),
          };
        }),
      });
    } catch (e) {
      console.error('Could not list saved games:', e.message);
      reply(ack, { error: 'Saved games are not available right now.' });
    }
  });

  on('saves:delete', async ({ code, token } = {}, ack) => {
    const site = siteOf(socket);
    const c = String(code || '').toUpperCase().trim().slice(0, 8);
    try {
      const rec = await saves.get(site, c);
      if (!rec) return reply(ack, { ok: true });
      const me = token ? publicId(token) : null;
      if (!rec.summary.players.some((p) => p.id === me)) return reply(ack, { error: 'Only someone who played in that game can delete it.' });
      const live = rooms.get(c);
      if (live && humanHere(live)) return reply(ack, { error: 'Someone is playing that game right now.' });
      if (live) {
        clearTimeout(live.saveTimer); clearTimeout(live.pauseTimer); clearTimeout(live.turnTimer);
        live.saveTimer = null;
        rooms.delete(c);
        await forgetSave(live); // after any save that was already on its way
      } else {
        await saves.remove(site, c);
      }
      reply(ack, { ok: true });
    } catch (e) {
      console.error('Could not delete saved game:', e.message);
      reply(ack, { error: 'Could not delete that game right now.' });
    }
  });

  on('chat', ({ text } = {}) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    const t = String(text || '').trim().slice(0, 400);
    if (!t) return;
    const msg = { id: crypto.randomUUID(), from: player.id, text: t, at: Date.now() };
    room.chat.push(msg);
    if (room.chat.length > 200) room.chat.shift();
    io.to(room.code).emit('chat', msg);
  });

  // ---- Live drawing (Pictionary): stroke pieces go straight to the room, not as a full state update ----
  on('draw:seg', (seg) => {
    const { room, player } = getCtx(socket);
    if (!room || !room.game) return;
    const mod = GAMES[room.game.type];
    if (!mod.drawSegment) return;
    const out = mod.drawSegment(room.game, player.id, seg);
    if (!out) return;
    socket.to(room.code).emit('draw:seg', out);
    scheduleSave(room);
  });
  on('draw:sync', (_data, ack) => {
    const { room } = getCtx(socket);
    if (!room || !room.game || !GAMES[room.game.type].drawing) return reply(ack, { error: 'No drawing here.' });
    reply(ack, { ok: true, ...GAMES[room.game.type].drawing(room.game) });
  });

  on('react', ({ emoji } = {}) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    const allowed = ['👏', '😂', '😱', '🎲', '🔥', '😭', '🎉', '👍'];
    if (!allowed.includes(emoji)) return;
    io.to(room.code).emit('react', { from: player.id, emoji });
  });

  // ---- Voice chat signaling (WebRTC mesh) ----
  on('voice:join', () => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    const existing = [...room.voice].filter((id) => id !== player.id);
    room.voice.add(player.id);
    socket.emit('voice:peers', existing); // the newcomer calls everyone already in voice
    broadcast(room);
  });

  on('voice:leave', () => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    if (room.voice.delete(player.id)) {
      io.to(room.code).emit('voice:left', { id: player.id });
      broadcast(room);
    }
  });

  on('voice:signal', ({ to, data } = {}) => {
    const { room, player } = getCtx(socket);
    if (!room || !room.voice.has(player.id)) return;
    const target = room.players.find((p) => p.id === to);
    if (!target || !target.socketId || !room.voice.has(to)) return;
    io.to(target.socketId).emit('voice:signal', { from: player.id, data });
  });

  on('voice:state', ({ muted, speaking, ptt } = {}) => {
    const { room, player } = getCtx(socket);
    if (!room) return;
    socket.to(room.code).emit('voice:state', { id: player.id, muted: !!muted, speaking: !!speaking, ptt: !!ptt });
  });

  // "We're in the same room": join a named group (or leave it with an empty name)
  on('voice:group', ({ name } = {}) => {
    const { room, player } = getCtx(socket);
    if (!room || !player) return;
    const clean = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 24) : '';
    const before = player.voiceGroup;
    player.voiceGroup = clean || null;
    if (before && before !== player.voiceGroup && room.voiceSpeaker && room.voiceSpeaker[before] === player.id) delete room.voiceSpeaker[before];
    broadcast(room);
  });
  // Choose the room speaker for your group: this device, or (with an id) another device in
  // the same room that's in voice
  on('voice:speaker', ({ id } = {}) => {
    const { room, player } = getCtx(socket);
    if (!room || !player || !player.voiceGroup) return;
    const target = id ? room.players.find((p) => p.id === id) : player;
    if (!target || target.voiceGroup !== player.voiceGroup || !room.voice.has(target.id)) return;
    room.voiceSpeaker = room.voiceSpeaker || {};
    room.voiceSpeaker[player.voiceGroup] = target.id;
    broadcast(room);
  });

  socket.on('disconnect', () => guard('disconnect', () => {
    const { room, player } = getCtx(socket);
    if (!room || !player || player.socketId !== socket.id) return;
    goOffline(room, player, `${player.name} disconnected.`);
  }));
});

// The player keeps their place in the room (and their seat in the game) but is not here.
function goOffline(room, player, message) {
  player.connected = false;
  player.socketId = null;
  room.claims = room.claims.filter((c) => c.from !== player.id);
  if (room.voice.delete(player.id)) io.to(room.code).emit('voice:left', { id: player.id });
  systemChat(room, message);
  // hand host to someone online
  if (room.hostId === player.id) {
    const next = room.players.find((p) => p.connected && !p.bot);
    if (next) room.hostId = next.id;
  }
  broadcast(room);
}

const seatsOpen = (room) => !!room.game && !isFinished(room.game) && room.game.order.some((id) => seatIsOpen(room, id));

function seatIsOpen(room, seat) {
  return !!room.game && !isFinished(room.game) && room.game.order.includes(seat)
    && !room.players.some((p) => p.id === seat && p.connected);
}

// Give `claimer` the seat that belonged to player id `seat`. Player ids are random
// 12-character codes, so swapping them everywhere in the saved game is safe.
function takeSeat(room, claimer, seat) {
  const mod = GAMES[room.game.type];
  if (room.pauseTimer) {
    clearTimeout(room.pauseTimer);
    room.pauseTimer = null;
    if (mod.resume) mod.resume(room.game);
  }
  const old = room.players.find((p) => p.id === seat);
  const swap = (obj) => JSON.parse(JSON.stringify(obj).split(seat).join(claimer.id));
  room.game = swap(room.game);
  room.chat = room.chat.map((m) => (m.from === seat ? { ...m, from: claimer.id } : m));
  room.claims = room.claims.filter((c) => c.from !== claimer.id && c.seat !== seat);
  if (room.hostId === seat) room.hostId = claimer.id;
  if (old) {
    // Take the seat's place in the player list and keep its color.
    claimer.color = old.color;
    room.players = room.players.filter((p) => p !== claimer);
    room.players[room.players.indexOf(old)] = claimer;
    systemChat(room, old.name === claimer.name ? `${claimer.name} is back in their seat.` : `${claimer.name} took ${old.name}'s seat.`);
  }
  syncNames(room);
  broadcast(room);
}

function removeFromRoom(room, player, message) {
  room.players = room.players.filter((p) => p !== player);
  if (room.voice.delete(player.id)) io.to(room.code).emit('voice:left', { id: player.id });
  if (room.game && room.game.order.includes(player.id)) {
    GAMES[room.game.type].removePlayer(room.game, player.id);
  }
  if (room.hostId === player.id) {
    const next = room.players.find((p) => p.connected && !p.bot) || room.players.find((p) => !p.bot);
    room.hostId = next ? next.id : null;
  }
  if (!room.players.some((p) => !p.bot)) {
    // Only bots (or nobody) left: close the room. A game in progress stays saved.
    clearTimeout(room.botTimer); clearTimeout(room.turnTimer); clearTimeout(room.pauseTimer);
    if (room.saveTimer) saveNow(room);
    rooms.delete(room.code);
    return;
  }
  systemChat(room, message);
  broadcast(room);
}

// Remove rooms nobody has touched in 12 hours.
setInterval(() => guard('room clean-up', () => {
  const cutoff = Date.now() - 12 * 60 * 60 * 1000;
  for (const [code, room] of rooms) {
    // (A game in a removed room stays saved and can be reopened from the home screen.)
    // (Correspondence games stay open, so their bots and time limits keep running, unless untouched for a month.)
    if (room.lastActive < cutoff && !humanHere(room) && (!isCorr(room) || room.lastActive < Date.now() - 30 * 24 * 60 * 60 * 1000)) {
      if (room.saveTimer) saveNow(room);
      clearTimeout(room.pauseTimer);
      clearTimeout(room.turnTimer);
      clearTimeout(room.botTimer);
      rooms.delete(code);
    }
  }
  saves.prune().catch((e) => console.error('Could not clean up old saves:', e.message));
}), 30 * 60 * 1000).unref();

// When the host restarts the app (an update, for example), write any unsaved moves first.
let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal}: saving games before stopping…`);
  const pending = [...rooms.values()].map((r) => (r.saveTimer ? saveNow(r) : r.storeQueue)).filter(Boolean);
  const timeout = new Promise((r) => setTimeout(r, 5000));
  await Promise.race([Promise.allSettled(pending), timeout]);
  await Promise.race([saves.close().catch(() => {}), timeout]);
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

server.listen(PORT, async () => {
  await saves.ready;
  console.log(`Family Game Night running at http://localhost:${PORT} (saved games: ${saves.describe()})`);
  saves.prune().catch((e) => console.error('Saved games are not available:', e.message));
  setImmediate(() => guard('loading the word list', () => { require('./games/words').load(); require('./games/bots/jacktionary').warm(); }));
});
