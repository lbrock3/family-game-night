/* Family Game Night client */
(() => {
  'use strict';

  // ---------- Tiny DOM helper (strings are always set as text, never HTML) ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else if (k === 'value') el.value = v;
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid === null || kid === undefined || kid === false) continue;
      el.appendChild(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const $ = (id) => document.getElementById(id);

  // ---------- Identity ----------
  function randomToken() {
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  const store = {
    get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
  };
  let token = store.get('fgn_token', null);
  if (!token) { token = randomToken(); store.set('fgn_token', token); }
  let myName = store.get('fgn_name', '');

  // ---------- State ----------
  let me = null;
  let room = null;
  let game = null;
  let chat = [];
  let currentCode = null;
  try { currentCode = sessionStorage.getItem('fgn_room'); } catch { /* ignore */ }
  let lastRollId = -1;
  let unread = 0;
  let showScores = false;
  let config = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
  fetch('/config').then((r) => r.json()).then((c) => { config = c; }).catch(() => {});

  const socket = io({ transports: ['websocket', 'polling'] });

  const player = (id) => (room && room.players.find((p) => p.id === id)) || { id, name: 'Someone', color: '#888', connected: false };
  const nameOf = (id) => (id === me ? 'You' : player(id).name);

  // ---------- Toasts / floaters ----------
  function toast(text, kind) {
    const t = h('div', { class: `toast ${kind || ''}` }, text);
    $('toasts').appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }
  function floatEmoji(emoji, who) {
    const f = h('div', { class: 'floater', style: { left: `${10 + Math.random() * 80}%` } }, emoji, h('small', null, who));
    $('floaters').appendChild(f);
    setTimeout(() => f.remove(), 2700);
  }

  function send(event, data) {
    return new Promise((resolve) => {
      socket.emit(event, data, (res) => {
        if (res && res.error) toast(res.error, 'error');
        resolve(res || {});
      });
    });
  }
  const act = (a) => send('action', a);

  // ---------- Socket events ----------
  socket.on('connect', () => {
    if (currentCode) {
      socket.emit('join', { code: currentCode, name: myName, token }, (res) => {
        if (res && res.error) { setRoomCode(null); render(); }
      });
    }
    if (voice.active) voiceRejoin();
  });
  socket.on('disconnect', () => toast('Connection lost — reconnecting…', 'error'));

  socket.on('state', (s) => {
    const prevGame = game;
    me = s.me; room = s.room; game = s.game;
    if (!game || !prevGame || prevGame.type !== game.type) showScores = false;
    render();
  });
  socket.on('chat:history', (msgs) => { chat = msgs; renderChat(); });
  socket.on('chat', (m) => {
    chat.push(m);
    if (chat.length > 200) chat.shift();
    renderChat();
    if (!$('sidebar').classList.contains('open') && window.matchMedia('(max-width: 860px)').matches && m.from !== me) {
      unread++; updateBadge();
    }
  });
  socket.on('react', ({ from, emoji }) => floatEmoji(emoji, nameOf(from)));
  socket.on('kicked', (why) => {
    toast(why, 'error');
    voiceLeave();
    setRoomCode(null); room = null; game = null; chat = [];
    render();
  });

  function setRoomCode(code) {
    currentCode = code;
    try {
      if (code) sessionStorage.setItem('fgn_room', code); else sessionStorage.removeItem('fgn_room');
    } catch { /* ignore */ }
    const url = new URL(location.href);
    if (code) url.searchParams.set('room', code); else url.searchParams.delete('room');
    history.replaceState(null, '', url);
  }

  // ---------- Rendering ----------
  function render() {
    const inRoom = !!(room && currentCode);
    $('topRoom').hidden = !inRoom;
    $('topVoice').hidden = !inRoom;
    $('sidebar').hidden = !inRoom;
    $('sidebarToggle').hidden = !inRoom;
    const main = $('main');
    main.replaceChildren();
    if (!inRoom) { main.appendChild(renderHome()); return; }
    $('roomCodeBtn').textContent = room.code;
    renderPlayers();
    renderVoiceButtons();
    if (!game) main.appendChild(renderLobby());
    else if (game.type === 'yahtzee') main.appendChild(renderYahtzee());
    else if (game.type === 'ohhell') main.appendChild(renderOhHell());
    else if (game.type === 'uno') main.appendChild(renderUno());
  }

  function renderHome() {
    const params = new URLSearchParams(location.search);
    const preCode = (params.get('room') || '').toUpperCase();
    const nameInput = h('input', { id: 'nameInput', maxlength: 20, placeholder: 'e.g. Dad', value: myName });
    const codeInput = h('input', { class: 'code-input', maxlength: 4, placeholder: 'ABCD', value: preCode });
    const saveName = () => {
      myName = nameInput.value.trim();
      store.set('fgn_name', myName);
      if (!myName) { toast('Type your name first.', 'error'); nameInput.focus(); return false; }
      return true;
    };
    const create = async () => {
      if (!saveName()) return;
      const res = await send('create', { name: myName, token });
      if (res.ok) setRoomCode(res.code);
    };
    const join = async () => {
      if (!saveName()) return;
      const code = codeInput.value.trim().toUpperCase();
      if (code.length !== 4) { toast('Room codes are 4 letters.', 'error'); return; }
      const res = await send('join', { code, name: myName, token });
      if (res.ok) setRoomCode(res.code);
    };
    codeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
    return h('div', { class: 'home' },
      h('h1', null, '🎲 Family Game Night 🃏'),
      h('div', { class: 'tagline' }, 'Play together from anywhere — with voice and text chat.'),
      h('div', { class: 'field', style: { maxWidth: '360px', margin: '0 auto 22px', textAlign: 'left' } },
        h('label', { for: 'nameInput' }, 'Your name'), nameInput),
      h('div', { class: 'home-cards' },
        h('div', { class: 'home-card' },
          h('h2', null, preCode ? 'Join the game' : 'Join a game'),
          h('div', { class: 'field' }, h('label', null, 'Room code'), codeInput),
          h('button', { class: 'btn primary big', onclick: join }, 'Join')),
        h('div', { class: 'home-card' },
          h('h2', null, 'Host a new game'),
          h('p', { style: { color: 'var(--muted)', margin: 0 } }, "You'll get a 4-letter code (and a link) to send to the family."),
          h('button', { class: 'btn big', onclick: create, style: { marginTop: 'auto' } }, 'Create room'))),
      h('div', { class: 'game-chips' },
        h('span', { class: 'chip' }, '🎲 Yahtzee · 1–8 players'),
        h('span', { class: 'chip' }, '🃏 Oh Hell · 3–7 players'),
        h('span', { class: 'chip' }, '🌈 Uno · 2–10 players')));
  }

  const GAME_INFO = {
    yahtzee: { emoji: '🎲', title: 'Yahtzee', min: 1, max: 8, desc: 'Roll five dice up to three times a turn and fill your scorecard. 1–8 players.' },
    ohhell: { emoji: '🃏', title: 'Oh Hell', min: 3, max: 7, desc: 'Bid exactly how many tricks you\'ll take — no more, no less. 3–7 players.' },
    uno: { emoji: '🌈', title: 'Uno', min: 2, max: 10, desc: 'Match colors and numbers, and don\'t forget to hit UNO! 2–10 players.' },
  };

  function renderLobby() {
    const isHost = room.hostId === me;
    const online = room.players.filter((p) => p.connected).length;
    const inviteUrl = `${location.origin}${location.pathname}?room=${room.code}`;
    const picker = h('div', { class: 'game-picker' },
      Object.entries(GAME_INFO).map(([id, g]) => h('button', {
        class: `game-option ${room.gameType === id ? 'selected' : ''}`,
        disabled: !isHost,
        onclick: () => send('setGame', { gameType: id }),
      }, h('span', { class: 'emoji' }, g.emoji), h('span', { class: 'title' }, g.title), h('span', { class: 'desc' }, g.desc))));

    let options = null;
    if (room.gameType === 'ohhell') {
      const maxPossible = Math.min(10, Math.floor(51 / Math.max(3, online)));
      const modeSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { mode: e.target.value } }) },
        h('option', { value: 'updown' }, 'Down then back up (full game)'),
        h('option', { value: 'down' }, 'Down only (shorter)'),
        h('option', { value: 'up' }, 'Up only (shorter)'));
      modeSel.value = room.options.mode || 'updown';
      const maxSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { maxCards: parseInt(e.target.value, 10) } }) },
        Array.from({ length: 10 }, (_, i) => 10 - i).map((n) => h('option', { value: n }, `${n} cards${n > maxPossible ? ` (max ${maxPossible} with ${online} players)` : ''}`)));
      maxSel.value = String(room.options.maxCards || 10);
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Hand sizes'), modeSel),
        h('div', { class: 'field' }, h('label', null, 'Biggest hand'), maxSel),
        h('div', { class: 'wait-note' }, 'Scoring: 1 point per trick, +10 for hitting your bid exactly.'));
    }

    if (room.gameType === 'uno') {
      options = h('div', { class: 'options-row' },
        h('div', { class: 'wait-note' }, 'House rules: no stacking · draw until you can play · press UNO at one card or get caught (+2) · Wild +4 anytime · first to empty their hand wins the round.'));
    }
    const need = GAME_INFO[room.gameType].min;
    const max = GAME_INFO[room.gameType].max;
    const canStart = online >= need && online <= max;
    return h('div', { class: 'lobby' },
      h('div', { class: 'invite' },
        h('div', null, h('div', { style: { color: 'var(--muted)', fontWeight: 700 } }, 'Room code'), h('div', { class: 'big-code' }, room.code)),
        h('div', { style: { flex: 1, minWidth: '200px' } }, 'Send this code or the invite link to the family. Everyone types their name, enters the code, and lands here.'),
        h('button', { class: 'btn primary', onclick: () => copyText(inviteUrl, 'Invite link copied!') }, '🔗 Copy invite link')),
      h('h2', null, isHost ? 'Pick a game' : 'Game'),
      picker,
      options,
      h('div', { class: 'lobby-head' },
        h('div', { class: 'wait-note' }, `${online} player${online === 1 ? '' : 's'} here. ${isHost ? '' : `Waiting for ${player(room.hostId).name} to start…`}`),
        isHost ? h('button', { class: 'btn good big', disabled: !canStart, onclick: () => send('start') },
          canStart ? `Start ${GAME_INFO[room.gameType].title} ▶` : `Need ${need}–${max} players`) : null));
  }

  function copyText(text, msg) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(() => toast(msg)).catch(() => prompt('Copy this:', text));
    } else {
      prompt('Copy this:', text);
    }
  }

  function renderPlayers() {
    const list = $('playerList');
    list.replaceChildren();
    const isHost = room.hostId === me;
    const order = game ? [...game.order, ...room.players.map((p) => p.id).filter((id) => !game.order.includes(id))] : room.players.map((p) => p.id);
    for (const id of order) {
      const p = room.players.find((x) => x.id === id);
      if (!p) continue;
      const inVoice = room.voice.includes(id);
      const vs = voice.remoteState.get(id) || {};
      const speaking = id === me ? voice.speaking : vs.speaking;
      const muted = id === me ? voice.muted : vs.muted;
      let score = null;
      if (game && game.type === 'yahtzee' && game.totals[id]) score = game.totals[id].total;
      if (game && game.type === 'ohhell' && id in game.scores) score = game.scores[id];
      if (game && game.type === 'uno' && id in game.wins) score = `${game.wins[id]} 🏆`;
      list.appendChild(h('li', { class: `${p.connected ? '' : 'offline'} ${game && game.current === id ? 'turn' : ''}` },
        h('span', { class: 'dot', style: { background: p.color } }),
        h('span', { class: 'name' }, p.name + (id === me ? ' (you)' : '')),
        inVoice ? h('span', { class: `mic ${speaking && !muted ? 'speaking' : ''}`, title: muted ? 'Muted' : 'In voice' }, muted ? '🔇' : '🎙️') : null,
        id === room.hostId ? h('span', { class: 'tag host' }, 'host') : null,
        !p.connected ? h('span', { class: 'tag' }, 'away') : null,
        game && !game.order.includes(id) ? h('span', { class: 'tag' }, 'watching') : null,
        score !== null ? h('span', { class: 'tag' }, String(score)) : null,
        isHost && id !== me ? h('button', { class: 'kick', title: `Remove ${p.name}`, onclick: () => { if (confirm(`Remove ${p.name} from the room?`)) send('kick', { id }); } }, '✕') : null));
    }
  }

  function renderChat() {
    const log = $('chatLog');
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    log.replaceChildren();
    for (const m of chat) {
      if (!m.from) { log.appendChild(h('div', { class: 'msg system' }, m.text)); continue; }
      const p = player(m.from);
      log.appendChild(h('div', { class: 'msg' }, h('span', { class: 'who', style: { color: p.color } }, p.name), m.text));
    }
    if (atBottom) log.scrollTop = log.scrollHeight;
  }

  // ---------- Yahtzee ----------
  const YZ_ROWS = [
    ['ones', 'Ones', 'Sum of 1s'], ['twos', 'Twos', 'Sum of 2s'], ['threes', 'Threes', 'Sum of 3s'],
    ['fours', 'Fours', 'Sum of 4s'], ['fives', 'Fives', 'Sum of 5s'], ['sixes', 'Sixes', 'Sum of 6s'],
    ['_upper'], ['_bonus'],
    ['threeKind', '3 of a Kind', 'Sum of all dice'], ['fourKind', '4 of a Kind', 'Sum of all dice'],
    ['fullHouse', 'Full House', '25'], ['smStraight', 'Sm. Straight', '30'], ['lgStraight', 'Lg. Straight', '40'],
    ['yahtzee', 'YAHTZEE', '50'], ['chance', 'Chance', 'Sum of all dice'],
    ['_ybonus'], ['_total'],
  ];
  const CAT_LABEL = Object.fromEntries(YZ_ROWS.filter((r) => r[1]).map((r) => [r[0], r[1]]));
  const PIPS = { 0: [], 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

  function die(value, i, { held, clickable, rolling }) {
    const el = h('button', {
      class: `die ${value ? '' : 'blank'} ${held ? 'held' : ''} ${rolling ? 'rolling' : ''}`,
      disabled: !clickable,
      'aria-label': value ? `Die showing ${value}${held ? ', held' : ''}` : 'Die',
      onclick: () => act({ type: 'hold', index: i }),
    });
    for (let k = 0; k < 9; k++) el.appendChild(h('span', { class: `pip ${PIPS[value].includes(k) ? 'on' : ''}` }));
    return el;
  }

  function renderYahtzee() {
    const g = game;
    const rolled = g.rollsLeft < 3;
    const newRoll = g.rollId !== lastRollId;
    lastRollId = g.rollId;
    const curName = nameOf(g.current);

    let banner;
    if (g.finished) banner = h('div', { class: 'turn-banner' }, 'Game over!');
    else if (g.myTurn) banner = h('div', { class: 'turn-banner' }, 'Your turn!', h('span', { class: 'sub' }, `Round ${g.round} of 13`));
    else banner = h('div', { class: 'turn-banner' }, `${curName}'s turn`, h('span', { class: 'sub' }, `Round ${g.round} of 13`));

    const dice = h('div', { class: 'dice-row' },
      g.dice.map((v, i) => die(v, i, { held: g.held[i] && rolled, clickable: g.myTurn && rolled && g.rollsLeft > 0, rolling: newRoll && v && !g.held[i] })));

    let hint = '';
    if (g.myTurn) {
      if (!rolled) hint = 'Roll the dice to start your turn.';
      else if (g.rollsLeft > 0) hint = 'Tap dice to hold them, roll again, or pick a box on your scorecard.';
      else hint = 'Pick a box on your scorecard.';
      if (g.joker) hint = 'Extra Yahtzee! Joker rules apply — choose from the highlighted boxes.';
    } else if (!g.finished && g.order.includes(me)) hint = 'Watch the dice… your turn is coming.';

    const rollBtn = g.myTurn ? h('button', { class: 'btn primary big', disabled: g.rollsLeft === 0, onclick: () => act({ type: 'roll' }) },
      g.rollsLeft === 3 ? '🎲 Roll!' : g.rollsLeft > 0 ? `🎲 Roll again (${g.rollsLeft} left)` : 'No rolls left') : null;

    const tray = h('div', { class: 'tray' },
      banner,
      dice,
      h('div', { class: 'roll-area' },
        rollBtn,
        h('div', { class: 'rolls-left', title: 'Rolls left' }, [0, 1, 2].map((k) => h('span', { class: k < g.rollsLeft ? 'on' : '' })))),
      h('div', { class: 'hint' }, hint),
      g.log.length ? h('div', { class: 'log' }, [...g.log].reverse().slice(0, 5).map((l) =>
        h('div', null, `${nameOf(l.pid)} scored ${l.pts} in ${CAT_LABEL[l.cat]}${l.note}`))) : null);

    // Scorecard
    const thead = h('thead', null, h('tr', null, h('th', null, ''),
      g.order.map((id) => h('th', { class: id === g.current && !g.finished ? 'cur' : '', style: { color: player(id).color } }, nameOf(id)))));
    const tbody = h('tbody');
    for (const [key, label, hintText] of YZ_ROWS) {
      if (key === '_upper') {
        tbody.appendChild(h('tr', { class: 'sub' }, h('td', null, 'Upper total'),
          g.order.map((id) => h('td', null, `${g.totals[id].upper}`, h('span', { class: 'cat-hint' }, g.totals[id].upper >= 63 ? '✓ bonus' : `${63 - g.totals[id].upper} to go`)))));
        continue;
      }
      if (key === '_bonus') {
        tbody.appendChild(h('tr', { class: 'sub' }, h('td', null, 'Bonus', h('span', { class: 'cat-hint' }, '35 if upper ≥ 63')),
          g.order.map((id) => h('td', null, String(g.totals[id].upperBonus)))));
        continue;
      }
      if (key === '_ybonus') {
        tbody.appendChild(h('tr', { class: 'sub' }, h('td', null, 'Yahtzee bonus', h('span', { class: 'cat-hint' }, '+100 each')),
          g.order.map((id) => h('td', null, String(g.totals[id].yahtzeeBonus)))));
        continue;
      }
      if (key === '_total') {
        tbody.appendChild(h('tr', { class: 'total' }, h('td', null, 'TOTAL'),
          g.order.map((id) => h('td', null, String(g.totals[id].total)))));
        continue;
      }
      tbody.appendChild(h('tr', null,
        h('td', null, h('span', { class: 'cat-name' }, label), h('span', { class: 'cat-hint' }, hintText)),
        g.order.map((id) => {
          const val = g.scores[id][key];
          const isCur = id === g.current && !g.finished;
          if (val !== undefined) return h('td', { class: isCur ? 'cur' : '' }, h('span', { class: 'scored' }, String(val)));
          if (isCur && g.moves && key in g.moves) {
            if (g.myTurn) {
              return h('td', { class: 'cur' }, h('button', {
                class: `pick ${g.moves[key] === 0 ? 'zero' : ''}`,
                title: g.moves[key] === 0 ? 'Scratch this box (score 0)' : `Score ${g.moves[key]}`,
                onclick: () => {
                  if (g.moves[key] === 0 && !confirm(`Score 0 in ${label}?`)) return;
                  act({ type: 'score', cat: key });
                },
              }, String(g.moves[key])));
            }
            return h('td', { class: 'cur' }, h('span', { class: 'ghost' }, String(g.moves[key])));
          }
          return h('td', { class: isCur ? 'cur' : '' }, '');
        })));
    }
    const card = h('div', { class: 'scorecard-wrap' }, h('table', { class: 'scorecard' }, thead, tbody));

    const wrap = h('div', null);
    if (!g.order.includes(me)) wrap.appendChild(h('div', { class: 'spectator-note', style: { maxWidth: '1150px', margin: '0 auto 14px' } }, "You joined mid-game — you're watching this one and will play in the next."));
    wrap.appendChild(h('div', { class: 'yz' }, tray, h('div', null, card, hostBar())));
    if (g.finished) wrap.appendChild(winnerModal(g.winners, (id) => g.totals[id].total, g.order));
    return wrap;
  }

  function hostBar() {
    if (room.hostId !== me) return null;
    return h('div', { class: 'game-actions', style: { marginTop: '14px' } },
      h('button', { class: 'btn danger', onclick: () => { if (game.finished || confirm('End this game for everyone and go back to the lobby?')) send('endGame'); } },
        game.finished ? 'Back to lobby' : 'End game'));
  }

  function winnerModal(winners, scoreOf, order) {
    const sorted = [...order].sort((a, b) => scoreOf(b) - scoreOf(a));
    const names = winners.map(nameOf);
    const title = winners.length > 1 ? `It's a tie! ${names.join(' & ')}` : winners[0] === me ? 'You win!' : `${names[0]} wins!`;
    return h('div', { class: 'overlay' }, h('div', { class: 'modal' },
      h('div', { class: 'winner-box' }, h('div', { class: 'trophy' }, '🏆'), h('h2', null, title)),
      game.aborted ? h('p', { style: { textAlign: 'center', color: 'var(--muted)' } }, 'The game ended early because a player left.') : null,
      h('table', { class: 'simple' },
        h('thead', null, h('tr', null, h('th', null, 'Player'), h('th', null, 'Score'))),
        h('tbody', null, sorted.map((id, i) => h('tr', null, h('td', null, `${i + 1}. ${nameOf(id)}`), h('td', null, String(scoreOf(id))))))),
      h('div', { class: 'modal-actions' },
        room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') :
          h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name} to pick the next game…`))));
  }

  // ---------- Oh Hell ----------
  const SUIT = { S: '♠', H: '♥', C: '♣', D: '♦' };
  const SUIT_NAME = { S: 'Spades', H: 'Hearts', C: 'Clubs', D: 'Diamonds' };
  const RANK = (r) => ({ 11: 'J', 12: 'Q', 13: 'K', 14: 'A' }[r] || String(r));
  const cid = (c) => `${c.r}${c.s}`;

  function cardEl(c, opts = {}) {
    const red = c.s === 'H' || c.s === 'D';
    return h(opts.onclick ? 'button' : 'div', {
      class: `card ${red ? 'red' : ''} ${opts.small ? 'small' : ''} ${opts.cls || ''}`,
      onclick: opts.onclick,
      'aria-label': `${RANK(c.r)} of ${SUIT_NAME[c.s]}`,
    },
    h('span', { class: 'corner' }, h('span', { class: 'r' }, RANK(c.r)), h('span', { class: 's' }, SUIT[c.s])),
    h('span', { class: 'center' }, SUIT[c.s]),
    h('span', { class: 'corner br' }, h('span', { class: 'r' }, RANK(c.r)), h('span', { class: 's' }, SUIT[c.s])));
  }

  function renderOhHell() {
    const g = game;
    const playing = g.order.includes(me);
    const totalBids = g.order.reduce((a, id) => a + (g.bids[id] ?? 0), 0);
    const allBid = g.order.every((id) => g.bids[id] !== null);

    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, 'Hand', h('b', null, `${g.roundIdx + 1} / ${g.rounds.length}`)),
      h('div', { class: 'info-pill' }, 'Cards', h('b', null, String(g.handSize))),
      h('div', { class: 'info-pill' }, 'Trump', cardEl(g.trump, { small: true }), h('b', null, SUIT_NAME[g.trump.s])),
      h('div', { class: 'info-pill' }, 'Bids', h('b', null, allBid ? `${totalBids} for ${g.handSize}` : `${totalBids} so far`),
        allBid ? h('span', { class: 'tag' }, totalBids > g.handSize ? 'overbid' : 'underbid') : null),
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } },
        h('button', { class: 'btn', onclick: () => { showScores = true; render(); } }, '📋 Scores'),
        hostBar()));

    // Seats (everyone except me, in turn order starting left of me)
    const seats = h('div', { class: 'seats' }, g.seatsFromMe.filter((id) => id !== me).map((id) => seatEl(id)));

    // Trick area
    let trickCards = g.trick;
    let winner = g.trickWinner;
    let msg = null;
    if (g.phase === 'trickEnd') msg = `${nameOf(winner)} ${winner === me ? 'take' : 'takes'} the trick!`;
    else if (g.phase === 'bidding') msg = g.myTurn ? 'Your bid!' : `${nameOf(g.current)} ${g.current === me ? 'are' : 'is'} bidding…`;
    else if (g.phase === 'playing' && trickCards.length === 0) msg = g.myTurn ? 'Your lead — play any card.' : `${nameOf(g.current)} to lead…`;
    const trick = h('div', { class: 'trick-area' },
      trickCards.length ? trickCards.map((t) => h('div', { class: `played ${t.pid === winner ? 'winner' : ''}` },
        cardEl(t.card), h('span', { class: 'by', style: { color: player(t.pid).color } }, nameOf(t.pid)))) : null,
      trickCards.length === 0 && msg ? h('div', { class: 'table-msg' }, msg) : null);
    const trickMsg = trickCards.length && msg ? h('div', { class: 'table-msg' }, msg) :
      (g.phase === 'playing' && trickCards.length ? h('div', { class: 'table-msg', style: { fontSize: '1rem' } }, g.myTurn ? 'Your turn — must follow suit if you can.' : `${nameOf(g.current)}'s turn`) : null);

    // Bid panel
    let bidPanel = null;
    if (g.phase === 'bidding' && g.myTurn) {
      bidPanel = h('div', { class: 'bid-panel' },
        h('h3', null, 'How many tricks will you take?'),
        h('div', { class: 'bid-buttons' }, Array.from({ length: g.handSize + 1 }, (_, b) => h('button', {
          class: 'btn primary', disabled: g.forbiddenBid === b, title: g.forbiddenBid === b ? "Dealer can't make the bids add up" : '',
          onclick: () => act({ type: 'bid', bid: b }),
        }, String(b)))),
        g.forbiddenBid !== null ? h('div', { class: 'bid-note' }, `You're the dealer, so you can't bid ${g.forbiddenBid} — the total can't equal ${g.handSize}.`) : null);
    }

    // My hand
    let handZone = null;
    if (playing && g.hand) {
      const active = g.phase === 'playing' && g.myTurn;
      const ok = new Set(g.playable);
      const myBid = g.bids[me];
      handZone = h('div', { class: 'hand-zone' },
        h('div', { class: 'my-stats' },
          g.dealer === me ? h('span', { class: 'dealer-chip', title: 'Dealer' }, 'D') : null,
          h('span', null, `Your bid: ${myBid ?? '—'}`),
          h('span', null, `Won: ${g.tricks[me]}`),
          myBid !== null ? statusBadge(myBid, g.tricks[me]) : null),
        h('div', { class: `hand ${active ? 'active' : ''}` }, g.hand.map((c) => {
          const id = cid(c);
          const can = ok.has(id);
          return cardEl(c, { cls: active ? (can ? 'ok' : 'no') : '', onclick: active && can ? () => act({ type: 'play', card: id }) : undefined });
        })));
    } else {
      handZone = h('div', { class: 'spectator-note' }, "You joined mid-game — you're watching this one and will play in the next.");
    }

    const table = h('div', { class: 'table' }, seats, trick, trickMsg, bidPanel, handZone);
    const wrap = h('div', { class: 'oh' }, info, table);

    if (g.phase === 'roundEnd') wrap.appendChild(roundEndModal());
    if (g.finished) wrap.appendChild(winnerModal(g.winners, (id) => g.scores[id], g.order));
    else if (showScores) wrap.appendChild(scoresModal());
    return wrap;
  }

  function statusBadge(bid, took) {
    if (took > bid) return h('span', { class: 'tag', style: { background: 'rgba(255,107,107,.25)', color: '#ffb3b3' } }, 'over!');
    if (took === bid) return h('span', { class: 'tag', style: { background: 'rgba(95,211,141,.25)', color: '#bff3d3' } }, 'on target');
    return h('span', { class: 'tag' }, `need ${bid - took}`);
  }

  function seatEl(id) {
    const g = game;
    const p = player(id);
    const bid = g.bids[id];
    const took = g.tricks[id];
    const n = g.handCounts[id] || 0;
    return h('div', { class: `seat ${g.current === id ? 'turn' : ''}` },
      h('div', { class: 'seat-name' },
        h('span', { class: 'dot', style: { background: p.color } }),
        p.name,
        g.dealer === id ? h('span', { class: 'dealer-chip', title: 'Dealer' }, 'D') : null,
        !p.connected ? h('span', { class: 'tag' }, 'away') : null),
      h('div', { class: 'seat-stats' },
        bid === null ? (g.current === id && g.phase === 'bidding' ? 'Bidding…' : 'No bid yet') :
          h('span', null, `Bid ${bid} · Won `, h('span', { class: took === bid ? 'made' : took > bid ? 'over' : '' }, String(took)))),
      h('div', { class: 'seat-stats' }, `Score ${g.scores[id]}`),
      h('div', { class: 'mini-backs' }, Array.from({ length: Math.min(n, 10) }, () => h('span', { class: 'mini-back' }))));
  }

  function roundEndModal() {
    const g = game;
    const last = g.history[g.history.length - 1];
    const rows = g.order.map((id) => {
      const r = last.results[id];
      return h('tr', null, h('td', null, nameOf(id)), h('td', null, String(r.bid)), h('td', null, String(r.took)),
        h('td', { class: r.made ? 'made-cell' : 'miss-cell' }, r.made ? `+${r.pts} ✓` : `+${r.pts}`),
        h('td', null, String(g.scores[id])));
    });
    const nextSize = g.rounds[g.roundIdx + 1];
    return h('div', { class: 'overlay' }, h('div', { class: 'modal' },
      h('h2', null, `Hand ${g.roundIdx + 1} results`),
      h('table', { class: 'simple' },
        h('thead', null, h('tr', null, h('th', null, 'Player'), h('th', null, 'Bid'), h('th', null, 'Took'), h('th', null, 'Points'), h('th', null, 'Total'))),
        h('tbody', null, rows)),
      h('div', { class: 'modal-actions' },
        h('span', { class: 'wait-note', style: { marginRight: 'auto' } }, `Next: ${nextSize} card${nextSize === 1 ? '' : 's'} each. Anyone can deal.`),
        h('button', { class: 'btn', onclick: () => { showScores = true; render(); } }, 'Full scoreboard'),
        h('button', { class: 'btn primary', onclick: () => act({ type: 'next' }) }, 'Deal next hand ▶'))));
  }

  function scoresModal() {
    const g = game;
    const body = g.history.map((r, i) => h('tr', null,
      h('td', null, `${i + 1}. ${r.handSize} card${r.handSize === 1 ? '' : 's'} `, h('span', { style: { color: r.trump.s === 'H' || r.trump.s === 'D' ? '#ff8a8a' : '#fff' } }, SUIT[r.trump.s])),
      g.order.map((id) => {
        const x = r.results[id];
        return h('td', { class: x.made ? 'made-cell' : 'miss-cell' }, `${x.took}/${x.bid} · ${x.pts}`);
      })));
    return h('div', { class: 'overlay', onclick: (e) => { if (e.target === e.currentTarget) { showScores = false; render(); } } },
      h('div', { class: 'modal' },
        h('h2', null, '📋 Scoreboard'),
        h('p', { class: 'wait-note' }, 'Each cell shows tricks taken / bid · points. Green = bid made (+10).'),
        h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'simple' },
          h('thead', null, h('tr', null, h('th', null, 'Hand'), g.order.map((id) => h('th', { style: { color: player(id).color } }, nameOf(id))))),
          h('tbody', null, body.length ? body : h('tr', null, h('td', { colspan: g.order.length + 1 }, 'No hands finished yet.'))),
          h('tfoot', null, h('tr', null, h('td', null, 'Total'), g.order.map((id) => h('td', null, String(g.scores[id]))))))),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn primary', onclick: () => { showScores = false; render(); } }, 'Close'))));
  }

  // ---------- Uno ----------
  let unoPendingWild = null; // card id waiting for a color choice
  const UNO_COLOR = { R: 'Red', Y: 'Yellow', G: 'Green', B: 'Blue' };
  const UNO_LABEL = { skip: '⊘', reverse: '⇄', draw2: '+2', wild: '★', wild4: '+4' };
  const UNO_NAME = { skip: 'Skip', reverse: 'Reverse', draw2: 'Draw Two', wild: 'Wild', wild4: 'Wild Draw Four' };

  function unoCard(c, opts = {}) {
    const label = UNO_LABEL[c.value] || c.value;
    const name = c.color === 'W' ? UNO_NAME[c.value] : `${UNO_COLOR[c.color]} ${UNO_NAME[c.value] || c.value}`;
    return h(opts.onclick ? 'button' : 'div', {
      class: `ucard uc-${c.color} ${opts.big ? 'big' : ''} ${opts.cls || ''}`,
      onclick: opts.onclick,
      'aria-label': name,
      title: name,
    },
    h('span', { class: 'uc-corner' }, label),
    h('span', { class: 'uc-oval' }, h('span', { class: 'uc-label' }, label)),
    h('span', { class: 'uc-corner br' }, label));
  }

  function unoBack(opts = {}) {
    return h(opts.onclick ? 'button' : 'div', { class: `ucard uc-back ${opts.big ? 'big' : ''} ${opts.cls || ''}`, onclick: opts.onclick, 'aria-label': 'Draw pile' },
      h('span', { class: 'uc-oval' }, h('span', { class: 'uc-label small' }, opts.text || 'DRAW')));
  }

  function colorPicker(title, onPick, onCancel) {
    return h('div', { class: 'overlay', onclick: (e) => { if (onCancel && e.target === e.currentTarget) onCancel(); } },
      h('div', { class: 'modal', style: { maxWidth: '420px', textAlign: 'center' } },
        h('h2', { style: { justifyContent: 'center' } }, title),
        h('div', { class: 'color-grid' }, ['R', 'Y', 'G', 'B'].map((col) =>
          h('button', { class: `color-btn uc-${col}`, onclick: () => onPick(col) }, UNO_COLOR[col]))),
        onCancel ? h('div', { class: 'modal-actions', style: { justifyContent: 'center' } }, h('button', { class: 'btn', onclick: onCancel }, 'Cancel')) : null));
  }

  function renderUno() {
    const g = game;
    const playing = g.order.includes(me);
    const ok = new Set(g.playable);
    if (unoPendingWild && !ok.has(unoPendingWild)) unoPendingWild = null;
    const colorName = g.color ? UNO_COLOR[g.color] : 'to be picked';

    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, 'Round', h('b', null, String(g.round))),
      h('div', { class: 'info-pill' }, 'Color', h('span', { class: `color-swatch uc-${g.color || 'W'}` }), h('b', null, colorName)),
      h('div', { class: 'info-pill', title: g.dir === 1 ? 'Clockwise' : 'Counter-clockwise' }, 'Direction', h('b', { class: 'dir-arrow' }, g.dir === 1 ? '↻' : '↺')),
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } }, hostBar()));

    // Other players
    const seats = h('div', { class: 'seats' }, g.seatsFromMe.filter((id) => id !== me).map((id) => {
      const p = player(id);
      const n = g.handCounts[id];
      return h('div', { class: `seat ${g.current === id ? 'turn' : ''}` },
        h('div', { class: 'seat-name' }, h('span', { class: 'dot', style: { background: p.color } }), p.name,
          !p.connected ? h('span', { class: 'tag' }, 'away') : null),
        h('div', { class: 'seat-stats' }, `${n} card${n === 1 ? '' : 's'} · ${g.wins[id]} 🏆`),
        h('div', { class: 'mini-backs' }, Array.from({ length: Math.min(n, 12) }, () => h('span', { class: 'mini-back uno-back' }))),
        n === 1 && g.unoCalled[id] ? h('div', { class: 'uno-flag' }, 'UNO!') : null,
        g.vulnerable === id && playing ? h('button', { class: 'btn catch-btn', onclick: () => act({ type: 'catch', target: id }) }, `🚨 Catch ${p.name}!`) : null);
    }));

    // Center: draw pile + discard
    const canDraw = g.myTurn && g.phase === 'playing' && !g.drawnId;
    const center = h('div', { class: 'uno-center' },
      h('div', { class: 'pile' },
        unoBack({ big: true, onclick: canDraw ? () => act({ type: 'draw' }) : undefined, cls: canDraw ? 'glow' : '' }),
        h('span', { class: 'pile-label' }, `${g.deckCount} left`)),
      h('div', { class: `pile discard ring-${g.color || 'W'}` },
        unoCard(g.top, { big: true }),
        h('span', { class: 'pile-label' }, `Play on ${colorName}`)));

    // Turn message + log
    let msg;
    if (g.phase === 'chooseColor') msg = g.myTurn ? 'Pick the starting color!' : `${nameOf(g.current)} is picking the color…`;
    else if (g.phase === 'playing') {
      if (g.myTurn) msg = g.drawnId ? 'You drew a card you can play — play it or keep it.' : ok.size ? 'Your turn! Play a matching card or draw.' : 'Nothing matches — tap the deck to draw.';
      else msg = `${nameOf(g.current)}'s turn`;
    } else msg = '';
    const log = h('div', { class: 'uno-log' }, g.log.slice(-3).map((l, i, arr) => h('div', { class: i === arr.length - 1 ? 'latest' : '' }, l)));

    // My hand + controls
    let handZone;
    if (playing && g.hand) {
      const active = g.myTurn && g.phase === 'playing';
      const iAmVulnerable = g.vulnerable === me;
      handZone = h('div', { class: 'hand-zone' },
        h('div', { class: 'my-stats' },
          h('span', null, `You: ${g.hand.length} card${g.hand.length === 1 ? '' : 's'}`),
          h('span', null, `${g.wins[me]} 🏆`),
          g.hand.length === 1 && g.unoCalled[me] ? h('span', { class: 'uno-flag inline' }, 'UNO!') : null),
        h('div', { class: 'uno-controls' },
          g.canUno || iAmVulnerable ? h('button', { class: `btn uno-btn ${iAmVulnerable ? 'urgent' : ''}`, onclick: () => act({ type: 'uno' }) }, 'UNO!') : null,
          active && g.drawnId ? h('button', { class: 'btn', onclick: () => act({ type: 'pass' }) }, 'Keep it & pass') : null,
          canDraw ? h('button', { class: 'btn', onclick: () => act({ type: 'draw' }) }, 'Draw') : null),
        h('div', { class: `hand uno-hand ${active ? 'active' : ''}` }, g.hand.map((c) => {
          const can = ok.has(c.id);
          return unoCard(c, {
            cls: `${active ? (can ? 'ok' : 'no') : ''} ${c.id === g.drawnId ? 'just-drawn' : ''}`,
            onclick: active && can ? () => {
              if (c.color === 'W') { unoPendingWild = c.id; render(); return; }
              act({ type: 'play', card: c.id });
            } : undefined,
          });
        })));
    } else {
      handZone = h('div', { class: 'spectator-note' }, "You joined mid-game — you're watching and can play next game.");
    }

    const table = h('div', { class: 'table uno-table' }, seats, center,
      msg ? h('div', { class: 'table-msg' }, msg) : null, log, handZone);
    const wrap = h('div', { class: 'oh' }, info, table);

    if (unoPendingWild) {
      wrap.appendChild(colorPicker('Pick a color', (col) => {
        const id = unoPendingWild; unoPendingWild = null;
        act({ type: 'play', card: id, color: col });
        render();
      }, () => { unoPendingWild = null; render(); }));
    } else if (g.phase === 'chooseColor' && g.myTurn) {
      wrap.appendChild(colorPicker('The first card is Wild — pick the color', (col) => act({ type: 'chooseStartColor', color: col })));
    }
    if (g.phase === 'roundEnd') wrap.appendChild(unoRoundModal());
    if (g.finished && g.aborted) wrap.appendChild(h('div', { class: 'overlay' }, h('div', { class: 'modal' },
      h('h2', null, 'Game ended'), h('p', null, 'Not enough players left to keep going.'),
      h('div', { class: 'modal-actions' }, room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : null))));
    return wrap;
  }

  function unoRoundModal() {
    const g = game;
    const w = g.roundWinner;
    const sorted = [...g.order].sort((a, b) => g.wins[b] - g.wins[a]);
    const last = g.history[g.history.length - 1];
    return h('div', { class: 'overlay' }, h('div', { class: 'modal' },
      h('div', { class: 'winner-box' }, h('div', { class: 'trophy' }, '🎉'), h('h2', null, w === me ? 'You win the round!' : `${nameOf(w)} wins the round!`)),
      h('table', { class: 'simple' },
        h('thead', null, h('tr', null, h('th', null, 'Player'), h('th', null, 'Cards left'), h('th', null, 'Rounds won'))),
        h('tbody', null, sorted.map((id) => h('tr', null, h('td', null, nameOf(id)), h('td', null, String(last.cardsLeft[id] ?? '')), h('td', null, String(g.wins[id])))))),
      h('div', { class: 'modal-actions' },
        h('span', { class: 'wait-note', style: { marginRight: 'auto' } }, 'Anyone can deal the next round.'),
        room.hostId === me ? h('button', { class: 'btn danger', onclick: () => send('endGame') }, 'Back to lobby') : null,
        h('button', { class: 'btn primary', onclick: () => act({ type: 'next' }) }, 'Deal next round ▶'))));
  }

  // ---------- Voice chat (WebRTC mesh; the server only relays signaling) ----------
  const voice = {
    active: false, stream: null, muted: false, speaking: false,
    peers: new Map(), // id -> { pc, audio, pending: [] }
    remoteState: new Map(),
    meter: null,
  };

  function renderVoiceButtons() {
    const joinBtn = $('voiceJoinBtn');
    joinBtn.hidden = voice.active;
    $('voiceMuteBtn').hidden = !voice.active;
    $('voiceLeaveBtn').hidden = !voice.active;
    $('voiceMuteBtn').textContent = voice.muted ? '🔇 Muted' : '🎙️ Live';
    $('voiceMuteBtn').classList.toggle('on', !voice.muted);
    $('voiceMuteBtn').classList.add('voice-btn');
    const others = room ? room.voice.filter((id) => id !== me).length : 0;
    joinBtn.textContent = others ? `🎙️ Join voice (${others} talking)` : '🎙️ Join voice';
  }

  async function voiceJoin() {
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast('Voice chat needs a secure (https://) link. Text chat still works!', 'error');
      return;
    }
    try {
      voice.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
    } catch (e) {
      toast('Microphone permission was blocked. Check your browser’s site settings.', 'error');
      return;
    }
    voice.active = true;
    voice.muted = false;
    startMeter();
    socket.emit('voice:join');
    renderVoiceButtons();
    if (room) renderPlayers();
  }

  function voiceRejoin() {
    for (const id of [...voice.peers.keys()]) closePeer(id);
    socket.emit('voice:join');
  }

  function voiceLeave() {
    if (!voice.active) return;
    socket.emit('voice:leave');
    for (const id of [...voice.peers.keys()]) closePeer(id);
    if (voice.stream) voice.stream.getTracks().forEach((t) => t.stop());
    voice.stream = null;
    voice.active = false;
    voice.speaking = false;
    stopMeter();
    renderVoiceButtons();
    if (room) renderPlayers();
  }

  function toggleMute() {
    voice.muted = !voice.muted;
    if (voice.stream) voice.stream.getAudioTracks().forEach((t) => { t.enabled = !voice.muted; });
    socket.emit('voice:state', { muted: voice.muted, speaking: false });
    renderVoiceButtons();
    if (room) renderPlayers();
  }

  function makePeer(id) {
    const pc = new RTCPeerConnection({ iceServers: config.iceServers });
    const audio = h('audio', { autoplay: true, playsinline: true });
    $('audioSink').appendChild(audio);
    const peer = { pc, audio, pending: [], makingOffer: false };
    voice.peers.set(id, peer);
    if (voice.stream) voice.stream.getTracks().forEach((t) => pc.addTrack(t, voice.stream));
    pc.onicecandidate = (e) => { if (e.candidate) socket.emit('voice:signal', { to: id, data: { candidate: e.candidate } }); };
    pc.ontrack = (e) => {
      audio.srcObject = e.streams[0];
      audio.play().catch(() => toast('Tap anywhere to hear voice chat.'));
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        toast(`Couldn't connect voice with ${player(id).name}. (Strict networks may need a TURN server — see README.)`, 'error');
      }
    };
    return peer;
  }

  function closePeer(id) {
    const p = voice.peers.get(id);
    if (!p) return;
    try { p.pc.close(); } catch { /* ignore */ }
    p.audio.remove();
    voice.peers.delete(id);
  }

  // Newcomer calls everyone already in voice.
  socket.on('voice:peers', async (ids) => {
    if (!voice.active) return;
    for (const id of ids) {
      closePeer(id);
      const peer = makePeer(id);
      try {
        const offer = await peer.pc.createOffer();
        await peer.pc.setLocalDescription(offer);
        socket.emit('voice:signal', { to: id, data: { sdp: peer.pc.localDescription } });
      } catch (e) { console.warn('offer failed', e); }
    }
    socket.emit('voice:state', { muted: voice.muted, speaking: false });
  });

  socket.on('voice:signal', async ({ from, data }) => {
    if (!voice.active) return;
    let peer = voice.peers.get(from);
    try {
      if (data.sdp) {
        if (data.sdp.type === 'offer') {
          if (peer) closePeer(from);
          peer = makePeer(from);
          await peer.pc.setRemoteDescription(data.sdp);
          const answer = await peer.pc.createAnswer();
          await peer.pc.setLocalDescription(answer);
          socket.emit('voice:signal', { to: from, data: { sdp: peer.pc.localDescription } });
          socket.emit('voice:state', { muted: voice.muted, speaking: false });
        } else if (peer) {
          await peer.pc.setRemoteDescription(data.sdp);
        }
        if (peer) {
          for (const c of peer.pending) await peer.pc.addIceCandidate(c).catch(() => {});
          peer.pending = [];
        }
      } else if (data.candidate && peer) {
        if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(data.candidate).catch(() => {});
        else peer.pending.push(data.candidate);
      }
    } catch (e) { console.warn('signal error', e); }
  });

  socket.on('voice:left', ({ id }) => {
    closePeer(id);
    voice.remoteState.delete(id);
    if (id === me) voiceLeave();
  });

  socket.on('voice:state', ({ id, muted, speaking }) => {
    voice.remoteState.set(id, { muted, speaking });
    if (room) renderPlayers();
  });

  // Local "speaking" meter — tells others when to light up your mic icon.
  function startMeter() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = new Ctx();
      const src = ctx.createMediaStreamSource(voice.stream);
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      const buf = new Uint8Array(an.fftSize);
      let quietSince = 0;
      const timer = setInterval(() => {
        an.getByteTimeDomainData(buf);
        let peak = 0;
        for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
        const now = Date.now();
        const loud = !voice.muted && peak > 14;
        let speaking = voice.speaking;
        if (loud) { speaking = true; quietSince = now; } else if (now - quietSince > 400) speaking = false;
        if (speaking !== voice.speaking) {
          voice.speaking = speaking;
          socket.emit('voice:state', { muted: voice.muted, speaking });
          if (room) renderPlayers();
        }
      }, 120);
      voice.meter = { ctx, timer };
    } catch { /* meter is optional */ }
  }
  function stopMeter() {
    if (!voice.meter) return;
    clearInterval(voice.meter.timer);
    voice.meter.ctx.close().catch(() => {});
    voice.meter = null;
  }

  // Resume remote audio after any tap (autoplay policies).
  document.addEventListener('click', () => {
    for (const p of voice.peers.values()) if (p.audio.paused && p.audio.srcObject) p.audio.play().catch(() => {});
  });

  // ---------- Static wiring ----------
  $('voiceJoinBtn').addEventListener('click', voiceJoin);
  $('voiceLeaveBtn').addEventListener('click', voiceLeave);
  $('voiceMuteBtn').addEventListener('click', toggleMute);
  $('roomCodeBtn').addEventListener('click', () => copyText(`${location.origin}${location.pathname}?room=${room.code}`, 'Invite link copied!'));
  $('chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('chatInput');
    const text = input.value.trim();
    if (!text) return;
    socket.emit('chat', { text });
    input.value = '';
  });
  const REACTS = ['👏', '😂', '😱', '🎲', '🔥', '😭', '🎉', '👍'];
  $('reactions').replaceChildren(...REACTS.map((emo) => h('button', { title: 'Send reaction', onclick: () => socket.emit('react', { emoji: emo }) }, emo)));
  $('sidebarToggle').addEventListener('click', () => {
    $('sidebar').classList.toggle('open');
    unread = 0; updateBadge();
  });
  document.addEventListener('click', (e) => {
    const sb = $('sidebar');
    if (sb.classList.contains('open') && !sb.contains(e.target) && !$('sidebarToggle').contains(e.target)) sb.classList.remove('open');
  });
  function updateBadge() {
    $('chatBadge').hidden = unread === 0;
    $('chatBadge').textContent = String(unread);
  }
  document.querySelector('.brand').addEventListener('click', () => {
    if (!room) return;
    if (confirm('Leave this room?')) {
      voiceLeave();
      socket.emit('leave');
      setRoomCode(null); room = null; game = null; chat = [];
      render();
    }
  });
  document.querySelector('.brand').style.cursor = 'pointer';

  render();
})();
