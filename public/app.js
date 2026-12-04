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
  // Button with an icon and a label; the label can be hidden on small phones (the title keeps it accessible).
  function setBtn(el, ico, lbl) {
    el.replaceChildren(h('span', { class: 'ico' }, ico), h('span', { class: 'lbl' }, lbl));
    el.title = lbl;
    el.setAttribute('aria-label', lbl);
  }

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
    const before = needsMe(prevGame);
    me = s.me; room = s.room; game = s.game;
    if (!game || !prevGame || prevGame.type !== game.type) showScores = false;
    render();
    if (!before && needsMe(game)) alertTurn(game);
  });

  // ---------- "Your turn" alerts ----------
  let soundOn = store.get('fgn_sound', '1') === '1';
  let audioCtx = null;
  function updateSoundBtn() {
    const b = document.getElementById('soundBtn');
    if (!b) return;
    setBtn(b, soundOn ? '🔔' : '🔕', soundOn ? 'Sound on' : 'Sound off');
    b.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
  }
  // Is this player being waited on right now?
  function needsMe(g) {
    if (!g || g.finished) return false;
    if (g.type === 'hearts' && g.phase === 'passing') return !!(g.myCards && !g.myPass);
    return !!g.myTurn;
  }
  function chime() {
    if (!soundOn) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtx = audioCtx || new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const t0 = audioCtx.currentTime;
      [[660, 0], [880, 0.16]].forEach(([f, d]) => {
        const o = audioCtx.createOscillator();
        const gn = audioCtx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        gn.gain.setValueAtTime(0.0001, t0 + d);
        gn.gain.exponentialRampToValueAtTime(0.25, t0 + d + 0.02);
        gn.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.45);
        o.connect(gn).connect(audioCtx.destination);
        o.start(t0 + d);
        o.stop(t0 + d + 0.5);
      });
    } catch { /* sound is optional */ }
  }
  let titleTimer = null;
  function alertTurn(g) {
    const text = g.type === 'hearts' && g.phase === 'passing' ? 'Pick 3 cards to pass' : 'Your turn!';
    const el = $('turnAlert');
    el.textContent = text;
    el.hidden = false;
    el.classList.remove('show');
    void el.offsetWidth; // restart the animation
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.hidden = true; }, 2200);
    chime();
    if (document.hidden && !titleTimer) {
      let on = false;
      titleTimer = setInterval(() => { on = !on; document.title = on ? '● Your turn!' : 'Family Game Night'; }, 900);
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && titleTimer) { clearInterval(titleTimer); titleTimer = null; document.title = 'Family Game Night'; }
  });
  // Unlock audio on the first tap (browsers require a click before sound can play).
  document.addEventListener('click', () => {
    if (!soundOn || audioCtx) return;
    try { const Ctx = window.AudioContext || window.webkitAudioContext; audioCtx = new Ctx(); } catch { /* ignore */ }
  }, { once: true });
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
    $('rulesBtn').hidden = !inRoom;
    $('soundBtn').hidden = !inRoom;
    $('leaveBtn').hidden = !inRoom;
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
    else if (game.type === 'wahoo') main.appendChild(renderWahoo());
    else if (game.type === 'spades') main.appendChild(renderSpades());
    else if (game.type === 'hearts') main.appendChild(renderHearts());
    else if (game.type === 'rummy') main.appendChild(renderRummy());
    else if (game.type === 'gin') main.appendChild(renderGin());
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
      h('div', { style: { marginTop: '22px' } }, h('button', { class: 'btn big', onclick: () => openHighScores('yahtzee') }, '🏆 High scores')),
      h('div', { class: 'game-chips' },
        h('span', { class: 'chip' }, '🎲 Yahtzee · 1–8 players'),
        h('span', { class: 'chip' }, '🃏 Oh Hell · 3–7 players'),
        h('span', { class: 'chip' }, '🌈 Uno · 2–10 players'),
        h('span', { class: 'chip' }, '🔴 Wahoo · 2–6 players'),
        h('span', { class: 'chip' }, '♠️ Spades · 4 players'),
        h('span', { class: 'chip' }, '♥️ Hearts · 4 players'),
        h('span', { class: 'chip' }, '🃁 Rummy · 2–6 players'),
        h('span', { class: 'chip' }, '🍸 Gin Rummy · 2 players')));
  }

  const GAME_GROUPS = [
    ['Dice & board games', ['yahtzee', 'wahoo']],
    ['Card games', ['uno', 'hearts', 'spades', 'ohhell', 'rummy', 'gin']],
  ];
  const GAME_INFO = {
    yahtzee: { emoji: '🎲', title: 'Yahtzee', min: 1, max: 8, desc: 'Roll five dice up to three times a turn and fill your scorecard. 1–8 players.' },
    ohhell: { emoji: '🃏', title: 'Oh Hell', min: 3, max: 7, desc: 'Bid exactly how many tricks you\'ll take — no more, no less. 3–7 players.' },
    rummy: { emoji: '🃁', title: 'Rummy', min: 2, max: 6, desc: 'Draw, lay down sets and runs, and be first to get rid of your cards. 2–6 players.' },
    gin: { emoji: '🍸', title: 'Gin Rummy', min: 2, max: 2, desc: 'Build melds in your hand, then knock — or go gin! Exactly 2 players.' },
    hearts: { emoji: '♥️', title: 'Hearts', min: 4, max: 4, desc: 'Dodge the hearts and the Queen of Spades — lowest score wins. Exactly 4 players.' },
    spades: { emoji: '♠️', title: 'Spades', min: 4, max: 4, desc: 'Partners bid together and spades are always trump. Exactly 4 players.' },
    wahoo: { emoji: '🔴', title: 'Wahoo', min: 2, max: 6, desc: 'Race your marbles around the board and home — and send everyone else\'s back to start. 2–6 players.' },
    uno: { emoji: '🌈', title: 'Uno', min: 2, max: 10, desc: 'Match colors and numbers, and don\'t forget to hit UNO! 2–10 players.' },
  };

  function renderLobby() {
    const isHost = room.hostId === me;
    const online = room.players.filter((p) => p.connected).length;
    const inviteUrl = `${location.origin}${location.pathname}?room=${room.code}`;
    const fits = (g) => online >= g.min && online <= g.max;
    const playersText = (g) => (g.min === g.max ? `${g.min} players` : `${g.min}–${g.max} players`);
    const tile = (id) => {
      const g = GAME_INFO[id];
      const ok = fits(g);
      return h('button', {
        class: `game-tile ${room.gameType === id ? 'selected' : ''} ${ok ? '' : 'unfit'}`,
        disabled: !isHost,
        'aria-pressed': room.gameType === id ? 'true' : 'false',
        onclick: () => send('setGame', { gameType: id }),
      },
      h('span', { class: 'emoji' }, g.emoji),
      h('span', { class: 'title' }, g.title),
      h('span', { class: 'tile-players' }, ok ? playersText(g) : online < g.min ? `Needs ${g.min}${g.min === g.max ? '' : '+'} players` : `Max ${g.max} players`));
    };
    const picker = h('div', { class: 'picker-groups' },
      GAME_GROUPS.map(([label, ids]) => h('div', { class: 'picker-group' },
        h('div', { class: 'picker-label' }, label),
        h('div', { class: 'game-tiles' }, ids.map(tile)))));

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

    if (room.gameType === 'wahoo') {
      const sel = (key, choices) => {
        const el = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { [key]: key === 'marbles' ? parseInt(e.target.value, 10) : e.target.value } }) },
          choices.map(([v, label]) => h('option', { value: v }, label)));
        el.value = String(room.options[key]);
        return el;
      };
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Passing'), sel('passing', [['noPassOwn', "Can't pass your own marbles"], ['noPassOthers', "Can pass your own, not others'"], ['passAny', 'Can pass any marble']])),
        h('div', { class: 'field' }, h('label', null, 'Marbles each'), sel('marbles', [['4', '4 marbles'], ['5', '5 marbles']])),
        h('div', { class: 'wait-note' }, `Roll a 1 or 6 to come out · 6 rolls again · exact roll to get home · ${online <= 4 ? '4' : '6'}-player board.`));
    }
    if (room.gameType === 'rummy' || room.gameType === 'gin') {
      const lenSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { length: e.target.value === 'tally' ? 'tally' : parseInt(e.target.value, 10) } }) },
        h('option', { value: '100' }, 'Play to 100'),
        h('option', { value: '250' }, 'Play to 250'),
        h('option', { value: '500' }, 'Play to 500'),
        h('option', { value: 'tally' }, 'Hand by hand (just count wins)'));
      lenSel.value = String(room.options.length ?? 100);
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Game length'), lenSel),
        h('div', { class: 'wait-note' }, room.gameType === 'rummy'
          ? 'Sets of 3–4 or runs of 3+ (aces low or high, no wrapping). Lay off on anyone’s melds. Going out scores the cards left in everyone else’s hands.'
          : 'Knock with 10 or less deadwood · Gin = +25 · undercut = +25 · aces low or high, no wrapping.'));
    }
    if (room.gameType === 'hearts') {
      options = h('div', { class: 'options-row' },
        h('div', { class: 'wait-note' }, 'Pass 3 cards left, right, across, then hold · 2♣ leads · no points on the first trick · hearts must be broken · shoot the moon gives everyone else 26 · game ends at 100, lowest score wins.'));
    }
    if (room.gameType === 'spades') {
      const nilSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { nil: e.target.value } }) },
        h('option', { value: 'nil' }, 'Nil allowed (±100)'),
        h('option', { value: 'blind' }, 'Nil (±100) and blind nil (±200)'),
        h('option', { value: 'none' }, 'No nil bids'));
      nilSel.value = room.options.nil || 'nil';
      const tSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { target: parseInt(e.target.value, 10) } }) },
        [500, 300, 250].map((t) => h('option', { value: t }, `${t} points`)));
      tSel.value = String(room.options.target || 500);
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Nil bids'), nilSel),
        h('div', { class: 'field' }, h('label', null, 'Play to'), tSel),
        h('div', { class: 'wait-note' }, 'Partners sit across from each other (teams are picked at random when the game starts). 10 bags = −100. A team at −200 loses.'));
    }
    if (room.gameType === 'uno') {
      options = h('div', { class: 'options-row' },
        h('div', { class: 'wait-note' }, 'House rules: no stacking · draw until you can play · press UNO at one card or get caught (+2) · Wild +4 anytime · first to empty their hand wins the round.'));
    }
    const need = GAME_INFO[room.gameType].min;
    const max = GAME_INFO[room.gameType].max;
    const canStart = online >= need && online <= max;
    const sel = GAME_INFO[room.gameType];
    let startNote;
    if (canStart) startNote = `${online} player${online === 1 ? '' : 's'} ready.`;
    else if (online < need) startNote = `${sel.title} needs ${need === max ? 'exactly' : 'at least'} ${need} players — ${online} ${online === 1 ? 'is' : 'are'} here. Invite more, or pick another game.`;
    else startNote = `${sel.title} allows at most ${max} players — ${online} are here. Pick another game.`;
    return h('div', { class: 'lobby' },
      h('div', { class: 'invite' },
        h('div', null, h('div', { class: 'invite-label' }, 'Room code'), h('div', { class: 'big-code' }, room.code)),
        h('div', { class: 'invite-text' }, 'Send this code or the invite link to the family. Everyone types their name and the code to join.'),
        h('button', { class: 'btn primary', onclick: () => copyText(inviteUrl, 'Invite link copied!') }, '🔗 Copy invite link')),
      h('h2', null, isHost ? 'Pick a game' : `${player(room.hostId).name} is picking the game`),
      picker,
      h('div', { class: 'game-details' },
        h('div', { class: 'details-head' },
          h('span', { class: 'emoji' }, sel.emoji),
          h('div', null, h('div', { class: 'title' }, sel.title), h('div', { class: 'desc' }, sel.desc)),
          h('div', { class: 'details-buttons' },
            h('button', { class: 'btn', onclick: () => openRules(room.gameType, room.options) }, '📖 How to play'),
            h('button', { class: 'btn', onclick: () => openHighScores(room.gameType) }, '🏆 High scores'))),
        options),
      h('div', { class: 'start-bar' },
        h('div', { class: `start-note ${canStart ? '' : 'warn'}` }, isHost ? startNote : `${startNote} Waiting for ${player(room.hostId).name} to start…`),
        isHost ? h('button', { class: 'btn good big', disabled: !canStart, onclick: () => send('start') },
          canStart ? `Start ${sel.title} ▶` : `Can't start yet`) : null));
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
      if (game && game.type === 'wahoo' && id in game.home) score = `🏠 ${game.home[id]}/${game.M}`;
      if (game && game.type === 'hearts' && id in game.scores) score = String(game.scores[id]);
      if (game && (game.type === 'rummy' || game.type === 'gin') && id in game.scores) score = game.opts.length === 'tally' ? `${game.wins[id]} 🏆` : String(game.scores[id]);
      if (game && game.type === 'spades' && game.order.includes(id)) score = String(game.score[game.teams[0].includes(id) ? 0 : 1]);
      list.appendChild(h('li', { class: `${p.connected ? '' : 'offline'} ${game && game.current === id ? 'turn' : ''}` },
        h('span', { class: 'dot', style: { background: game && game.type === 'wahoo' && game.seatOf && id in game.seatOf ? SEAT_COLORS[game.seatOf[id]]
          : game && game.type === 'spades' && game.order.includes(id) ? TEAM_COLORS[game.teams[0].includes(id) ? 0 : 1] : p.color } }),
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

  // ---------- How to play ----------
  function rulesFor(type, o = {}) {
    switch (type) {
      case 'yahtzee': return [
        ['Goal', ['Get the highest total score after 13 rounds.']],
        ['Your turn', ['Press Roll. You get up to 3 rolls.', 'Tap a die to hold it (it lifts up and says HELD). Held dice are not rolled again.', 'When you’re happy, tap a number on your column of the scorecard to score it. Each box can be used once.']],
        ['Scoring', ['Ones–Sixes: add up only that number.', 'Score 63 or more in the top section for a 35-point bonus.', '3 of a Kind / 4 of a Kind: add up all five dice.', 'Full House (3 + 2) = 25 · Small Straight (4 in a row) = 30 · Large Straight (5 in a row) = 40.', 'YAHTZEE (all five the same) = 50. Each extra Yahtzee is a 100-point bonus.', 'Chance: add up all five dice — use it for anything.', 'If nothing fits, you must put a 0 in a box (you’ll be asked to confirm).']],
      ];
      case 'wahoo': return [
        ['Goal', [`Be the first to move all ${o.marbles || 4} of your marbles around the board and into your home row.`]],
        ['Your turn', ['Press Roll, then tap a glowing marble to move it.', 'Roll a 1 or a 6 to bring a marble out of your base onto your start hole.', 'Rolling a 6 gives you another roll.', 'If no marble can move, your turn passes automatically.']],
        ['Rules', ['Landing exactly on someone else’s marble sends it back to their base.', 'You can never land on your own marble.',
          o.passing === 'passAny' ? 'You can jump over any marble.' : o.passing === 'noPassOthers' ? 'You can jump over your own marbles, but not anyone else’s.' : 'You can’t jump over your own marbles (you can jump other players’).',
          'You need the exact number to move into your home row.']],
      ];
      case 'uno': return [
        ['Goal', ['Be the first to play all your cards.']],
        ['Your turn', ['Play a card that matches the color, number or symbol on the pile (bright cards are playable).', 'Wild cards can always be played — then pick the color.', 'Can’t play? Tap the deck. You keep drawing until you get a card you can play, then play it or keep it.']],
        ['Action cards', ['Skip ⊘: the next player misses a turn.', 'Reverse ⇄: changes direction.', '+2: the next player draws 2 and misses a turn (no stacking).', 'Wild +4: pick a color; the next player draws 4 and misses a turn. Can be played anytime.']],
        ['UNO!', ['When you’re down to one card, press the red UNO! button.', 'If you forget, anyone can press Catch! and you draw 2.']],
      ];
      case 'hearts': return [
        ['Goal', ['Take as few points as possible. When someone reaches 100, the lowest score wins.']],
        ['Passing', ['Before each hand, tap 3 cards to pass, then press Pass. Direction rotates: left, right, across, then no pass.']],
        ['Playing', ['Whoever has the 2♣ leads it.', 'Follow the suit that was led if you can. The highest card of that suit takes the trick.', 'You can’t lead hearts until a heart has been played.', 'No hearts or Q♠ on the very first trick (unless you have nothing else).']],
        ['Points', ['Each heart = 1 point. Queen of Spades = 13 points.', 'Shoot the moon: take ALL the hearts and the Q♠, and everyone else gets 26 instead of you.']],
      ];
      case 'spades': return [
        ['Goal', [`You and your partner (across from you) play as a team. First team to ${o.target || 500} wins.`]],
        ['Bidding', ['Guess how many tricks you’ll take. Your bid and your partner’s are added together.',
          o.nil === 'none' ? 'Every bid must be at least 1.' : 'Nil: bid that you’ll take no tricks at all (+100 if you do it, −100 if not).',
          o.nil === 'blind' ? 'Blind nil: before looking at your cards, bid nil for ±200.' : null].filter(Boolean)],
        ['Playing', ['Follow the suit that was led if you can.', 'Spades always win over other suits. You can’t lead a spade until one has been played on another suit.']],
        ['Scoring', ['Make your team’s bid: 10 points per trick bid, +1 for each extra trick.', 'Miss it: lose 10 points per trick bid.', 'Extra tricks are “bags” — every 10 bags costs 100 points.', 'A team that drops to −200 loses.']],
      ];
      case 'ohhell': return [
        ['Goal', ['Bid exactly how many tricks you’ll take each hand — no more, no less.']],
        ['Each hand', ['The number of cards changes every hand.', 'The card turned up shows the trump suit — trump beats every other suit.', 'Everyone bids. The dealer bids last and can’t make the bids add up to the number of cards.']],
        ['Playing', ['Follow the suit that was led if you can. Highest trump wins, otherwise the highest card of the suit led.']],
        ['Scoring', ['1 point for every trick you take, plus 10 if you take exactly what you bid.']],
      ];
      case 'rummy': return [
        ['Goal', ['Be the first to get rid of all your cards.']],
        ['Your turn', ['1. Draw: tap the deck, or tap the top discard to take it.', '2. Lay down (optional): tap cards to select them, then press Meld selected. To add cards to a meld already on the table, select them and tap that meld.', '3. Discard: select one card and press Discard selected.']],
        ['Melds', ['A set: 3 or 4 cards of the same number (7♠ 7♥ 7♦).', 'A run: 3 or more in a row in the same suit (4♥ 5♥ 6♥).', 'Aces can be low (A-2-3) or high (Q-K-A).']],
        ['Scoring', [`Going out scores the cards left in everyone else’s hands: Ace 1, J/Q/K 10, others their number. ${o.length === 'tally' ? 'We just count who wins each hand.' : `First to ${o.length || 100} wins.`}`]],
      ];
      case 'gin': return [
        ['Goal', ['Make sets and runs in your hand and knock before your opponent.']],
        ['Your turn', ['Draw from the deck or take the top discard, then pick one card to discard.', 'Your hand is sorted into melds for you. The cards that don’t fit are “deadwood”.']],
        ['Knocking', ['When your deadwood adds up to 10 or less, a Knock button appears — press it to end the hand.', 'With 0 deadwood you get the GIN! button: +25 bonus.', 'Your opponent can add their loose cards onto your melds. If they end up with less (or equal) deadwood than you, they “undercut” you and get +25.']],
        ['Scoring', [`Ace 1, J/Q/K 10, others their number. ${o.length === 'tally' ? 'We just count who wins each hand.' : `First to ${o.length || 100} wins.`}`]],
      ];
      default: return [];
    }
  }

  function openRules(type, opts) {
    const info = GAME_INFO[type];
    if (!info) return;
    const sections = rulesFor(type, opts || {});
    const close = () => closeRules();
    const modal = h('div', { class: 'overlay rules-overlay', onclick: (e) => { if (e.target === e.currentTarget) close(); } },
      h('div', { class: 'modal rules-modal', role: 'dialog', 'aria-label': `How to play ${info.title}` },
        h('h2', null, `${info.emoji} How to play ${info.title}`),
        sections.map(([head, items]) => h('section', { class: 'rules-section' },
          h('h3', null, head),
          h('ul', null, items.map((t) => h('li', null, t))))),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn primary big', onclick: close }, 'Got it'))));
    $('rulesHost').replaceChildren(modal);
  }
  function closeRules() { $('rulesHost').replaceChildren(); }

  // ---------- High score boards ----------
  const MEDALS = ['🥇', '🥈', '🥉'];
  const fmtDate = (iso) => {
    try { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); } catch { return ''; }
  };
  let hsGame = 'yahtzee';
  async function openHighScores(type) {
    if (GAME_INFO[type]) hsGame = type;
    const body = h('div', { class: 'hs-body' }, h('p', { class: 'wait-note' }, 'Loading…'));
    const tabs = h('div', { class: 'hs-tabs', role: 'tablist' }, GAME_GROUPS.flatMap(([, ids]) => ids).map((id) => h('button', {
      class: `hs-tab ${id === hsGame ? 'selected' : ''}`, role: 'tab', 'aria-selected': id === hsGame ? 'true' : 'false',
      onclick: () => openHighScores(id),
    }, h('span', null, GAME_INFO[id].emoji), ` ${GAME_INFO[id].title}`)));
    const modal = h('div', { class: 'overlay rules-overlay', onclick: (e) => { if (e.target === e.currentTarget) closeRules(); } },
      h('div', { class: 'modal hs-modal', role: 'dialog', 'aria-label': 'High scores' },
        h('h2', null, '🏆 High scores'),
        tabs,
        body,
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn primary big', onclick: closeRules }, 'Close'))));
    $('rulesHost').replaceChildren(modal);
    const want = hsGame;
    let data;
    try {
      const r = await fetch(`/api/scores?game=${encodeURIComponent(want)}`);
      data = await r.json();
      if (!r.ok) throw new Error(data.error || 'failed');
    } catch {
      body.replaceChildren(h('p', { class: 'wait-note' }, 'Could not load high scores right now. Try again in a moment.'));
      return;
    }
    if (want !== hsGame) return; // another tab was picked meanwhile
    body.replaceChildren(...hsContent(want, data));
  }

  function hsContent(type, d) {
    const info = GAME_INFO[type];
    if (!d.wins.length) {
      return [h('div', { class: 'hs-empty' }, h('div', { class: 'trophy' }, info.emoji),
        h('p', null, `No ${info.title} ${type === 'uno' ? 'rounds' : 'games'} finished yet.`),
        h('p', { class: 'wait-note' }, 'Finish a game and the results will show up here.'))];
    }
    const out = [];
    const count = type === 'uno' ? `${d.totalRounds} round${d.totalRounds === 1 ? '' : 's'} played`
      : `${d.totalGames} game${d.totalGames === 1 ? '' : 's'}${d.totalRounds ? ` · ${d.totalRounds} hand${d.totalRounds === 1 ? '' : 's'}` : ''} played`;
    out.push(h('p', { class: 'wait-note' }, count));
    out.push(h('section', { class: 'hs-section' },
      h('h3', null, `Most ${d.winLabel.toLowerCase()}`),
      h('table', { class: 'simple hs-table' },
        h('thead', null, h('tr', null, h('th', null, ''), h('th', null, 'Player'), h('th', null, d.winLabel), h('th', null, 'Played'))),
        h('tbody', null, d.wins.map((e, i) => h('tr', null,
          h('td', { class: 'hs-rank' }, MEDALS[i] || String(i + 1)),
          h('td', null, e.name),
          h('td', null, h('b', null, String(e.wins))),
          h('td', null, String(e.played))))))));
    if (d.best && d.best.entries.length) {
      out.push(h('section', { class: 'hs-section' },
        h('h3', null, d.best.label, d.best.order === 'low' ? h('span', { class: 'tag' }, 'lower is better') : null),
        h('table', { class: 'simple hs-table' },
          h('thead', null, h('tr', null, h('th', null, ''), h('th', null, 'Player'), h('th', null, 'Score'), h('th', null, 'Date'))),
          h('tbody', null, d.best.entries.map((e, i) => h('tr', null,
            h('td', { class: 'hs-rank' }, MEDALS[i] || String(i + 1)),
            h('td', null, e.name),
            h('td', null, h('b', null, String(e.score))),
            h('td', null, fmtDate(e.at))))))));
    }
    if (d.recent.length) {
      out.push(h('section', { class: 'hs-section' },
        h('h3', null, type === 'uno' ? 'Recent rounds' : 'Recent games'),
        h('ul', { class: 'hs-recent' }, d.recent.map((r) => h('li', null,
          h('span', { class: 'wait-note' }, fmtDate(r.at)), ' — ',
          r.winners.length ? h('b', null, `${r.winners.join(' & ')} won`) : 'No winner',
          ` (${r.players.join(', ')})`)))));
    }
    return out;
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeRules(); });

  // ---------- Rummy & Gin Rummy ----------
  let rumSel = new Set();
  let rumSort = 'suit';
  let rumKey = '';
  const lenText = (g) => (g.opts.length === 'tally' ? 'Hand by hand' : `Play to ${g.opts.length}`);

  function sortCards(cards) {
    const so = { S: 0, H: 1, C: 2, D: 3 };
    const arr = [...cards];
    if (rumSort === 'rank') arr.sort((a, b) => a.r - b.r || so[a.s] - so[b.s]);
    else arr.sort((a, b) => so[a.s] - so[b.s] || a.r - b.r);
    return arr;
  }

  function piles(g, canDraw) {
    return h('div', { class: 'uno-center rum-piles' },
      h('div', { class: 'pile' },
        h(canDraw ? 'button' : 'div', { class: `card card-back ${canDraw ? 'glow-card' : ''}`, onclick: canDraw ? () => act({ type: 'draw', from: 'stock' }) : undefined, 'aria-label': 'Draw from the deck' }),
        h('span', { class: 'pile-label' }, `Deck · ${g.stockCount}`)),
      h('div', { class: 'pile' },
        g.discardTop ? cardEl(g.discardTop, { cls: canDraw ? 'glow-card' : '', onclick: canDraw ? () => act({ type: 'draw', from: 'discard' }) : undefined })
          : h('div', { class: 'card empty-pile' }),
        h('span', { class: 'pile-label' }, 'Discard')));
  }

  function rumHand(cards, { selectable, picked, groups }) {
    const mk = (c) => {
      const id = cid(c);
      const sel = rumSel.has(id);
      return cardEl(c, {
        cls: `${selectable ? 'ok' : ''} ${sel ? 'picked' : ''} ${picked === id ? 'received' : ''}`,
        onclick: selectable ? () => { if (sel) rumSel.delete(id); else rumSel.add(id); render(); } : undefined,
      });
    };
    if (groups) {
      return h('div', { class: `hand gin-hand ${selectable ? 'active' : ''}` },
        groups.map((gr) => h('div', { class: `gin-group ${gr.dead ? 'dead' : ''}` },
          h('div', { class: 'gin-group-cards' }, gr.cards.map(mk)),
          h('span', { class: 'gin-group-label' }, gr.dead ? `Deadwood ${gr.value}` : 'Meld'))));
    }
    return h('div', { class: `hand ${selectable ? 'active' : ''}` }, sortCards(cards).map(mk));
  }

  function sortToggle() {
    return h('button', { class: 'btn', title: 'Change how your hand is sorted', onclick: () => { rumSort = rumSort === 'suit' ? 'rank' : 'suit'; render(); } },
      rumSort === 'suit' ? '↕ Sort by rank' : '↕ Sort by suit');
  }

  function renderRummy() {
    const g = game;
    const playing = g.order.includes(me);
    const key = `${g.hand}:${g.phase}:${g.current}`;
    if (key !== rumKey) { rumKey = key; rumSel = new Set(); }
    if (g.myCards) rumSel = new Set([...rumSel].filter((id) => g.myCards.some((c) => cid(c) === id)));
    const myPlay = g.myTurn && g.phase === 'play';

    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, 'Hand', h('b', null, String(g.hand))),
      h('div', { class: 'info-pill' }, lenText(g)),
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } },
        h('button', { class: 'btn', onclick: () => { showScores = true; render(); } }, '📋 Scores'),
        hostBar()));

    const seats = h('div', { class: 'seats' }, g.seatsFromMe.filter((id) => id !== me).map((id) => {
      const p = player(id);
      return h('div', { class: `seat ${g.current === id ? 'turn' : ''}` },
        h('div', { class: 'seat-name' }, h('span', { class: 'dot', style: { background: p.color } }), p.name,
          g.dealer === id ? h('span', { class: 'dealer-chip', title: 'Dealer' }, 'D') : null,
          !p.connected ? h('span', { class: 'tag' }, 'away') : null),
        h('div', { class: 'seat-stats' }, `${g.handCounts[id]} card${g.handCounts[id] === 1 ? '' : 's'} · ${g.opts.length === 'tally' ? `${g.wins[id]} 🏆` : `${g.scores[id]} pts`}`),
        h('div', { class: 'mini-backs' }, Array.from({ length: Math.min(g.handCounts[id], 12) }, () => h('span', { class: 'mini-back' }))));
    }));

    const canLay = myPlay && rumSel.size > 0;
    const meldArea = h('div', { class: 'rum-melds' },
      g.melds.length ? g.melds.map((m) => h(canLay ? 'button' : 'div', {
        class: `rum-meld ${canLay ? 'target' : ''}`,
        title: canLay ? 'Lay off your selected card(s) here' : '',
        onclick: canLay ? () => act({ type: 'layoff', cards: [...rumSel], meld: m.id }) : undefined,
      }, h('div', { class: 'rum-meld-cards' }, m.cards.map((c) => cardEl(c, { small: true }))),
      h('span', { class: 'rum-meld-owner', style: { color: player(m.owner).color } }, nameOf(m.owner))))
        : h('div', { class: 'wait-note' }, 'No melds on the table yet.'));

    let msg;
    if (g.phase === 'draw') msg = g.myTurn ? 'Your turn — draw from the deck or take the discard.' : `${nameOf(g.current)} is drawing…`;
    else if (g.phase === 'play') msg = g.myTurn ? 'Select cards to meld or lay off (tap a meld on the table), then discard one card.' : `${nameOf(g.current)} is playing…`;
    const log = h('div', { class: 'uno-log' }, g.log.slice(-3).map((l, i, arr) => h('div', { class: i === arr.length - 1 ? 'latest' : '' }, l)));

    let controls = null;
    if (myPlay) {
      controls = h('div', { class: 'uno-controls rum-controls' },
        h('button', { class: 'btn primary', disabled: rumSel.size < 3, onclick: () => act({ type: 'meld', cards: [...rumSel] }) }, `Meld selected (${rumSel.size})`),
        h('button', { class: 'btn', disabled: rumSel.size !== 1, onclick: () => act({ type: 'discard', card: [...rumSel][0] }) }, 'Discard selected'),
        rumSel.size ? h('button', { class: 'btn', onclick: () => { rumSel = new Set(); render(); } }, 'Clear') : null);
    }

    let handZone;
    if (playing && g.myCards) {
      handZone = h('div', { class: 'hand-zone' },
        h('div', { class: 'my-stats' },
          g.dealer === me ? h('span', { class: 'dealer-chip', title: 'Dealer' }, 'D') : null,
          h('span', null, `You: ${g.myCards.length} cards`),
          h('span', null, g.opts.length === 'tally' ? `${g.wins[me]} 🏆` : `${g.scores[me]} pts`),
          sortToggle()),
        controls,
        rumHand(g.myCards, { selectable: myPlay, picked: g.pickedUp }));
    } else {
      handZone = h('div', { class: 'spectator-note' }, "You're watching — you'll play in the next game.");
    }

    const table = h('div', { class: 'table' }, seats, piles(g, g.myTurn && g.phase === 'draw'), meldArea,
      msg ? h('div', { class: 'table-msg', style: { fontSize: '1rem' } }, msg) : null, log, handZone);
    const wrap = h('div', { class: 'oh' }, info, table);
    if (g.phase === 'roundEnd' || (g.finished && !g.aborted)) wrap.appendChild(rummyHandModal());
    else if (g.finished && g.aborted) wrap.appendChild(abortedModal());
    else if (showScores) wrap.appendChild(rumScores());
    return wrap;
  }

  function abortedModal() {
    return h('div', { class: 'overlay' }, h('div', { class: 'modal' }, h('h2', null, 'Game ended'),
      h('p', null, 'Not enough players left to keep going.'),
      h('div', { class: 'modal-actions' }, room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : null)));
  }

  function nextOrLobby(g, label) {
    if (g.finished) {
      return room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby')
        : h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name}…`);
    }
    return [
      h('span', { class: 'wait-note', style: { marginRight: 'auto' } }, 'Anyone can deal.'),
      h('button', { class: 'btn', onclick: () => { showScores = true; render(); } }, 'Full scoreboard'),
      h('button', { class: 'btn primary', onclick: () => act({ type: 'next' }) }, label)];
  }

  function rummyHandModal() {
    const g = game;
    const r = g.result;
    let title;
    if (g.finished) title = g.winners[0] === me ? 'You win the game! 🏆' : `${nameOf(g.winners[0])} wins the game! 🏆`;
    else if (!r.winner) title = 'No winner this hand';
    else title = r.winner === me ? `You went out! +${r.pts}` : `${nameOf(r.winner)} went out! +${r.pts}`;
    return h('div', { class: 'overlay' }, h('div', { class: 'modal' },
      h('h2', null, title),
      r.why ? h('p', { class: 'wait-note' }, r.why) : null,
      h('table', { class: 'simple' },
        h('thead', null, h('tr', null, ['Player', 'Cards left', 'Points', g.opts.length === 'tally' ? 'Wins' : 'Total'].map((x) => h('th', null, x)))),
        h('tbody', null, g.order.map((id) => h('tr', null,
          h('td', null, nameOf(id)),
          h('td', null, h('div', { class: 'mini-cards' }, (r.hands[id] || []).map((c) => cardEl(c, { small: true, cls: 'tiny' })))),
          h('td', null, r.winner === id ? `+${r.pts}` : r.winner ? `${r.left[id] || 0} to ${nameOf(r.winner)}` : '—'),
          h('td', null, h('b', null, g.opts.length === 'tally' ? String(g.wins[id]) : String(g.scores[id]))))))),
      h('div', { class: 'modal-actions' }, nextOrLobby(g, 'Deal next hand ▶'))));
  }

  function rumScores() {
    const g = game;
    const rows = g.history.map((hh) => h('tr', null,
      h('td', null, String(hh.hand)),
      g.order.map((id) => h('td', { class: hh.winner === id ? 'made-cell' : '' }, hh.winner === id ? `+${hh.pts}` : '·'))));
    return h('div', { class: 'overlay', onclick: (e) => { if (e.target === e.currentTarget) { showScores = false; render(); } } },
      h('div', { class: 'modal' },
        h('h2', null, '📋 Scoreboard'),
        h('p', { class: 'wait-note' }, `${lenText(g)}.`),
        h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'simple' },
          h('thead', null, h('tr', null, h('th', null, 'Hand'), g.order.map((id) => h('th', { style: { color: player(id).color } }, nameOf(id))))),
          h('tbody', null, rows.length ? rows : h('tr', null, h('td', { colspan: g.order.length + 1 }, 'No hands finished yet.'))),
          h('tfoot', null, h('tr', null, h('td', null, g.opts.length === 'tally' ? 'Wins' : 'Total'), g.order.map((id) => h('td', null, String(g.opts.length === 'tally' ? g.wins[id] : g.scores[id]))))))),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn primary', onclick: () => { showScores = false; render(); } }, 'Close'))));
  }

  function renderGin() {
    const g = game;
    const playing = g.order.includes(me);
    const key = `${g.hand}:${g.phase}:${g.current}`;
    if (key !== rumKey) { rumKey = key; rumSel = new Set(); }
    const myDiscard = g.myTurn && g.phase === 'discard';
    // single-card selection in Gin
    if (rumSel.size > 1) rumSel = new Set([[...rumSel].pop()]);
    const opp = g.order.find((id) => id !== me) || g.order[1];

    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, 'Hand', h('b', null, String(g.hand))),
      h('div', { class: 'info-pill' }, lenText(g)),
      g.order.map((id) => h('div', { class: 'info-pill' }, nameOf(id), h('b', null, g.opts.length === 'tally' ? `${g.wins[id]} 🏆` : String(g.scores[id])))),
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } },
        h('button', { class: 'btn', onclick: () => { showScores = true; render(); } }, '📋 Scores'),
        hostBar()));

    const p = player(opp);
    const seat = h('div', { class: 'seats' }, h('div', { class: `seat ${g.current === opp ? 'turn' : ''}` },
      h('div', { class: 'seat-name' }, h('span', { class: 'dot', style: { background: p.color } }), playing ? p.name : nameOf(opp),
        g.dealer === opp ? h('span', { class: 'dealer-chip', title: 'Dealer' }, 'D') : null),
      h('div', { class: 'seat-stats' }, `${g.handCounts[opp]} cards`),
      h('div', { class: 'mini-backs' }, Array.from({ length: g.handCounts[opp] }, () => h('span', { class: 'mini-back' })))));

    let msg;
    if (g.phase === 'draw') msg = g.myTurn ? 'Your turn — draw from the deck or take the discard.' : `${nameOf(g.current)} is drawing…`;
    else if (g.phase === 'discard') msg = g.myTurn ? 'Pick a card to discard — or knock if your deadwood is low enough.' : `${nameOf(g.current)} is discarding…`;
    const log = h('div', { class: 'uno-log' }, g.log.slice(-3).map((l, i, arr) => h('div', { class: i === arr.length - 1 ? 'latest' : '' }, l)));

    let handZone;
    if (playing && g.myCards) {
      const byId = Object.fromEntries(g.myCards.map((c) => [cid(c), c]));
      const groups = g.arrangement.melds.map((ids) => ({ cards: ids.map((id) => byId[id]), dead: false }));
      if (g.arrangement.deadwood.length) {
        groups.push({ cards: sortCards(g.arrangement.deadwood.map((id) => byId[id])), dead: true, value: g.arrangement.deadwoodValue });
      }
      const sel = [...rumSel][0];
      const after = sel && g.knockOptions ? g.knockOptions[sel] : null;
      let controls = null;
      if (myDiscard) {
        controls = h('div', { class: 'uno-controls rum-controls' },
          h('button', { class: 'btn', disabled: !sel, onclick: () => act({ type: 'discard', card: sel }) }, 'Discard'),
          after !== null && after <= 10 && after > 0 ? h('button', { class: 'btn primary', onclick: () => act({ type: 'discard', card: sel, knock: true }) }, `Knock (${after} deadwood)`) : null,
          after === 0 ? h('button', { class: 'btn good', onclick: () => act({ type: 'discard', card: sel, knock: true }) }, 'GIN! 🍸') : null,
          sel && after !== null ? h('span', { class: 'wait-note' }, `After discarding: ${after} deadwood${after > 10 ? ' (need 10 or less to knock)' : ''}`) : h('span', { class: 'wait-note' }, 'Tap a card to select it.'));
      }
      handZone = h('div', { class: 'hand-zone' },
        h('div', { class: 'my-stats' },
          g.dealer === me ? h('span', { class: 'dealer-chip', title: 'Dealer' }, 'D') : null,
          h('span', null, `Your deadwood: ${g.arrangement.deadwoodValue}`),
          h('span', { class: 'tag' }, 'Your hand is arranged into melds automatically')),
        controls,
        rumHand(g.myCards, { selectable: myDiscard, picked: g.pickedUp, groups }));
    } else {
      handZone = h('div', { class: 'spectator-note' }, "You're watching — Gin Rummy is 2 players.");
    }

    const table = h('div', { class: 'table' }, seat, piles(g, g.myTurn && g.phase === 'draw'),
      msg ? h('div', { class: 'table-msg', style: { fontSize: '1rem' } }, msg) : null, log, handZone);
    const wrap = h('div', { class: 'oh' }, info, table);
    if (g.phase === 'roundEnd' || (g.finished && !g.aborted)) wrap.appendChild(ginHandModal());
    else if (g.finished && g.aborted) wrap.appendChild(abortedModal());
    else if (showScores) wrap.appendChild(rumScores());
    return wrap;
  }

  function ginHandModal() {
    const g = game;
    const r = g.result;
    let title;
    if (g.finished) title = g.winners[0] === me ? 'You win the game! 🏆' : `${nameOf(g.winners[0])} wins the game! 🏆`;
    else if (r.kind === 'draw') title = 'Draw — the deck ran down to 2 cards';
    else if (r.kind === 'gin') title = `${nameOf(r.knocker)} went GIN! +${r.pts}`;
    else if (r.kind === 'knock') title = `${nameOf(r.knocker)} knocked: +${r.pts}`;
    else title = `${nameOf(r.defender)} undercut ${nameOf(r.knocker)}! +${r.pts}`;
    const laid = new Set((r.laidOff || []).map(cid));
    const showHand = (melds, dead, value, label) => h('div', { class: 'gin-reveal' },
      h('div', { class: 'gin-reveal-label' }, label, h('span', { class: 'tag' }, `deadwood ${value}`)),
      h('div', { class: 'gin-reveal-row' },
        melds.map((m) => h('div', { class: 'gin-reveal-group' }, m.map((c) => cardEl(c, { small: true, cls: laid.has(cid(c)) ? 'laid' : '' })))),
        dead.length ? h('div', { class: 'gin-reveal-group dead' }, dead.map((c) => cardEl(c, { small: true }))) : null));
    let body = null;
    if (r.kind !== 'draw') {
      body = h('div', null,
        showHand(r.knockerMelds, r.knockerDeadwood, r.knockerValue, `${nameOf(r.knocker)} (knocked)`),
        showHand(r.defenderMelds, r.defenderDeadwood, r.defenderValue, nameOf(r.defender)),
        laid.size ? h('p', { class: 'wait-note' }, `Cards outlined in green were laid off by ${nameOf(r.defender)} onto ${r.knocker === me ? 'your' : `${nameOf(r.knocker)}'s`} melds.`) : null);
    }
    return h('div', { class: 'overlay' }, h('div', { class: 'modal' },
      h('h2', null, title),
      g.finished && r.kind !== 'draw' ? h('p', { class: 'wait-note' }, `Last hand: ${r.kind === 'undercut' ? 'undercut' : r.kind} for ${r.pts}.`) : null,
      body,
      h('p', null, g.order.map((id) => `${nameOf(id)}: ${g.opts.length === 'tally' ? `${g.wins[id]} wins` : `${g.scores[id]} pts`}`).join(' · ')),
      h('div', { class: 'modal-actions' }, nextOrLobby(g, 'Deal next hand ▶'))));
  }

  // ---------- Hearts ----------
  let heartsSel = new Set();
  let heartsSelHand = 0;
  const PASS_WORD = { left: 'left', right: 'right', across: 'across' };

  function renderHearts() {
    const g = game;
    const playing = g.order.includes(me);
    if (heartsSelHand !== g.hand || g.phase !== 'passing' || g.myPass) { heartsSel = new Set(); heartsSelHand = g.hand; }

    const passText = g.passDir === 'hold' ? 'No pass this hand' : `Pass ${PASS_WORD[g.passDir]}`;
    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, 'Hand', h('b', null, String(g.hand))),
      h('div', { class: 'info-pill' }, passText),
      h('div', { class: 'info-pill' }, g.heartsBroken ? '♥ broken' : '♥ not broken'),
      h('div', { class: 'info-pill' }, 'Game ends at', h('b', null, String(g.endAt))),
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } },
        h('button', { class: 'btn', onclick: () => { showScores = true; render(); } }, '📋 Scores'),
        hostBar()));

    const seats = h('div', { class: 'seats' }, g.seatsFromMe.filter((id) => id !== me).map((id) => {
      const p = player(id);
      let status = `Hand: ${g.handPoints[id]} pts · Total ${g.scores[id]}`;
      if (g.phase === 'passing') status = g.passed[id] ? '✓ Passed' : 'Choosing cards…';
      return h('div', { class: `seat ${g.current === id ? 'turn' : ''}` },
        h('div', { class: 'seat-name' }, h('span', { class: 'dot', style: { background: p.color } }), p.name,
          g.passedTo === id ? h('span', { class: 'tag' }, 'you pass to') : null,
          !p.connected ? h('span', { class: 'tag' }, 'away') : null),
        h('div', { class: 'seat-stats' }, status),
        h('div', { class: 'mini-backs' }, Array.from({ length: Math.min(g.handCounts[id], 13) }, () => h('span', { class: 'mini-back' }))));
    }));

    let msg = null;
    if (g.phase === 'passing') msg = g.myPass ? 'Waiting for everyone to pass…' : `Choose 3 cards to pass to ${nameOf(g.passedTo)}.`;
    else if (g.phase === 'trickEnd') {
      const pts = g.trick.reduce((a, t) => a + (t.card.s === 'H' ? 1 : t.card.s === 'S' && t.card.r === 12 ? 13 : 0), 0);
      msg = `${nameOf(g.trickWinner)} ${g.trickWinner === me ? 'take' : 'takes'} the trick${pts ? ` (+${pts})` : ''}!`;
    } else if (g.phase === 'playing' && g.trick.length === 0) {
      if (g.myTurn) msg = g.firstTrick ? 'Lead the 2♣.' : g.heartsBroken ? 'Your lead.' : "Your lead — hearts aren't broken yet.";
      else msg = `${nameOf(g.current)} to lead…`;
    } else if (g.phase === 'playing') msg = g.myTurn ? (g.firstTrick ? 'Your turn — no points on the first trick.' : 'Your turn — follow suit if you can.') : `${nameOf(g.current)}'s turn`;

    const trick = h('div', { class: 'trick-area' },
      g.trick.map((t) => h('div', { class: `played ${t.pid === g.trickWinner ? 'winner' : ''}` },
        cardEl(t.card), h('span', { class: 'by', style: { color: player(t.pid).color } }, nameOf(t.pid)))),
      g.trick.length === 0 && msg ? h('div', { class: 'table-msg' }, msg) : null);
    const trickMsg = g.trick.length && msg ? h('div', { class: 'table-msg', style: { fontSize: g.phase === 'trickEnd' ? '1.3rem' : '1rem' } }, msg) : null;

    let passPanel = null;
    if (g.phase === 'passing' && playing && !g.myPass) {
      passPanel = h('div', { class: 'bid-panel' },
        h('h3', null, `Pick 3 cards to pass ${PASS_WORD[g.passDir]} to ${nameOf(g.passedTo)} (${heartsSel.size}/3)`),
        h('div', { class: 'bid-buttons' },
          h('button', { class: 'btn primary', disabled: heartsSel.size !== 3, onclick: () => act({ type: 'pass', cards: [...heartsSel] }) }, 'Pass these 3 ▶')),
        h('div', { class: 'bid-note' }, 'Tap cards in your hand to pick them. Tip: the Q♠ and high hearts are dangerous to keep.'));
    }

    let handZone;
    if (playing && g.myCards) {
      const passing = g.phase === 'passing' && !g.myPass;
      const active = g.phase === 'playing' && g.myTurn;
      const ok = new Set(g.playable);
      const got = new Set(g.received || []);
      handZone = h('div', { class: 'hand-zone' },
        h('div', { class: 'my-stats' },
          h('span', null, `This hand: ${g.handPoints[me]} pts`),
          h('span', null, `Total: ${g.scores[me]}`),
          got.size ? h('span', { class: 'tag' }, `received from ${nameOf(g.order[(g.order.indexOf(me) + ({ left: 3, right: 1, across: 2 }[g.passDir] || 0)) % 4])}`) : null),
        h('div', { class: `hand ${active || passing ? 'active' : ''}` }, g.myCards.map((c) => {
          const id = cid(c);
          let cls = '';
          let onclick;
          if (passing) {
            cls = heartsSel.has(id) ? 'ok picked' : 'ok';
            onclick = () => {
              if (heartsSel.has(id)) heartsSel.delete(id);
              else if (heartsSel.size < 3) heartsSel.add(id);
              render();
            };
          } else if (active) {
            cls = ok.has(id) ? 'ok' : 'no';
            if (ok.has(id)) onclick = () => act({ type: 'play', card: id });
          }
          if (got.has(id)) cls += ' received';
          return cardEl(c, { cls, onclick });
        })));
    } else {
      handZone = h('div', { class: 'spectator-note' }, "You're watching this game — Hearts is exactly 4 players.");
    }

    const table = h('div', { class: 'table' }, seats, trick, trickMsg, passPanel, handZone);
    const wrap = h('div', { class: 'oh' }, info, table);
    if (g.phase === 'roundEnd') wrap.appendChild(heartsHandModal(false));
    if (g.finished) {
      if (g.aborted) wrap.appendChild(h('div', { class: 'overlay' }, h('div', { class: 'modal' }, h('h2', null, 'Game ended'),
        h('p', null, 'A player left, so the game had to stop.'),
        h('div', { class: 'modal-actions' }, room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : null))));
      else wrap.appendChild(heartsHandModal(true));
    } else if (showScores) wrap.appendChild(heartsScores());
    return wrap;
  }

  function heartsHandModal(final) {
    const g = game;
    const last = g.history[g.history.length - 1];
    let title;
    if (final) {
      const names = g.winners.map(nameOf);
      title = g.winners.length > 1 ? `Tie! ${names.join(' & ')} win` : g.winners[0] === me ? 'You win! 🎉' : `${names[0]} wins!`;
    } else title = `Hand ${last.hand} results`;
    const sorted = [...g.order].sort((a, b) => g.scores[a] - g.scores[b]);
    return h('div', { class: 'overlay' }, h('div', { class: 'modal' },
      final ? h('div', { class: 'winner-box' }, h('div', { class: 'trophy' }, '🏆'), h('h2', null, title), h('p', { class: 'wait-note' }, 'Lowest score wins.')) : h('h2', null, title),
      last.shooter ? h('p', { style: { fontSize: '1.15rem', fontWeight: 800, color: 'var(--accent)' } }, `🌙 ${nameOf(last.shooter)} shot the moon! Everyone else takes 26.`) : null,
      h('table', { class: 'simple' },
        h('thead', null, h('tr', null, ['Player', 'Hearts', 'Q♠', 'This hand', 'Total'].map((x) => h('th', null, x)))),
        h('tbody', null, sorted.map((id) => h('tr', null,
          h('td', null, nameOf(id)),
          h('td', null, String(last.hearts[id])),
          h('td', null, last.queen === id ? '♠ 13' : ''),
          h('td', { class: last.pts[id] === 0 ? 'made-cell' : 'miss-cell' }, `+${last.pts[id]}`),
          h('td', null, h('b', null, String(g.scores[id]))))))),
      h('div', { class: 'modal-actions' },
        final
          ? (room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name}…`))
          : [
            h('span', { class: 'wait-note', style: { marginRight: 'auto' } }, `Next hand: ${(() => { const nd = ['left', 'right', 'across', 'hold'][g.hand % 4]; return nd === 'hold' ? 'no passing' : `pass ${nd}`; })()}. Anyone can deal.`),
            h('button', { class: 'btn', onclick: () => { showScores = true; render(); } }, 'Full scoreboard'),
            h('button', { class: 'btn primary', onclick: () => act({ type: 'next' }) }, 'Deal next hand ▶')])));
  }

  function heartsScores() {
    const g = game;
    const rows = g.history.map((hh) => h('tr', null,
      h('td', null, `${hh.hand} (${hh.passDir === 'hold' ? 'hold' : hh.passDir})`),
      g.order.map((id) => h('td', { class: hh.pts[id] === 0 ? 'made-cell' : '' }, `+${hh.pts[id]} = ${hh.totals[id]}${hh.shooter === id ? ' 🌙' : ''}`))));
    return h('div', { class: 'overlay', onclick: (e) => { if (e.target === e.currentTarget) { showScores = false; render(); } } },
      h('div', { class: 'modal' },
        h('h2', null, '📋 Scoreboard'),
        h('p', { class: 'wait-note' }, `Lowest score wins. The game ends when someone reaches ${g.endAt}. 🌙 = shot the moon.`),
        h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'simple' },
          h('thead', null, h('tr', null, h('th', null, 'Hand'), g.order.map((id) => h('th', { style: { color: player(id).color } }, nameOf(id))))),
          h('tbody', null, rows.length ? rows : h('tr', null, h('td', { colspan: 5 }, 'No hands finished yet.'))),
          h('tfoot', null, h('tr', null, h('td', null, 'Total'), g.order.map((id) => h('td', null, String(g.scores[id]))))))),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn primary', onclick: () => { showScores = false; render(); } }, 'Close'))));
  }

  // ---------- Spades ----------
  const TEAM_COLORS = ['#4fc3f7', '#ffb74d'];
  function teamName(g, t) {
    const names = g.teams[t].map(nameOf).join(' & ');
    if (g.myTeam === null) return names;
    return t === g.myTeam ? `Us (${names})` : `Them (${names})`;
  }

  function renderSpades() {
    const g = game;
    const playing = g.order.includes(me);
    const teamIdx = (id) => (g.teams[0].includes(id) ? 0 : 1);

    const scorePill = (t) => h('div', { class: 'info-pill', style: { boxShadow: `inset 0 0 0 2px ${TEAM_COLORS[t]}` } },
      h('span', null, teamName(g, t)), h('b', null, String(g.score[t])), h('span', { class: 'tag', title: 'Bags (overtricks). 10 bags = −100' }, `${g.bags[t]} bags`));
    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, 'Hand', h('b', null, String(g.hand))),
      scorePill(0), scorePill(1),
      h('div', { class: 'info-pill' }, 'To', h('b', null, String(g.opts.target))),
      h('div', { class: 'info-pill' }, g.spadesBroken ? '♠ broken' : '♠ not broken'),
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } },
        h('button', { class: 'btn', onclick: () => { showScores = true; render(); } }, '📋 Scores'),
        hostBar()));

    const teamTricks = (t) => g.teams[t].reduce((a, id) => a + g.tricks[id], 0);
    const teamBid = (t) => g.teams[t].reduce((a, id) => a + (g.bids[id] || 0), 0);
    const seatEl2 = (id) => {
      const p = player(id);
      const bid = g.bids[id];
      const t = teamIdx(id);
      const bidText = bid === null ? (g.current === id && g.phase === 'bidding' ? 'Bidding…' : 'No bid yet') : bid === 0 ? (g.blind[id] ? 'Blind nil' : 'Nil') : `Bid ${bid}`;
      return h('div', { class: `seat ${g.current === id ? 'turn' : ''}`, style: { borderBottom: `4px solid ${TEAM_COLORS[t]}` } },
        h('div', { class: 'seat-name' }, h('span', { class: 'dot', style: { background: TEAM_COLORS[t] } }), p.name,
          g.dealer === id ? h('span', { class: 'dealer-chip', title: 'Dealer' }, 'D') : null,
          id === g.partner ? h('span', { class: 'tag' }, 'partner') : null,
          !p.connected ? h('span', { class: 'tag' }, 'away') : null),
        h('div', { class: 'seat-stats' }, `${bidText} · Won ${g.tricks[id]}`),
        h('div', { class: 'mini-backs' }, Array.from({ length: Math.min(g.handCounts[id], 13) }, () => h('span', { class: 'mini-back' }))));
    };
    const others = g.seatsFromMe.filter((id) => id !== me);
    const seats = h('div', { class: 'seats' }, others.map(seatEl2));

    let msg = null;
    if (g.phase === 'trickEnd') msg = `${nameOf(g.trickWinner)} ${g.trickWinner === me ? 'take' : 'takes'} the trick!`;
    else if (g.phase === 'bidding') msg = g.myTurn ? 'Your bid!' : `${nameOf(g.current)} ${g.current === me ? 'are' : 'is'} bidding…`;
    else if (g.phase === 'playing' && g.trick.length === 0) msg = g.myTurn ? (g.spadesBroken ? 'Your lead.' : 'Your lead — spades aren\'t broken yet.') : `${nameOf(g.current)} to lead…`;
    else if (g.phase === 'playing') msg = g.myTurn ? 'Your turn — follow suit if you can.' : `${nameOf(g.current)}'s turn`;
    const trick = h('div', { class: 'trick-area' },
      g.trick.map((t) => h('div', { class: `played ${t.pid === g.trickWinner ? 'winner' : ''}` },
        cardEl(t.card), h('span', { class: 'by', style: { color: TEAM_COLORS[teamIdx(t.pid)] } }, nameOf(t.pid)))),
      g.trick.length === 0 && msg ? h('div', { class: 'table-msg' }, msg) : null);
    const trickMsg = g.trick.length && msg ? h('div', { class: 'table-msg', style: { fontSize: g.phase === 'trickEnd' ? '1.3rem' : '1rem' } }, msg) : null;

    // Bidding
    let bidPanel = null;
    if (g.phase === 'bidding' && playing && !g.revealed) {
      bidPanel = h('div', { class: 'bid-panel' },
        h('h3', null, 'Your cards are face down'),
        h('div', { class: 'bid-buttons' },
          h('button', { class: 'btn primary', onclick: () => act({ type: 'reveal' }) }, '👀 Look at my cards'),
          g.myTurn ? h('button', { class: 'btn danger', onclick: () => { if (confirm('Bid BLIND NIL without looking? +200 if you take no tricks, −200 if you take any.')) act({ type: 'bid', bid: 0, blind: true }); } }, '🙈 Bid blind nil') : null),
        h('div', { class: 'bid-note' }, g.myTurn ? 'Blind nil (±200) is only possible before you look.' : 'You can look now, or wait — blind nil (±200) is only possible before you look.'));
    } else if (g.phase === 'bidding' && g.myTurn) {
      const partnerBid = g.bids[g.partner];
      bidPanel = h('div', { class: 'bid-panel' },
        h('h3', null, 'How many tricks will you take?'),
        h('div', { class: 'bid-buttons' },
          g.opts.nil !== 'none' ? h('button', { class: 'btn danger', title: '+100 if you take no tricks, −100 if you take any', onclick: () => act({ type: 'bid', bid: 0 }) }, 'Nil') : null,
          Array.from({ length: 13 }, (_, i) => i + 1).map((b) => h('button', { class: 'btn primary', onclick: () => act({ type: 'bid', bid: b }) }, String(b)))),
        h('div', { class: 'bid-note' }, partnerBid === null ? "Your partner hasn't bid yet." : `Your partner bid ${partnerBid === 0 ? (g.blind[g.partner] ? 'blind nil' : 'nil') : partnerBid}.`));
    }

    // My hand
    let handZone;
    if (playing) {
      const active = g.phase === 'playing' && g.myTurn;
      const ok = new Set(g.playable);
      const myBid = g.bids[me];
      const t = g.myTeam;
      handZone = h('div', { class: 'hand-zone' },
        h('div', { class: 'my-stats' },
          g.dealer === me ? h('span', { class: 'dealer-chip', title: 'Dealer' }, 'D') : null,
          h('span', null, `Your bid: ${myBid === null ? '—' : myBid === 0 ? (g.blind[me] ? 'blind nil' : 'nil') : myBid}`),
          h('span', null, `Won: ${g.tricks[me]}`),
          g.phase !== 'bidding' ? h('span', { class: 'tag', style: { background: 'rgba(79,195,247,.2)', color: '#cdefff' } }, `Team: ${teamTricks(t)} of ${teamBid(t)}`) : null),
        g.myCards
          ? h('div', { class: `hand ${active ? 'active' : ''}` }, g.myCards.map((c) => {
            const id = cid(c);
            const can = ok.has(id);
            return cardEl(c, { cls: active ? (can ? 'ok' : 'no') : '', onclick: active && can ? () => act({ type: 'play', card: id }) : undefined });
          }))
          : h('div', { class: 'hand' }, Array.from({ length: 13 }, () => h('div', { class: 'card card-back' }))));
    } else {
      handZone = h('div', { class: 'spectator-note' }, "You're watching this game — Spades is exactly 4 players.");
    }

    const table = h('div', { class: 'table' }, seats, trick, trickMsg, bidPanel, handZone);
    const wrap = h('div', { class: 'oh' }, info, table);
    if (g.phase === 'roundEnd') wrap.appendChild(spadesHandModal(false));
    if (g.finished) {
      if (g.aborted) wrap.appendChild(h('div', { class: 'overlay' }, h('div', { class: 'modal' }, h('h2', null, 'Game ended'),
        h('p', null, 'A player left, so the game had to stop.'),
        h('div', { class: 'modal-actions' }, room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : null))));
      else wrap.appendChild(spadesHandModal(true));
    } else if (showScores) wrap.appendChild(spadesScores());
    return wrap;
  }

  function spadesTeamRows(g, last) {
    return [0, 1].map((t) => {
      const r = last.teams[t];
      const nilText = r.nils.map((n) => `${nameOf(n.id)} ${n.blind ? 'blind nil' : 'nil'} ${n.ok ? '✓' : '✗'} (${n.pts > 0 ? '+' : ''}${n.pts})`).join(', ');
      return h('tr', null,
        h('td', { style: { color: TEAM_COLORS[t], fontWeight: 800 } }, teamName(g, t)),
        h('td', null, r.contract ? `${r.made} of ${r.contract}` : '—'),
        h('td', { class: r.contract && r.made < r.contract ? 'miss-cell' : 'made-cell' }, r.contract ? `${r.contractPts > 0 ? '+' : ''}${r.contractPts}` : '—'),
        h('td', null, nilText || '—'),
        h('td', null, `+${r.bagsAdded}${r.bagPenalty ? ' (−100 for 10 bags!)' : ''}`),
        h('td', null, h('b', null, `${r.points > 0 ? '+' : ''}${r.points}`)),
        h('td', null, h('b', null, String(r.total))));
    });
  }

  function spadesHandModal(final) {
    const g = game;
    const last = g.history[g.history.length - 1];
    const head = h('thead', null, h('tr', null, ['Team', 'Tricks', 'Contract', 'Nil', 'Bags', 'Hand', 'Total'].map((x) => h('th', null, x))));
    let title;
    if (final) {
      const w = g.winningTeam;
      title = g.myTeam === null ? `${teamName(g, w)} win!` : w === g.myTeam ? 'Your team wins! 🎉' : `${teamName(g, w)} win`;
    } else title = `Hand ${last.hand} results`;
    return h('div', { class: 'overlay' }, h('div', { class: 'modal' },
      final ? h('div', { class: 'winner-box' }, h('div', { class: 'trophy' }, '🏆'), h('h2', null, title)) : h('h2', null, title),
      h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'simple' }, head, h('tbody', null, spadesTeamRows(g, last)))),
      h('div', { class: 'modal-actions' },
        final
          ? (room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name}…`))
          : [
            h('span', { class: 'wait-note', style: { marginRight: 'auto' } }, `Playing to ${g.opts.target}. Anyone can deal.`),
            h('button', { class: 'btn', onclick: () => { showScores = true; render(); } }, 'Full scoreboard'),
            h('button', { class: 'btn primary', onclick: () => act({ type: 'next' }) }, 'Deal next hand ▶')])));
  }

  function spadesScores() {
    const g = game;
    const rows = g.history.map((hh) => h('tr', null,
      h('td', null, String(hh.hand)),
      [0, 1].map((t) => {
        const r = hh.teams[t];
        const bids = g.teams[t].map((id) => (hh.bids[id] === 0 ? (hh.blind[id] ? 'BN' : 'N') : hh.bids[id])).join('+');
        return h('td', null, `${bids} → ${g.teams[t].reduce((a, id) => a + hh.tricks[id], 0)} · `, h('b', null, `${r.points > 0 ? '+' : ''}${r.points}`), ` = ${r.total}`);
      })));
    return h('div', { class: 'overlay', onclick: (e) => { if (e.target === e.currentTarget) { showScores = false; render(); } } },
      h('div', { class: 'modal' },
        h('h2', null, '📋 Scoreboard'),
        h('p', { class: 'wait-note' }, 'Each cell: bids → tricks taken · points this hand = total. N = nil, BN = blind nil.'),
        h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'simple' },
          h('thead', null, h('tr', null, h('th', null, 'Hand'), [0, 1].map((t) => h('th', { style: { color: TEAM_COLORS[t] } }, teamName(g, t))))),
          h('tbody', null, rows.length ? rows : h('tr', null, h('td', { colspan: 3 }, 'No hands finished yet.'))),
          h('tfoot', null, h('tr', null, h('td', null, 'Total'), [0, 1].map((t) => h('td', null, `${g.score[t]} (${g.bags[t]} bags)`)))))),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn primary', onclick: () => { showScores = false; render(); } }, 'Close'))));
  }

  // ---------- Wahoo ----------
  const SVGNS = 'http://www.w3.org/2000/svg';
  function sv(tag, attrs, ...kids) {
    const el = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid === null || kid === undefined || kid === false) continue;
      el.appendChild(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const SEAT_COLORS = ['#e53935', '#1e88e5', '#43a047', '#fdd835', '#8e24aa', '#fb8c00'];
  const SEAT_NAMES = ['Red', 'Blue', 'Green', 'Yellow', 'Purple', 'Orange'];
  const W_R = 228;
  const W_BASE = 268;
  let wahooSel = null;
  let lastWahooRoll = -1;

  function wAngle(g, idx) { return ((-90 + ((idx + 0.5) * 360) / g.T) * Math.PI) / 180; }
  function polar(r, a) { return [r * Math.cos(a), r * Math.sin(a)]; }
  function wTrack(g, i) { return polar(W_R, wAngle(g, i)); }
  function wHome(g, seat, j) { return polar(W_R - 30 * (j + 1), wAngle(g, seat * g.seg - 0.5)); }
  function wBase(g, seat, slot) { return polar(W_BASE, wAngle(g, seat * g.seg + 2.2 + (slot - (g.M - 1) / 2) * (g.size === 6 ? 1.15 : 1))); }
  function wKeyPos(g, keyStr) {
    if (keyStr[0] === 't') return wTrack(g, parseInt(keyStr.slice(1), 10));
    if (keyStr[0] === 'h') {
      const [seat, j] = keyStr.slice(1).split('_').map(Number);
      return wHome(g, seat, j);
    }
    return null;
  }

  function renderWahoo() {
    const g = game;
    const playing = g.order.includes(me);
    const newRoll = g.rollId !== lastWahooRoll;
    lastWahooRoll = g.rollId;
    const myMoves = g.myTurn && g.phase === 'move' ? g.moves : [];
    const movable = new Set(myMoves.map((m) => m.k));
    // auto-select when only one marble can move
    if (!myMoves.length) wahooSel = null;
    else if (wahooSel !== null && !movable.has(wahooSel)) wahooSel = null;
    if (wahooSel === null && movable.size === 1 && myMoves.length > 1) wahooSel = myMoves[0].k;
    const selMoves = myMoves.filter((m) => m.k === wahooSel);

    const doMove = (m) => { wahooSel = null; act({ type: 'move', k: m.k, to: m.to }); };
    const clickMarble = (pid, k, keyStr) => {
      if (pid !== me || !myMoves.length) return;
      let kk = k;
      if (keyStr === 'b') {
        const bm = myMoves.find((m) => m.from === 'b');
        if (!bm) return;
        kk = bm.k;
      }
      const ms = myMoves.filter((m) => m.k === kk);
      if (!ms.length) return;
      if (ms.length === 1) { doMove(ms[0]); return; }
      wahooSel = wahooSel === kk ? null : kk;
      render();
    };

    const usedSeats = new Set(g.order.map((id) => g.seatOf[id]));
    const svg = sv('svg', { viewBox: '-322 -322 644 644', class: 'wahoo-board', role: 'img', 'aria-label': 'Wahoo board' });
    const defs = sv('defs');
    SEAT_COLORS.forEach((c, i) => {
      defs.appendChild(sv('radialGradient', { id: `mg${i}`, cx: '35%', cy: '30%', r: '70%' },
        sv('stop', { offset: '0%', 'stop-color': '#fff', 'stop-opacity': '0.85' }),
        sv('stop', { offset: '35%', 'stop-color': c }),
        sv('stop', { offset: '100%', 'stop-color': c, 'stop-opacity': '1' })));
    });
    svg.appendChild(defs);
    svg.appendChild(sv('circle', { cx: 0, cy: 0, r: 316, class: 'wb-wood' }));
    svg.appendChild(sv('circle', { cx: 0, cy: 0, r: 296, class: 'wb-face' }));

    // seat areas: base pads, home stretch lanes, names
    for (const id of g.order) {
      const seat = g.seatOf[id];
      const col = SEAT_COLORS[seat];
      const [hx1, hy1] = wHome(g, seat, 0);
      const [hx2, hy2] = wHome(g, seat, g.M - 1);
      svg.appendChild(sv('line', { x1: hx1, y1: hy1, x2: hx2, y2: hy2, stroke: col, 'stroke-width': 26, 'stroke-linecap': 'round', opacity: 0.28 }));
      const [b1x, b1y] = wBase(g, seat, 0);
      const [b2x, b2y] = wBase(g, seat, g.M - 1);
      svg.appendChild(sv('line', { x1: b1x, y1: b1y, x2: b2x, y2: b2y, stroke: col, 'stroke-width': 30, 'stroke-linecap': 'round', opacity: 0.3 }));
      for (let j = 0; j < g.M; j++) {
        const [x, y] = wHome(g, seat, j);
        svg.appendChild(sv('circle', { cx: x, cy: y, r: 8, class: 'wb-hole', stroke: col, 'stroke-width': 2 }));
        const [bx, by] = wBase(g, seat, j);
        svg.appendChild(sv('circle', { cx: bx, cy: by, r: 8, class: 'wb-hole', stroke: col, 'stroke-width': 2 }));
      }
    }
    // track
    for (let i = 0; i < g.T; i++) {
      const [x, y] = wTrack(g, i);
      const entrySeat = i % g.seg === 0 ? i / g.seg : -1;
      const attrs = { cx: x, cy: y, r: 8, class: 'wb-hole' };
      if (entrySeat >= 0 && usedSeats.has(entrySeat)) { attrs.stroke = SEAT_COLORS[entrySeat]; attrs['stroke-width'] = 4; }
      svg.appendChild(sv('circle', attrs));
    }
    // names around the edge
    for (const id of g.order) {
      const seat = g.seatOf[id];
      const [x, y] = polar(W_BASE + 34, wAngle(g, seat * g.seg + 2.2));
      svg.appendChild(sv('text', { x, y, class: `wb-name ${g.current === id ? 'turn' : ''}`, 'text-anchor': 'middle', 'dominant-baseline': 'middle', fill: SEAT_COLORS[seat] },
        (id === me ? 'You' : player(id).name).slice(0, 12)));
    }
    // last move trail
    if (g.lastMove && g.lastMove.path && g.lastMove.from !== 'b') {
      const pts = [g.lastMove.from, ...g.lastMove.path].map((k) => wKeyPos(g, k.startsWith('h') ? k : k)).filter(Boolean);
      if (pts.length > 1) svg.appendChild(sv('polyline', { points: pts.map((p) => p.join(',')).join(' '), class: 'wb-trail' }));
    }
    // destination markers for the selected marble
    for (const m of selMoves) {
      const p = wKeyPos(g, m.to);
      if (!p) continue;
      svg.appendChild(sv('circle', { cx: p[0], cy: p[1], r: 14, class: `wb-dest ${m.capture ? 'capture' : ''}`, onclick: () => doMove(m) },
        sv('title', null, m.capture ? `Move here and send ${nameOf(m.capture)} home` : 'Move here')));
    }
    // marbles
    for (const id of g.order) {
      const seat = g.seatOf[id];
      let slot = 0;
      g.marbles[id].forEach((keyStr, k) => {
        let p;
        if (keyStr === 'b') p = wBase(g, seat, slot++);
        else p = wKeyPos(g, keyStr);
        if (!p) return;
        const can = id === me && (keyStr === 'b' ? myMoves.some((m) => m.from === 'b') : movable.has(k));
        const sel = id === me && wahooSel !== null && (keyStr === 'b' ? myMoves.find((m) => m.k === wahooSel)?.from === 'b' : wahooSel === k);
        svg.appendChild(sv('circle', {
          cx: p[0], cy: p[1], r: 10.5, fill: `url(#mg${seat})`,
          class: `wb-marble ${can ? 'can' : ''} ${sel ? 'sel' : ''}`,
          onclick: () => clickMarble(id, k, keyStr),
        }));
      });
    }

    // side panel
    const cur = g.current;
    let banner;
    if (g.finished) banner = h('div', { class: 'turn-banner' }, 'Game over!');
    else if (g.myTurn) banner = h('div', { class: 'turn-banner' }, 'Your turn!', h('span', { class: 'sub' }, g.phase === 'roll' ? 'Roll the die' : 'Move a marble'));
    else banner = h('div', { class: 'turn-banner' }, `${nameOf(cur)}'s turn`, h('span', { class: 'sub' }, g.phase === 'roll' ? 'Rolling…' : 'Moving…'));
    let hint = '';
    if (g.myTurn && g.phase === 'move') hint = wahooSel !== null ? 'Tap a glowing hole to move there (or another marble).' : 'Tap a glowing marble to move it.';
    else if (g.myTurn) hint = g.die === 6 && g.log.length && g.log[g.log.length - 1].includes('again') ? 'You rolled a 6 — roll again!' : 'A 1 or a 6 brings a marble out.';
    const myColor = playing ? SEAT_COLORS[g.seatOf[me]] : null;
    const panel = h('div', { class: 'wahoo-panel' },
      h('div', { class: 'tray wahoo-tray' },
        banner,
        h('div', { class: 'dice-row' }, die(g.die || 0, 0, { held: false, clickable: false, rolling: newRoll && g.die })),
        g.myTurn && g.phase === 'roll' ? h('button', { class: 'btn primary big', onclick: () => act({ type: 'roll' }) }, '🎲 Roll') : null,
        h('div', { class: 'hint' }, hint),
        myColor ? h('div', { class: 'hint' }, 'Your marbles: ', h('b', { style: { color: myColor } }, SEAT_NAMES[g.seatOf[me]])) : null),
      h('div', { class: 'wahoo-players' }, g.order.map((id) => h('div', { class: `wp ${cur === id ? 'turn' : ''}` },
        h('span', { class: 'dot', style: { background: SEAT_COLORS[g.seatOf[id]] } }),
        h('span', { class: 'name' }, nameOf(id)),
        h('span', { class: 'tag' }, `🏠 ${g.home[id]}/${g.M}`)))),
      h('div', { class: 'uno-log wahoo-log' }, g.log.slice(-4).map((l, i, arr) => h('div', { class: i === arr.length - 1 ? 'latest' : '' }, l))),
      h('div', { class: 'wait-note', style: { fontSize: '0.85rem' } },
        `Rules: ${{ noPassOwn: "can't pass your own marbles", noPassOthers: "can pass your own marbles but not others'", passAny: 'can pass any marble' }[g.opts.passing]} · ${g.M} marbles each`),
      hostBar());

    const wrap = h('div', null);
    if (!playing) wrap.appendChild(h('div', { class: 'spectator-note', style: { maxWidth: '1150px', margin: '0 auto 14px' } }, "You joined mid-game — you're watching and can play next game."));
    wrap.appendChild(h('div', { class: 'wahoo' }, h('div', { class: 'wahoo-board-wrap' }, svg), panel));
    if (g.finished) wrap.appendChild(winnerModal(g.winners, (id) => g.home[id], g.order));
    return wrap;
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
    setBtn(joinBtn, '🎙️', others ? `Join voice (${others} talking)` : 'Join voice');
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
  function leaveRoom() {
    if (!room) return;
    const msg = game && game.order && game.order.includes(me)
      ? 'Leave this room? You are in the middle of a game — leaving may end it for everyone.'
      : 'Leave this room?';
    if (!confirm(msg)) return;
    voiceLeave();
    socket.emit('leave');
    setRoomCode(null); room = null; game = null; chat = [];
    closeRules();
    render();
  }
  $('leaveBtn').addEventListener('click', leaveRoom);
  setBtn($('rulesBtn'), '📖', 'Rules');
  setBtn($('hiscoreBtn'), '🏆', 'High scores');
  $('hiscoreBtn').addEventListener('click', () => openHighScores(game ? game.type : room ? room.gameType : 'yahtzee'));
  setBtn($('leaveBtn'), '🚪', 'Leave');

  // ---------- Larger text ----------
  let bigText = store.get('fgn_big', '0') === '1';
  function applyBigText() {
    document.body.classList.toggle('big-text', bigText);
    setBtn($('textBtn'), bigText ? 'A−' : 'A+', bigText ? 'Normal text' : 'Larger text');
    $('textBtn').setAttribute('aria-pressed', bigText ? 'true' : 'false');
  }
  $('textBtn').addEventListener('click', () => { bigText = !bigText; store.set('fgn_big', bigText ? '1' : '0'); applyBigText(); window.dispatchEvent(new Event('resize')); });
  applyBigText();

  // ---------- Sound ----------
  $('soundBtn').addEventListener('click', () => {
    soundOn = !soundOn;
    store.set('fgn_sound', soundOn ? '1' : '0');
    updateSoundBtn();
    if (soundOn) chime();
  });
  updateSoundBtn();

  // ---------- Rules ----------
  $('rulesBtn').addEventListener('click', () => {
    if (game) openRules(game.type, game.opts || game.options || room.options);
    else if (room) openRules(room.gameType, room.options);
  });

  // Keep the page content just below the pinned top bar, whatever its height (it wraps on phones).
  const topbar = document.querySelector('.topbar');
  const setTopbarH = () => document.documentElement.style.setProperty('--topbar-h', `${Math.ceil(topbar.getBoundingClientRect().height)}px`);
  if (window.ResizeObserver) new ResizeObserver(setTopbarH).observe(topbar);
  window.addEventListener('resize', setTopbarH);
  setTopbarH();

  render();
})();
