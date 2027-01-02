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
  // If a screen fails to draw, show what went wrong (instead of a blank page) and tell the
  // server, so the problem can be found even on a phone with no developer tools.
  const reported = new Set();
  function reportError(e, where) {
    const msg = `${where || 'page'}: ${(e && (e.stack || e.message)) || e}`.slice(0, 1500);
    if (reported.has(msg)) return;
    reported.add(msg);
    try { socket.emit('clientError', { msg, ua: navigator.userAgent }); } catch { /* ignore */ }
  }
  window.addEventListener('error', (ev) => reportError(ev.error || ev.message, 'window'));
  window.addEventListener('unhandledrejection', (ev) => reportError(ev.reason, 'promise'));
  let token = store.get('fgn_token', null);
  if (!token) { token = randomToken(); store.set('fgn_token', token); }
  let myName = store.get('fgn_name', '');

  // ---------- State ----------
  let me = null;
  let room = null;
  let game = null;
  let chat = [];
  let currentCode = null;
  let stateAt = Date.now();
  try { currentCode = sessionStorage.getItem('fgn_room'); } catch { /* ignore */ }
  let lastRollId = -1;
  let unread = 0;
  let showScores = false;
  let config = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
  fetch('/config').then((r) => r.json()).then((c) => { config = c; }).catch(() => {});

  // Try a live WebSocket first; if a host or network blocks it, fall back to HTTP polling
  // (slightly slower, but every game still works).
  const socket = io({ transports: ['websocket', 'polling'], tryAllTransports: true });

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
    if (!currentCode && homeSaves && homeSaves.box.isConnected) loadSaves(homeSaves.box, homeSaves.resume);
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
    stateAt = Date.now();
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
    if (g.type === 'president' && g.phase === 'swapping') return !!g.mySwap;
    if (g.type === 'jacktionary' && g.phase === 'lastPlay') return !!(g.canChallenge && !g.accepts[me]);
    if (g.type === 'risk') return !!g.myTurn;
    if (g.type === 'wumpus') return !!g.myTurn && g.opts.turns === 'order';
    if (g.type === 'oregon') return g.phase !== 'event' && g.waiting.includes(me);
    if (g.type === 'flip7') return !!(g.myTurn || g.mustChoose);
    if (g.type === 'mao') return !!(g.myTurn || g.mustPick);
    if (g.type === 'boggle') return g.phase === 'play' && !g.iAmDone;
    if (g.type === 'chess' && ((g.undoRequest && g.undoRequest.by !== me) || (g.drawOffer && g.drawOffer !== me))) return true;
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
  // Mancala sounds: a wooden click for each seed, a thunk in the store, a clatter for a
  // capture, a rising note for a free turn. Phones that can buzz (not iPhones) buzz too.
  // All of it follows the Sound on/off button.
  function mcSound(kind, quiet) {
    if (!soundOn) return;
    try {
      if (!quiet && navigator.vibrate) navigator.vibrate(kind === 'capture' ? [25, 40, 25, 40, 25] : kind === 'free' ? [15, 30, 40] : kind === 'store' ? 18 : 8);
    } catch { /* ignore */ }
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtx = audioCtx || new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const t0 = audioCtx.currentTime;
      const vol = quiet ? 0.5 : 1;
      const click = (at, freq, len, gain, type = 'triangle') => {
        const o = audioCtx.createOscillator();
        const gn = audioCtx.createGain();
        o.type = type;
        o.frequency.setValueAtTime(freq, t0 + at);
        o.frequency.exponentialRampToValueAtTime(freq * 0.55, t0 + at + len);
        gn.gain.setValueAtTime(0.0001, t0 + at);
        gn.gain.exponentialRampToValueAtTime(gain * vol, t0 + at + 0.004);
        gn.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
        o.connect(gn).connect(audioCtx.destination);
        o.start(t0 + at);
        o.stop(t0 + at + len + 0.02);
      };
      if (kind === 'seed') click(0, 900 + Math.random() * 500, 0.07, 0.22);
      else if (kind === 'store') { click(0, 260, 0.16, 0.3, 'sine'); click(0.01, 700, 0.06, 0.12); }
      else if (kind === 'capture') for (let k = 0; k < 7; k++) click(k * 0.045 + Math.random() * 0.02, 700 + Math.random() * 900, 0.06, 0.18);
      else if (kind === 'free') [[523, 0], [659, 0.1], [784, 0.2]].forEach(([f, d]) => click(d, f, 0.22, 0.2, 'sine'));
    } catch { /* sound is optional */ }
  }
  let titleTimer = null;
  function alertTurn(g) {
    const text = g.type === 'hearts' && g.phase === 'passing' ? 'Pick 3 cards to pass'
      : g.type === 'president' && g.phase === 'swapping' ? 'Pick cards to give back'
      : g.type === 'pictionary' ? 'Pick a word to draw!'
      : g.type === 'boggle' ? 'Go! Find words!'
      : g.type === 'risk' && g.phase === 'pick' ? 'Pick a territory!'
      : g.type === 'risk' && g.phase === 'setupPlace' ? 'Place your armies!'
      : g.type === 'chess' && g.undoRequest && g.undoRequest.by !== me ? 'Take-back request'
      : g.type === 'chess' && g.drawOffer && g.drawOffer !== me ? 'Draw offered'
      : g.type === 'balderdash' ? (g.phase === 'writing' ? 'Write a fake definition!' : 'Time to vote!')
      : g.type === 'oregon' ? (g.phase === 'store' ? 'Time to shop!' : g.phase === 'setup' ? 'Time to choose!' : g.phase === 'river' && !g.vote ? 'Cross the river!' : 'Time to vote!') : 'Your turn!';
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
  // Redrawing replaces the whole screen, which would jump back to the top. Keep the scroll
  // position (of the game area and of the page) as long as we're still on the same screen,
  // so e.g. adding several bots in the lobby doesn't scroll away from the bot buttons.
  let lastScreen = '';
  function render() {
    const screen = !(room && currentCode) ? 'home' : game ? `game:${game.type}` : 'lobby';
    const mainEl = $('main');
    const keep = screen === lastScreen;
    const mainTop = mainEl.scrollTop;
    const pageTop = window.scrollY;
    lastScreen = screen;
    renderScreen();
    if (keep) {
      if (mainEl.scrollTop !== mainTop) mainEl.scrollTop = mainTop;
      if (window.scrollY !== pageTop) window.scrollTo(0, pageTop);
    }
  }
  function renderScreen() {
    const inRoom = !!(room && currentCode);
    $('topRoom').hidden = !inRoom;
    $('topVoice').hidden = !inRoom;
    $('sidebar').hidden = !inRoom;
    $('sidebarToggle').hidden = !inRoom;
    $('rulesBtn').hidden = !inRoom;
    $('soundBtn').hidden = !inRoom;
    $('leaveBtn').hidden = !inRoom;
    const main = $('main');
    if (!inRoom) {
      main.replaceChildren();
      $('brandIcon').textContent = '🎲';
      $('brandText').textContent = 'Family Game Night';
      document.querySelector('.brand').classList.remove('in-game');
      main.appendChild(renderHome());
      return;
    }
    $('roomCodeBtn').textContent = room.code;
    // While a game is being played, the top bar shows its name instead of the site name.
    const info = game && GAME_INFO[game.type];
    $('brandIcon').textContent = info ? info.emoji : '🎲';
    $('brandText').textContent = info ? `Playing ${info.title}` : 'Family Game Night';
    document.querySelector('.brand').classList.toggle('in-game', !!info);
    renderPlayers();
    renderVoiceButtons();
    // Boggle during a round updates in place, so the typing box (and the phone's keyboard)
    // stays put while words come in
    if (game && game.type === 'boggle' && bgPatch()) return;
    main.replaceChildren();
    if (game) main.appendChild(renderSeatNotices());
    try {
      if (!game) main.appendChild(renderLobby());
      else if (game.type === 'yahtzee') main.appendChild(renderYahtzee());
      else if (game.type === 'ohhell') main.appendChild(renderOhHell());
      else if (game.type === 'uno') main.appendChild(renderUno());
      else if (game.type === 'wahoo') main.appendChild(renderWahoo());
      else if (game.type === 'spades') main.appendChild(renderSpades());
      else if (game.type === 'hearts') main.appendChild(renderHearts());
      else if (game.type === 'rummy') main.appendChild(renderRummy());
      else if (game.type === 'jacktionary') main.appendChild(renderJacktionary());
      else if (game.type === 'president') main.appendChild(renderPresident());
      else if (game.type === 'mexicantrain') main.appendChild(renderMexicanTrain());
      else if (game.type === 'holdem') main.appendChild(renderHoldem());
      else if (game.type === 'spite') main.appendChild(renderSpite());
      else if (game.type === 'taboo') main.appendChild(renderTaboo());
      else if (game.type === 'balderdash') main.appendChild(renderBalderdash());
      else if (game.type === 'pictionary') main.appendChild(renderPictionary());
      else if (game.type === 'mancala') main.appendChild(renderMancala());
      else if (game.type === 'chess') main.appendChild(renderChess());
      else if (game.type === 'boggle') main.appendChild(renderBoggle());
      else if (game.type === 'wumpus') main.appendChild(renderWumpus());
      else if (game.type === 'risk') main.appendChild(renderRisk());
      else if (game.type === 'oregon') main.appendChild(renderOregon());
      else if (game.type === 'flip7') main.appendChild(renderFlip7());
      else if (game.type === 'mao') main.appendChild(renderMao());
    } catch (e) {
      reportError(e, `drawing ${game ? game.type : 'lobby'}`);
      main.appendChild(h('div', { class: 'draw-error' }, h('h3', null, '😬 This screen hit a problem'),
        h('p', null, 'The game is still going — try reloading the page. If it keeps happening, send a screenshot of this message:'),
        h('pre', null, String((e && e.message) || e))));
    }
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
      if (res.ok) { setRoomCode(res.code); render(); } // the room may already have arrived in the same bundle
    };
    const join = async () => {
      if (!saveName()) return;
      const code = codeInput.value.trim().toUpperCase();
      if (code.length !== 4) { toast('Room codes are 4 letters.', 'error'); return; }
      const res = await send('join', { code, name: myName, token });
      if (res.ok) { setRoomCode(res.code); render(); } // the room may already have arrived in the same bundle
    };
    codeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
    const resume = async (code) => {
      if (!saveName()) return;
      const res = await send('join', { code, name: myName, token });
      if (res.ok) { setRoomCode(res.code); render(); }
    };
    const savedBox = h('div', { class: 'saved-games', hidden: true });
    loadSaves(savedBox, resume);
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
      savedBox,
      h('div', { class: 'home-games' },
        GAME_GROUPS.map(([label, ids]) => h('div', { class: 'home-group' },
          h('div', { class: 'picker-label' }, label),
          h('div', { class: 'game-chips' }, ids.map((id) => { const g = GAME_INFO[id]; return h('span', { class: 'chip', title: g.desc }, h('span', { class: 'chip-name' }, `${g.emoji} ${g.title}`), h('span', { class: 'chip-players' }, `${g.min === g.max ? g.min : `${g.min}–${g.max}`} players`)); }))))));
  }

  // ---------- Saved games (home screen) ----------
  // "2 days left", "5 hours left", "time's up"
  function corrLeft(at) {
    const ms = at - Date.now();
    if (ms <= 0) return 'time’s up';
    const hrs = Math.floor(ms / 3600000);
    if (hrs >= 48) return `${Math.floor(hrs / 24)} days left`;
    if (hrs >= 1) return `${hrs} hour${hrs === 1 ? '' : 's'} left`;
    return `${Math.max(1, Math.round(ms / 60000))} min left`;
  }
  function timeAgo(ms) {
    const s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 90) return 'just now';
    const m = Math.round(s / 60);
    if (m < 60) return `${m} minutes ago`;
    const hrs = Math.round(m / 60);
    if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
    const d = Math.round(hrs / 24);
    if (d === 1) return 'yesterday';
    if (d < 7) return `${d} days ago`;
    return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  // The home screen's saved-games list. It's fetched again whenever the connection comes
  // back, so a dropped connection (an iPad waking up, the server restarting after an
  // update) never leaves the list missing.
  let homeSaves = null;
  async function loadSaves(box, resume) {
    homeSaves = { box, resume };
    if (!socket.connected) return; // the 'connect' handler loads it as soon as we're online
    const res = await new Promise((resolve) => {
      const t = setTimeout(() => resolve({ retry: true }), 6000);
      socket.emit('saves:list', { token }, (r) => { clearTimeout(t); resolve(r || {}); });
    });
    if (homeSaves && homeSaves.box !== box) return; // the screen has moved on
    if (res.retry) { if (socket.connected) loadSaves(box, resume); return; }
    if (!res.ok || !res.games || res.games.length === 0) { box.hidden = true; box.replaceChildren(); return; }
    // Correspondence games (your turn first), then your own games, then the rest of the family's.
    const corr = res.games.filter((g) => g.corr).sort((a, b) => (b.myTurn - a.myTurn) || (b.updatedAt - a.updatedAt));
    const games = res.games.filter((g) => !g.corr).sort((a, b) => (b.mine - a.mine) || (b.updatedAt - a.updatedAt));
    const row = (g) => {
      const info = GAME_INFO[g.gameType] || { emoji: '🎲', title: g.title };
      const del = async () => {
        if (!confirm(`Delete this saved game of ${info.title} with ${g.players.map((p) => p.name).join(', ')}?\n\nIt will be gone for everyone and can't be brought back.`)) return;
        const r = await send('saves:delete', { code: g.code, token });
        if (r.ok) { toast('Saved game deleted.'); loadSaves(box, resume); }
      };
      return h('div', { class: `saved-row ${g.mine ? 'mine' : ''}` },
        h('div', { class: 'saved-emoji', 'aria-hidden': 'true' }, info.emoji),
        h('div', { class: 'saved-info' },
          h('div', { class: 'saved-title' }, info.title, h('span', { class: 'saved-code' }, g.code)),
          h('div', { class: 'saved-players' },
            g.players.map((p, i) => h('span', null, i ? ', ' : '', h('span', { class: 'dot', style: { background: p.color } }), p.name))),
          g.corr
            ? h('div', { class: `saved-turn ${g.myTurn ? 'mine' : ''}` }, g.myTurn ? '📬 Your turn!' : `Waiting for ${g.waitingFor.join(' & ') || 'the others'}`,
              g.deadline ? h('span', { class: 'saved-left' }, ` · ⏰ ${corrLeft(g.deadline)}`) : null)
            : null,
          h('div', { class: 'saved-when' }, g.playingNow ? '🟢 Someone is on the page right now' : `Last move ${timeAgo(g.updatedAt)}`)),
        h('div', { class: 'saved-actions' },
          h('button', { class: 'btn primary', onclick: () => resume(g.code) }, g.corr ? (g.myTurn ? 'Play my turn' : 'Open') : g.playingNow ? 'Join' : 'Continue'),
          g.playingNow
            ? h('span', { class: 'saved-busy' }, 'Can be deleted when nobody is playing it')
            : h('button', { class: 'btn danger', onclick: del, title: 'Delete this saved game' }, '🗑️ Delete')));
    };
    const myTurns = corr.filter((g) => g.myTurn).length;
    box.replaceChildren(
      corr.length ? h('h2', null, `📬 Your games${myTurns ? ` — your turn in ${myTurns}` : ''}`) : null,
      corr.length ? h('p', { class: 'saved-hint' }, 'Correspondence games: take your turn whenever you like, then close the page. Check back here to see when it’s your turn again.') : null,
      corr.length ? h('div', { class: 'saved-list' }, corr.map(row)) : null,
      games.length ? h('h2', null, '💾 Continue a saved game') : null,
      games.length ? h('p', { class: 'saved-hint' }, `Your games from this device. They save after every move and are kept for ${res.keepDays || 30} days. On a different device? Type the room code under Join a game.`) : null,
      games.length ? h('div', { class: 'saved-list' }, games.map(row)) : null);
    box.hidden = false;
    document.title = myTurns ? `(${myTurns}) Your turn — Family Game Night` : 'Family Game Night';
    // Keep the list fresh while the home page is open
    clearTimeout(box._refresh);
    box._refresh = setTimeout(() => { if (homeSaves && homeSaves.box === box && box.isConnected) loadSaves(box, resume); }, 60000);
  }

  // ---------- Saved-game seats (in a room) ----------
  // Shown above the game: someone who isn't seated can take an empty seat (the host approves),
  // and the host sees requests to approve.
  function renderSeatNotices() {
    const wrap = h('div', { class: 'seat-notices' });
    if (!game || game.finished || game.phase === 'finished') return wrap;
    const seated = game.order.includes(me);
    const myClaim = (room.claims || []).find((c) => c.from === me);
    const open = room.openSeats || [];
    if (!seated && open.length) {
      wrap.classList.add('offer'); // hides the "you're watching" note while a seat can be taken
      if (myClaim) {
        const seat = open.find((s) => s.id === myClaim.seat);
        wrap.appendChild(h('div', { class: 'seat-banner' },
          h('span', null, `⏳ Waiting for the host to let you take ${seat ? seat.name : 'that'}'s seat…`)));
      } else {
        wrap.appendChild(h('div', { class: 'seat-banner' },
          h('span', null, room.hostId === me ? 'Are you one of these players? Tap your name to take your seat:' : 'Are you one of these players? Tap your name — the host will let you in:'),
          h('div', { class: 'seat-buttons' }, open.map((s) => h('button', {
            class: 'btn',
            onclick: async () => {
              const r = await send('claimSeat', { seat: s.id });
              if (r.pending) toast('Asked the host — hang on a moment.');
            },
          }, h('span', { class: 'dot', style: { background: s.color } }), s.name)))));
      }
    }
    if (room.hostId === me) {
      for (const c of room.claims || []) {
        const seat = open.find((s) => s.id === c.seat);
        wrap.appendChild(h('div', { class: 'seat-banner ask' },
          h('span', null, seat && seat.name === player(c.from).name
            ? `🙋 ${seat.name} is back on another device and wants their seat.`
            : `🙋 ${player(c.from).name} wants to take ${seat ? seat.name : 'a'}'s seat.`),
          h('div', { class: 'seat-buttons' },
            h('button', { class: 'btn primary', onclick: () => send('answerClaim', { from: c.from, allow: true }) }, 'Allow'),
            h('button', { class: 'btn quiet', onclick: () => send('answerClaim', { from: c.from, allow: false }) }, 'No'))));
      }
    }
    return wrap;
  }

  const GAME_GROUPS = [
    ['🃏 Card games', ['uno', 'flip7', 'mao', 'hearts', 'spades', 'ohhell', 'rummy', 'president', 'spite', 'holdem']],
    ['♟️ Board & strategy', ['chess', 'risk', 'wahoo', 'mancala']],
    ['🎲 Dice & dominoes', ['yahtzee', 'mexicantrain']],
    ['🔤 Word & party games', ['jacktionary', 'boggle', 'taboo', 'balderdash', 'pictionary']],
    ['🤝 Team adventures (everyone plays together)', ['oregon', 'wumpus']],
  ];
  const GAME_INFO = {
    yahtzee: { emoji: '🎲', title: 'Yahtzee', min: 1, max: 15, desc: 'Roll five dice up to three times a turn and fill your scorecard. 1–15 players.' },
    ohhell: { emoji: '🃏', title: 'Oh Hell', min: 3, max: 12, desc: 'Bid exactly how many tricks you\'ll take — no more, no less. 3–12 players.' },
    rummy: { emoji: '🃁', title: 'Rummy', min: 2, max: 6, desc: 'Draw, lay down sets, and be first to get rid of your cards. 2–6 players.' },
    hearts: { emoji: '♥️', title: 'Hearts', min: 4, max: 4, desc: 'Dodge the hearts and the Queen of Spades — lowest score wins. Exactly 4 players.' },
    spades: { emoji: '♠️', title: 'Spades', min: 4, max: 4, desc: 'Partners bid together and spades are always trump. Exactly 4 players.' },
    wahoo: { emoji: '🔴', title: 'Wahoo', min: 2, max: 6, desc: 'Race your marbles around the board and home — and send everyone else\'s back to start. 2–6 players.' },
    jacktionary: { emoji: '🔤', title: 'Scrabble', min: 2, max: 6, desc: 'Build crossing words on the board with letter tiles. 2–6 players.' },
    president: { emoji: '👑', title: 'President', min: 3, max: 7, desc: 'Get rid of your cards first to become President — last one out is the Scum. 3–7 players.' },
    pictionary: { emoji: '🎨', title: 'Pictionary', min: 3, max: 12, desc: 'Draw the word, and everyone guesses — or play in teams. Works with a mouse, a finger or a pen. People only.' },
    balderdash: { emoji: '📖', title: 'Balderdash', min: 3, max: 10, desc: 'Make up a believable definition for a strange real word, then try to spot the real one. People only.' },
    risk: { emoji: '🌍', title: 'Risk', min: 2, max: 6, desc: 'Build armies, roll dice and conquer territories. Classic world domination, or a faster game with missions, capitals or a round limit. 4 maps. 2–6 players, bots welcome.' },
    mao: { emoji: '🤫', title: 'Mao', min: 3, max: 10, desc: 'The card game with secret rules. Nobody tells you the rules — you learn them from penalties. Win a round and you add a secret rule. 3–10 players.' },
    flip7: { emoji: '7️⃣', title: 'Flip 7', min: 2, max: 15, desc: 'Push your luck: flip cards for points, but a repeat number busts you. Get 7 different numbers for a bonus. 2–15 players.' },
    oregon: { emoji: '🐂', title: 'The Oregon Trail', min: 1, max: 6, desc: 'Lead a wagon from Missouri to Oregon in 1848, Apple II style. Buy supplies, ford rivers, hunt, and keep your family healthy. Co-op: share one wagon or travel as a wagon train. 1–6 players, bots welcome.' },
    wumpus: { emoji: '👹', title: 'Hunt the Wumpus', min: 1, max: 6, desc: 'Explore a dark cave together. Dodge pits and bats, follow the smell, and shoot the Wumpus before it gets you. Co-op: the whole team wins or loses. 1–6 players, bots welcome.' },
    boggle: { emoji: '🔠', title: 'Boggle', min: 1, max: 8, desc: 'Shake the letter dice and find as many words as you can before time runs out. Everyone plays at once. 1–8 players, bots welcome.' },
    taboo: { emoji: '🤐', title: 'Taboo', min: 4, max: 12, desc: 'Get your team to say the word without saying any of the taboo words. Teams of 2 or more — people only, best with voice chat.' },
    spite: { emoji: '😈', title: 'Spite and Malice', min: 2, max: 4, desc: 'Race to empty your pay-off pile by building Ace to Queen in the middle. Kings are wild. 2–4 players.' },
    holdem: { emoji: '♣️', title: 'Texas Hold ’Em', min: 2, max: 9, desc: 'Poker with pretend chips: two cards each, five shared cards, bet, bluff and take the pot. 2–9 players.' },
    chess: { emoji: '♟️', title: 'Chess', min: 2, max: 2, desc: 'The classic. Tap a piece to see where it can go. It’s a casual game, so you can take back a move. 2 players (or you vs. a bot).' },
    mancala: { emoji: '🫘', title: 'Mancala', min: 2, max: 2, desc: 'Sow seeds around the board, grab extra turns and capture your opponent’s seeds. 2 players (or you vs. a bot).' },
    mexicantrain: { emoji: '🚂', title: 'Mexican Train', min: 2, max: 8, desc: 'Dominoes! Build your own train from the engine double — and use the shared Mexican Train. Lowest score wins. 2–8 players.' },
    uno: { emoji: '🌈', title: 'Uno', min: 2, max: 15, desc: 'Match colors and numbers, and don\'t forget to hit UNO! 2–15 players.' },
  };

  // Live or correspondence (Chess, Risk): host picks in the lobby
  function corrFields(o, isHost) {
    const pSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { play: e.target.value } }) },
      h('option', { value: 'live' }, 'Live — everyone plays now'),
      h('option', { value: 'mail' }, 'Correspondence — take turns any time'));
    pSel.value = o.play === 'mail' ? 'mail' : 'live';
    const tSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { turnDays: parseInt(e.target.value, 10) } }) },
      h('option', { value: 0 }, 'No time limit'), h('option', { value: 1 }, '1 day'), h('option', { value: 3 }, '3 days'), h('option', { value: 7 }, '1 week'));
    tSel.value = String(o.turnDays || 0);
    return [
      h('div', { class: 'field' }, h('label', null, 'Play'), pSel),
      o.play === 'mail' ? h('div', { class: 'field' }, h('label', null, 'Time for each turn'), tSel) : null,
    ];
  }
  // In a correspondence game: how long is left, and a reminder that the page can be closed
  function corrBar(g) {
    if (!g.opts || g.opts.play !== 'mail' || g.finished) return null;
    const mine = g.myTurn || (g.type === 'chess' && g.undoRequest && g.undoRequest.by !== me);
    return h('div', { class: `corr-bar ${mine ? 'mine' : ''}` },
      h('span', null, '📬 Correspondence game'),
      g.deadlineAt ? h('span', null, ` · ⏰ ${corrLeft(g.deadlineAt)} for this turn`) : null,
      h('span', { class: 'wait-note' }, mine ? ' · Your move — take your time.' : ' · You can close this page; it’s saved. Your games on the home page show when it’s your turn.'));
  }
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
    if (room.gameType === 'jacktionary') {
      const checkSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { check: e.target.value } }) },
        h('option', { value: 'auto' }, 'Automatic — words are checked as you play'),
        h('option', { value: 'challenge' }, 'Challenges — anyone can challenge a word'));
      checkSel.value = room.options.check || 'auto';
      const timerSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { timer: parseInt(e.target.value, 10) } }) },
        h('option', { value: '0' }, 'Off'),
        h('option', { value: '60' }, '1 minute per turn'),
        h('option', { value: '120' }, '2 minutes per turn'),
        h('option', { value: '180' }, '3 minutes per turn'),
        h('option', { value: '300' }, '5 minutes per turn'));
      timerSel.value = String(room.options.timer || 0);
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Word checking'), checkSel),
        h('div', { class: 'field' }, h('label', null, 'Turn timer'), timerSel),
        h('div', { class: 'wait-note' }, room.options.check === 'challenge'
          ? 'Any word can be played. Think one is made up? Tap Challenge before the next player moves. A wrong word comes off the board; a wrong challenge costs the challenger a turn.'
          : 'Words not in the dictionary are refused right away, so nobody can play a made-up word.'));
    } else if (room.gameType === 'rummy') {
      const lenSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { length: e.target.value === 'tally' ? 'tally' : parseInt(e.target.value, 10) } }) },
        h('option', { value: '100' }, 'Play to 100'),
        h('option', { value: '250' }, 'Play to 250'),
        h('option', { value: '500' }, 'Play to 500'),
        h('option', { value: 'tally' }, 'Hand by hand (just count wins)'));
      lenSel.value = String(room.options.length ?? 100);
      const callSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { callRummy: e.target.value === 'on' } }) },
        h('option', { value: 'off' }, 'Off'),
        h('option', { value: 'on' }, 'On — others can call Rummy! on a discard'));
      callSel.value = room.options.callRummy ? 'on' : 'off';
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Game length'), lenSel),
        h('div', { class: 'field' }, h('label', null, 'Calling Rummy'), callSel),
        h('div', { class: 'wait-note' }, 'Sets: 3–4 of the same number, or 3+ in a row in the same suit (aces low or high). Add cards to anyone’s sets. Going out scores the cards left in everyone else’s hands.'));
    }
    if (room.gameType === 'pictionary') {
      const o = room.options;
      const mSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { mode: e.target.value } }) },
        h('option', { value: 'everyone' }, 'Everyone guesses (3+ players)'),
        h('option', { value: 'teams' }, 'Teams — only the drawer’s team guesses (4+)'));
      mSel.value = o.mode || 'everyone';
      const wSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { words: e.target.value } }) },
        h('option', { value: 'easy' }, 'Easy (good for kids)'), h('option', { value: 'mixed' }, 'Mixed'), h('option', { value: 'hard' }, 'Hard'));
      wSel.value = o.words || 'mixed';
      const sSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { seconds: parseInt(e.target.value, 10) } }) },
        [60, 80, 100, 120].map((x) => h('option', { value: x }, `${x} seconds to draw`)));
      sSel.value = String(o.seconds || 80);
      const rSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { rounds: parseInt(e.target.value, 10) } }) },
        [1, 2, 3].map((x) => h('option', { value: x }, `Everyone draws ${x === 1 ? 'once' : x === 2 ? 'twice' : '3 times'}`)));
      rSel.value = String(o.rounds || 2);
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'How to play'), mSel),
        h('div', { class: 'field' }, h('label', null, 'Words'), wSel),
        h('div', { class: 'field' }, h('label', null, 'Drawing time'), sSel),
        h('div', { class: 'field' }, h('label', null, 'Game length'), rSel),
        h('div', { class: 'wait-note' }, 'The drawer picks one of three words and draws it — no letters or numbers! Guessers type their guesses (or shout them in voice chat). People only — no bots.'));
    }
    if (room.gameType === 'balderdash') {
      const o = room.options;
      const rSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { rounds: parseInt(e.target.value, 10) } }) },
        [5, 8, 10].map((x) => h('option', { value: x }, `${x} words`)));
      rSel.value = String(o.rounds || 8);
      const sSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { seconds: parseInt(e.target.value, 10) } }) },
        h('option', { value: 60 }, '60 seconds to write'), h('option', { value: 90 }, '90 seconds to write'),
        h('option', { value: 120 }, '2 minutes to write'), h('option', { value: 0 }, 'No timer'));
      sSel.value = String(o.seconds ?? 90);
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Game length'), rSel),
        h('div', { class: 'field' }, h('label', null, 'Writing time'), sSel),
        h('div', { class: 'wait-note' }, 'Everyone writes a fake definition for a strange real word, then votes for the real one. +2 for finding the real one, +1 for each vote your fake gets. People only — no bots.'));
    }
    if (room.gameType === 'risk') {
      const o = room.options;
      const set = (k, num) => (e) => send('setGame', { options: { [k]: num ? parseInt(e.target.value, 10) : e.target.value } });
      const mSel = h('select', { disabled: !isHost, onchange: set('map') }, h('option', { value: 'classic' }, 'Classic World — 42 territories'), h('option', { value: 'usa' }, 'United States — 42 territories'), h('option', { value: 'europe' }, 'Europe — 32 territories'), h('option', { value: 'duel' }, 'Duel Island — 16 territories (quick, 2 players)'));
      mSel.value = o.map || 'classic';
      const sSel = h('select', { disabled: !isHost, onchange: set('setup') }, h('option', { value: 'random' }, 'Deal territories at random'), h('option', { value: 'pick' }, 'Take turns picking territories'));
      sSel.value = o.setup === 'pick' ? 'pick' : 'random';
      const gSel = h('select', { disabled: !isHost, onchange: set('goal') }, h('option', { value: 'classic' }, 'Classic — conquer the world (long)'), h('option', { value: 'missions' }, 'Faster — secret missions'), h('option', { value: 'capitals' }, 'Faster — capture the capitals'), h('option', { value: 'turns' }, 'Faster — most territories after a set number of rounds'));
      gSel.value = o.goal || 'classic';
      const rSel = h('select', { disabled: !isHost, onchange: set('rounds', true) }, [6, 10, 15].map((x) => h('option', { value: x }, `${x} rounds`)));
      rSel.value = String(o.rounds || 10);
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Map'), mSel),
        h('div', { class: 'field' }, h('label', null, 'Setup'), sSel),
        h('div', { class: 'field' }, h('label', null, 'How to win'), gSel),
        o.goal === 'turns' ? h('div', { class: 'field' }, h('label', null, 'Game length'), rSel) : null,
        corrFields(o, isHost),
        h('div', { class: 'wait-note' }, 'Each turn: place new armies, attack with dice as much as you like, then move armies once. Hold whole continents for bonus armies; conquer a territory to earn a card. With 2 players, a Neutral army also holds territories.'));
    }
    if (room.gameType === 'oregon') {
      const o = room.options;
      const set = (k) => (e) => send('setGame', { options: { [k]: e.target.value } });
      const mSel = h('select', { disabled: !isHost, onchange: set('mode') }, h('option', { value: 'family' }, 'One wagon — a shared family, vote on choices'), h('option', { value: 'train' }, 'Wagon train — everyone has a wagon'));
      mSel.value = o.mode === 'train' ? 'train' : 'family';
      const lSel = h('select', { disabled: !isHost, onchange: set('level') }, h('option', { value: 'easy' }, 'Easy — fewer troubles'), h('option', { value: 'normal' }, 'Normal'), h('option', { value: 'hard' }, 'Hard — more troubles, less money'));
      lSel.value = ['easy', 'hard'].includes(o.level) ? o.level : 'normal';
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'How to travel'), mSel),
        h('div', { class: 'field' }, h('label', null, 'Level'), lSel),
        h('div', { class: 'wait-note' }, o.mode === 'train' ? 'Wagon train: each player leads their own wagon and family with their own money and supplies. The wagons travel together — vote on the pace, resting and hunting — and you can share supplies with wagons in trouble.' : 'One wagon: everyone is part of the same pioneer family and shares one wagon. Big choices are put to a vote. Bots go along with the people.'));
    }
    if (room.gameType === 'wumpus') {
      const o = room.options;
      const set = (k) => (e) => send('setGame', { options: { [k]: e.target.value } });
      const tSel = h('select', { disabled: !isHost, onchange: set('turns') }, h('option', { value: 'order' }, 'Take turns in order'), h('option', { value: 'together' }, 'Everyone at once'));
      tSel.value = o.turns === 'together' ? 'together' : 'order';
      const rSel = h('select', { disabled: !isHost, onchange: set('revive') }, h('option', { value: 'on' }, 'On — come back after a few moves'), h('option', { value: 'off' }, 'Off — out for the rest of the game'));
      rSel.value = o.revive === 'off' ? 'off' : 'on';
      const lSel = h('select', { disabled: !isHost, onchange: set('level') }, h('option', { value: 'easy' }, 'Easy — 1 pit, 1 bat swarm, 8 arrows'), h('option', { value: 'normal' }, 'Normal — the classic game'), h('option', { value: 'hard' }, 'Hard — the Wumpus wanders'));
      lSel.value = ['easy', 'hard'].includes(o.level) ? o.level : 'normal';
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Turns'), tSel),
        h('div', { class: 'field' }, h('label', null, 'Revive'), rSel),
        h('div', { class: 'field' }, h('label', null, 'Level'), lSel),
        h('div', { class: 'wait-note' }, 'Co-op: everyone is on the same team. Explore the 20-room cave, share what you sense on the team map, and shoot the Wumpus with the team’s arrows. 💨 = a pit next door · 🔊 = bats next door · 👃 = the Wumpus next door.'));
    }
    if (room.gameType === 'boggle') {
      const o = room.options;
      const set = (k, num) => (e) => send('setGame', { options: { [k]: num ? parseInt(e.target.value, 10) : e.target.value } });
      const sz = h('select', { disabled: !isHost, onchange: set('size', true) }, h('option', { value: 4 }, '4 × 4 (classic)'), h('option', { value: 5 }, '5 × 5 (Big Boggle, 4+ letters)'));
      sz.value = String(o.size || 4);
      const tm = h('select', { disabled: !isHost, onchange: set('seconds', true) }, [60, 120, 180, 240].map((x) => h('option', { value: x }, `${x / 60} minute${x > 60 ? 's' : ''}${x === 180 ? ' (classic)' : ''}`)));
      tm.value = String(o.seconds || 180);
      const rd = h('select', { disabled: !isHost, onchange: set('rounds', true) }, [1, 3, 5].map((x) => h('option', { value: x }, `${x} round${x > 1 ? 's' : ''}`)));
      rd.value = String(o.rounds || 3);
      const dp = h('select', { disabled: !isHost, onchange: set('dupes', false) }, h('option', { value: 'cancel' }, 'Cancel out (classic)'), h('option', { value: 'keep' }, 'Everyone scores'));
      dp.value = o.dupes === 'keep' ? 'keep' : 'cancel';
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Board'), sz),
        h('div', { class: 'field' }, h('label', null, 'Timer'), tm),
        h('div', { class: 'field' }, h('label', null, 'Rounds'), rd),
        h('div', { class: 'field' }, h('label', null, 'Words more than one player found'), dp),
        h('div', { class: 'wait-note' }, 'Chain letters that touch (even diagonally), each die once per word. Type words or tap the dice. Points: 3–4 letters 1 · 5 letters 2 · 6 letters 3 · 7 letters 5 · 8+ letters 11.'));
    }
    if (room.gameType === 'taboo') {
      const o = room.options;
      const secSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { seconds: parseInt(e.target.value, 10) } }) },
        [45, 60, 90].map((x) => h('option', { value: x }, `${x} seconds`)));
      secSel.value = String(o.seconds || 60);
      const rSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { rounds: parseInt(e.target.value, 10) } }) },
        [1, 2, 3].map((x) => h('option', { value: x }, `${x} round${x > 1 ? 's' : ''} (everyone gives clues ${x === 1 ? 'once' : x === 2 ? 'twice' : '3 times'})`)));
      rSel.value = String(o.rounds || 2);
      const skSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { skips: e.target.value } }) },
        h('option', { value: 'free' }, 'Skips are free'),
        h('option', { value: 'cost' }, 'A skip gives the other team a point'));
      skSel.value = o.skips || 'free';
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Each turn'), secSel),
        h('div', { class: 'field' }, h('label', null, 'Game length'), rSel),
        h('div', { class: 'field' }, h('label', null, 'Skipping'), skSel),
        h('div', { class: 'wait-note' }, 'Two teams (you’ll set them up after pressing Start). People only — no bots. Best with everyone in voice chat; teammates can also type guesses.'));
    }
    if (room.gameType === 'spite') {
      const pSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { payoff: parseInt(e.target.value, 10) } }) },
        h('option', { value: 13 }, '13 cards (quick)'),
        h('option', { value: 20 }, '20 cards'),
        h('option', { value: 26 }, '26 cards (classic)'));
      pSel.value = String(room.options.payoff || 20);
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Pay-off pile'), pSel),
        h('div', { class: 'wait-note' }, 'Kings are wild · build the middle piles Ace up to Queen · play from your hand, your pay-off pile or your discard piles · end your turn by discarding · first to empty their pay-off pile wins. 2 players use two decks; 3–4 players use three.'));
    }
    if (room.gameType === 'holdem') {
      const o = room.options;
      const modeSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: e.target.value === 'rebuy' ? { mode: 'rebuy', blindsUp: 0 } : { mode: 'tournament', blindsUp: 10 } }) },
        h('option', { value: 'tournament' }, 'Tournament — last player with chips wins'),
        h('option', { value: 'rebuy' }, 'Relaxed — run out and you buy back in'));
      modeSel.value = o.mode || 'tournament';
      const chipSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { chips: parseInt(e.target.value, 10) } }) },
        [1000, 2000, 5000].map((c) => h('option', { value: c }, `${c.toLocaleString()} chips (blinds ${c / 100}/${c / 50})`)));
      chipSel.value = String(o.chips || 1000);
      const upSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { blindsUp: parseInt(e.target.value, 10) } }) },
        h('option', { value: 5 }, 'Every 5 hands (fast)'),
        h('option', { value: 10 }, 'Every 10 hands'),
        h('option', { value: 20 }, 'Every 20 hands (slow)'),
        h('option', { value: 0 }, 'Never'));
      upSel.value = String(o.blindsUp ?? 10);
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Game'), modeSel),
        h('div', { class: 'field' }, h('label', null, 'Starting chips'), chipSel),
        h('div', { class: 'field' }, h('label', null, 'Blinds go up'), upSel),
        h('div', { class: 'field' }, h('label', null, 'Win chances'), (() => { const sel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { odds: e.target.value } }) }, h('option', { value: 'on' }, 'Show each player their chance of winning'), h('option', { value: 'off' }, 'Hide (play by feel)')); sel.value = o.odds === 'off' ? 'off' : 'on'; return sel; })()),
        h('div', { class: 'wait-note' }, 'Pretend chips only. Two cards each, five shared cards (flop, turn, river). Best 5-card hand wins — or be the last one who hasn’t folded.'));
    }
    if (room.gameType === 'chess') {
      const uSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { undo: e.target.value } }) },
        h('option', { value: 'ask' }, 'Allowed (casual)'),
        h('option', { value: 'off' }, 'Off (no take-backs)'));
      uSel.value = room.options.undo === 'off' ? 'off' : 'ask';
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Undo a move'), uSel),
        corrFields(room.options, isHost),
        h('div', { class: 'wait-note' }, 'Colors are picked at random (you can swap before the first move). Tap a piece, then tap where it should go. Undo against a bot is instant; against a person, they’re asked first.'));
    }
    if (room.gameType === 'mancala') {
      const sSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { seeds: parseInt(e.target.value, 10) } }) },
        [3, 4, 5, 6].map((x) => h('option', { value: x }, `${x} seeds in each pit${x === 4 ? ' (classic)' : x === 3 ? ' (quick)' : ''}`)));
      sSel.value = String(room.options.seeds || 4);
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Starting seeds'), sSel),
        (() => {
          const pv = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { preview: e.target.value } }) },
            h('option', { value: 'off' }, 'Off'), h('option', { value: 'on' }, 'On — show where the last seed lands'));
          pv.value = room.options.preview === 'on' ? 'on' : 'off';
          return h('div', { class: 'field' }, h('label', null, 'Move preview (helper)'), pv);
        })(),
        h('div', { class: 'wait-note' }, 'Pick up a pit and sow its seeds counterclockwise, one per pit. Land in your store: go again. Land in your own empty pit: capture the seeds across from it. Most seeds in your store at the end wins.'));
    }
    if (room.gameType === 'mexicantrain') {
      const rSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { rounds: parseInt(e.target.value, 10) } }) },
        h('option', { value: 13 }, 'Full game — 13 rounds (12-12 down to 0-0)'),
        h('option', { value: 7 }, 'Half game — 7 rounds (12-12 down to 6-6)'),
        h('option', { value: 4 }, 'Quick game — 4 rounds (12-12 down to 9-9)'));
      rSel.value = String(room.options.rounds || 13);
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Game length'), rSel),
        h('div', { class: 'wait-note' }, 'Double-12 set · play on your own train, the Mexican Train, or any open 🚂 train · can’t play? draw one, then pass and your train opens · doubles must be covered before anyone plays elsewhere · dots left in your hand count against you — lowest total wins.'));
    }
    if (room.gameType === 'president') {
      const tSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { target: parseInt(e.target.value, 10) } }) },
        [10, 20, 30].map((t) => h('option', { value: t }, `${t} points`)));
      tSel.value = String(room.options.target || 20);
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Play to'), tSel),
        h('div', { class: 'wait-note' }, 'Aces high, 2s low · play singles, pairs, triples or four of a kind, higher than the pile · pass and you’re out until the pile clears · the Scum gives the President their 2 best cards (Vice-Scum gives 1 with 4+ players) · points by finishing place each hand.'));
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
      // The host's partner: anyone at the table (people or bots), or automatic.
      const hostName = player(room.hostId).name;
      const others = room.players.filter((p) => p.connected && p.id !== room.hostId);
      const chosen = others.find((p) => p.id === room.options.partner);
      const autoText = room.players.some((p) => p.bot) ? 'Automatic (people partner together)' : 'Automatic (random teams)';
      const partnerSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { partner: e.target.value } }) },
        h('option', { value: 'auto' }, autoText),
        others.map((p) => h('option', { value: p.id }, p.name)));
      partnerSel.value = chosen ? chosen.id : 'auto';
      let teamNote;
      if (chosen) {
        const rest = others.filter((p) => p.id !== chosen.id).map((p) => p.name);
        teamNote = `Teams: ${isHost ? 'you' : hostName} & ${chosen.name}${rest.length === 2 ? ` vs ${rest[0]} & ${rest[1]}` : ''}.`;
      } else {
        teamNote = room.players.some((p) => p.bot) ? 'People sit together as partners; bots fill the other seats.' : 'Teams are picked at random when the game starts.';
      }
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, isHost ? 'Your partner' : `${hostName}'s partner`), partnerSel),
        h('div', { class: 'field' }, h('label', null, 'Nil bids'), nilSel),
        h('div', { class: 'field' }, h('label', null, 'Play to'), tSel),
        h('div', { class: 'field' }, h('label', null, 'House rule: 10 for 200'), (() => { const sel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { ten200: e.target.value } }) }, h('option', { value: 'off' }, 'Off'), h('option', { value: 'on' }, 'On — bid 10+ as a team: +200 / −200')); sel.value = room.options.ten200 === 'on' ? 'on' : 'off'; return sel; })()),
        h('div', { class: 'wait-note' }, `${teamNote} Partners sit across from each other. 10 bags = −100. A team at −200 loses.`));
    }
    if (room.gameType === 'flip7') {
      const tSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { target: Number(e.target.value) } }) }, [100, 150, 200, 300].map((n) => h('option', { value: String(n) }, n === 200 ? '200 points (standard)' : `${n} points${n < 200 ? ' (shorter)' : ' (longer)'}`)));
      tSel.value = String(room.options.target || 200);
      const vSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { version: e.target.value } }) },
        h('option', { value: 'classic' }, 'Classic'), h('option', { value: 'vengeance' }, 'With a Vengeance (meaner cards)'), h('option', { value: 'brutal' }, 'With a Vengeance — Brutal Mode'));
      vSel.value = ['vengeance', 'brutal'].includes(room.options.version) ? room.options.version : 'classic';
      const vNote = vSel.value === 'classic' ? null : h('div', { class: 'wait-note' }, vSel.value === 'brutal'
        ? 'Brutal: scores can go below zero, minus cards can be given to players who bust, and a Flip 7 can give someone −15 instead of +15.'
        : 'Numbers up to 13, The Zero, Unlucky 7, Lucky 13, minus cards and ÷2 to hand out, and Just One More!, Swap, Steal, Discard and Flip Four!');
      options = h('div', { class: 'options-row' }, h('div', { class: 'field' }, h('label', null, 'Version'), vSel), h('div', { class: 'field' }, h('label', null, 'Play to'), tSel), vNote,
        h('div', { class: 'wait-note' }, 'Push your luck! Take cards for points, but a number you already have busts you. 7 different numbers = Flip 7 (+15). Bots welcome.'));
    }
    if (room.gameType === 'mao') {
      const rSel = h('select', { disabled: !isHost, onchange: (e) => send('setGame', { options: { rounds: Number(e.target.value) } }) }, [3, 5, 7].map((n) => h('option', { value: String(n) }, `${n} rounds${n === 5 ? ' (standard)' : n === 3 ? ' (shorter)' : ' (longer)'}`)));
      rSel.value = String(room.options.rounds || 5);
      options = h('div', { class: 'options-row' }, h('div', { class: 'field' }, h('label', null, 'Game length'), rSel),
        h('div', { class: 'wait-note' }, 'The only rule anyone is told: match the suit or number. The rest are secret — you learn them from penalties. Each round’s winner adds a new secret rule. Bots welcome (they learn too).'));
    }
    if (room.gameType === 'uno') {
      const o = room.options;
      const big = room.players.length >= 9;
      const set = (k) => (e) => send('setGame', { options: { [k]: e.target.value } });
      const hSel = h('select', { disabled: !isHost, onchange: set('hand') },
        h('option', { value: 'auto' }, `Automatic — ${big ? '5 cards (9+ players)' : '7 cards (5 with 9+ players)'}`),
        h('option', { value: '7' }, '7 cards'), h('option', { value: '5' }, '5 cards (quicker)'), h('option', { value: '4' }, '4 cards (quickest)'));
      hSel.value = ['7', '5', '4'].includes(String(o.hand)) ? String(o.hand) : 'auto';
      const dSel = h('select', { disabled: !isHost, onchange: set('doubles') },
        h('option', { value: 'auto' }, `Automatic — ${big ? 'on (9+ players)' : 'off (on with 9+ players)'}`),
        h('option', { value: 'on' }, 'On — play matching numbers together'), h('option', { value: 'off' }, 'Off'));
      dSel.value = ['on', 'off'].includes(o.doubles) ? o.doubles : 'auto';
      options = h('div', { class: 'options-row' },
        h('div', { class: 'field' }, h('label', null, 'Starting cards'), hSel),
        h('div', { class: 'field' }, h('label', null, 'Play doubles'), dSel),
        h('div', { class: 'wait-note' }, 'House rules: no stacking · draw until you can play · press UNO at one card or get caught (+2) · Wild +4 anytime · first to empty their hand wins the round. Fewer starting cards and doubles make big games go faster.'));
    }
    const need = GAME_INFO[room.gameType].min;
    const max = GAME_INFO[room.gameType].max;
    const sel = GAME_INFO[room.gameType];
    // ---- Bots ----
    const botGames = room.botGames || [];
    const botsHere = room.players.filter((p) => p.bot);
    const botsOk = botGames.includes(room.gameType);
    const canStart = online >= need && online <= max && (botsOk || !botsHere.length);
    let botBox = null;
    if (botsOk) {
      const full = online >= max;
      botBox = h('div', { class: 'bot-box' },
        h('div', { class: 'bot-head' }, '🤖 Computer players'),
        h('div', { class: 'wait-note' }, isHost
          ? (full ? 'The table is full. Remove a bot (✕) to change its level.' : `Short of players? Add bots to fill the empty seat${max - online === 1 ? '' : 's'}.`)
          : 'The host can add bots to fill empty seats.'),
        isHost && !full ? h('div', { class: 'bot-buttons' },
          [['easy', 'Easy', 'Plays loosely — good for learning'], ['normal', 'Normal', 'Plays sensibly, like a casual player'], ['hard', 'Hard', 'Plays its best to win']]
            .map(([lv, label, tip]) => h('button', { class: `btn bot-btn ${lv}`, title: tip, onclick: () => send('addBot', { level: lv }) },
              h('b', null, `+ ${label} bot`), h('small', null, tip)))) : null,
        botsHere.length ? h('div', { class: 'bot-list' }, botsHere.map((b) => h('span', { class: 'bot-chip' },
          h('span', { class: 'dot', style: { background: b.color } }), b.name, h('span', { class: `tag lvl-${b.bot}` }, { easy: 'Easy', normal: 'Normal', hard: 'Hard' }[b.bot]),
          isHost ? h('button', { class: 'kick', title: `Remove ${b.name}`, onclick: () => send('kick', { id: b.id }) }, '✕') : null))) : null);
    }
    let startNote;
    if (botsHere.length && !botsOk) startNote = `${sel.title} is for people only — remove the bots (✕ in the player list) to play it.`;
    else if (canStart) startNote = `${online} player${online === 1 ? '' : 's'} ready${botsHere.length ? ` (${botsHere.length} bot${botsHere.length === 1 ? '' : 's'})` : ''}.`;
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
            h('button', { class: 'btn', onclick: () => openRules(room.gameType, room.options) }, '📖 How to play'))),
        options,
        botBox),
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
      const vGroup = (room.voiceGroups || {})[id];
      const vSpeaker = vGroup && (room.voiceSpeakers || {})[vGroup] === id;
      const vQuiet = inVoice && vGroup && !vSpeaker;
      const talking = inVoice && speaking && !muted;
      let score = null;
      if (game && game.type === 'yahtzee' && game.totals[id]) score = game.totals[id].total;
      if (game && game.type === 'ohhell' && id in game.scores) score = game.scores[id];
      if (game && game.type === 'uno' && id in game.wins) score = `${game.wins[id]} 🏆`;
      if (game && game.type === 'wahoo' && id in game.home) score = `🏠 ${game.home[id]}/${game.M}`;
      if (game && game.type === 'hearts' && id in game.scores) score = String(game.scores[id]);
      if (game && game.type === 'president' && id in game.scores) score = String(game.scores[id]);
      if (game && game.type === 'risk' && game.stats[id]) score = game.out.includes(id) ? 'out' : `${game.stats[id].territories} 🗺️`;
      if (game && game.type === 'wumpus' && game.order.includes(id)) score = id in game.out ? '💫 out' : `room ${game.pos[id]}`;
      if (game && game.type === 'boggle' && id in game.scores) score = String(game.scores[id]);
      if (game && game.type === 'oregon' && game.order.includes(id)) { const ow = game.wagons.find((w) => w.owners.includes(id)); if (ow) score = ow.health; }
      if (game && game.type === 'chess') { const ci = game.order.indexOf(id); if (ci >= 0) score = ci === 0 ? '♔ White' : '♚ Black'; }
      if (game && game.type === 'mancala') { const sd = game.order.indexOf(id); if (sd >= 0) score = String(game.board[sd === 0 ? 6 : 13]); }
      if (game && game.type === 'mexicantrain' && id in game.scores) score = String(game.scores[id]);
      if (game && game.type === 'pictionary') { if (game.opts.mode === 'teams') { const t = game.teams.A.includes(id) ? 'A' : game.teams.B.includes(id) ? 'B' : null; if (t) score = `${t === 'A' ? '🔵' : '🟠'} ${game.teamScores[t]}`; } else if (id in game.scores) score = String(game.scores[id]); }
      if (game && game.type === 'balderdash' && id in game.scores) score = String(game.scores[id]);
      if (game && game.type === 'taboo') { const t = game.teams.A.includes(id) ? 'A' : game.teams.B.includes(id) ? 'B' : null; if (t) score = `${t === 'A' ? '🔵' : '🟠'} ${game.scores[t]}`; }
      if (game && game.type === 'spite' && id in game.payoffCount) score = `${game.payoffCount[id]} left`;
      if (game && game.type === 'holdem' && id in game.stacks) score = game.stacks[id] > 0 || game.opts.mode === 'rebuy' ? `${game.stacks[id].toLocaleString()} 🪙` : 'out';
      if (game && game.type === 'rummy' && id in game.scores) score = game.opts.length === 'tally' ? `${game.wins[id]} 🏆` : String(game.scores[id]);
      if (game && game.type === 'spades' && game.order.includes(id)) score = String(game.score[game.teams[0].includes(id) ? 0 : 1]);
      list.appendChild(h('li', { class: `${p.connected ? '' : 'offline'} ${game && game.current === id ? 'turn' : ''} ${talking ? 'talking' : ''}` },
        h('span', { class: 'dot', style: { background: game && game.type === 'wahoo' && game.seatOf && id in game.seatOf ? SEAT_COLORS[game.seatOf[id]]
          : game && game.type === 'spades' && game.order.includes(id) ? TEAM_COLORS[game.teams[0].includes(id) ? 0 : 1] : p.color } }),
        h('span', { class: 'name' }, p.name + (id === me ? ' (you)' : '')),
        inVoice ? h('span', { class: `mic ${talking ? 'speaking' : ''}`, title: vQuiet ? `In ${vGroup} — heard through the room speaker` : vSpeaker ? `Room speaker for ${vGroup}` : muted ? 'Muted' : 'In voice' }, vQuiet ? '🏠' : vSpeaker ? '🔊' : muted ? '🔇' : '🎙️') : null,
        inVoice && vGroup ? h('span', { class: 'tag vr-tag', title: vSpeaker ? `Room speaker for ${vGroup}` : `In ${vGroup}` }, vGroup) : null,
        id === room.hostId ? h('span', { class: 'tag host' }, 'host') : null,
        p.bot ? h('span', { class: `tag lvl-${p.bot}` }, { easy: 'Easy', normal: 'Normal', hard: 'Hard' }[p.bot]) : null,
        !p.connected ? h('span', { class: 'tag' }, 'away') : null,
        game && !game.order.includes(id) ? h('span', { class: 'tag' }, 'watching') : null,
        score !== null ? h('span', { class: 'tag' }, String(score)) : null,
        isHost && id !== me && !p.bot && p.connected ? h('button', { class: 'kick make-host', title: `Make ${p.name} the host`, onclick: () => {
          if (confirm(`Make ${p.name} the host?\n\nThe host chooses the games, starts and ends them, and adds bots. You'll be a regular player.`)) send('makeHost', { id });
        } }, '👑') : null,
        isHost && id !== me ? h('button', { class: 'kick', title: `Remove ${p.name}`, onclick: () => {
          const inGame = game && game.order.includes(id) && !game.finished;
          if (confirm(`Remove ${p.name} from the room?${inGame && ['spades', 'hearts'].includes(game.type) ? `\n\nThis ends the ${game.type === 'spades' ? 'Spades' : 'Hearts'} game, which needs 4 players.` : ''}`)) send('kick', { id });
        } }, '✕') : null));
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

  const yzScroll = { left: 0, turn: null };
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

    // Scorecard: your own column comes first (right next to the box names), then everyone
    // else in turn order after you, so you never have to hunt for yourself.
    const mi = g.order.indexOf(me);
    const cols = mi < 0 ? g.order : [...g.order.slice(mi), ...g.order.slice(0, mi)];
    const thead = h('thead', null, h('tr', null, h('th', null, ''),
      cols.map((id) => h('th', { class: id === g.current && !g.finished ? 'cur' : '', style: { color: player(id).color }, title: nameOf(id) }, h('span', { class: 'yz-name' }, nameOf(id))))));
    const tbody = h('tbody');
    // A sideways-scrolling card (9+ players) can't keep the names pinned at the top while the
    // page scrolls, so the names are repeated above the lower section and above the totals.
    const namesRow = () => h('tr', { class: 'names' }, h('td', null, ''),
      cols.map((id) => h('td', { class: id === g.current && !g.finished ? 'cur' : '', style: { color: player(id).color }, title: nameOf(id) }, h('span', { class: 'yz-name' }, nameOf(id)))));
    for (const [key, label, hintText] of YZ_ROWS) {
      if (g.order.length > 8 && (key === 'threeKind' || key === '_ybonus')) tbody.appendChild(namesRow());
      if (key === '_upper') {
        tbody.appendChild(h('tr', { class: 'sub' }, h('td', null, 'Upper total'),
          cols.map((id) => h('td', null, `${g.totals[id].upper}`, h('span', { class: 'cat-hint' }, g.totals[id].upper >= 63 ? '✓ bonus' : `${63 - g.totals[id].upper} to go`)))));
        continue;
      }
      if (key === '_bonus') {
        tbody.appendChild(h('tr', { class: 'sub' }, h('td', null, 'Bonus', h('span', { class: 'cat-hint' }, '35 if upper ≥ 63')),
          cols.map((id) => h('td', null, String(g.totals[id].upperBonus)))));
        continue;
      }
      if (key === '_ybonus') {
        tbody.appendChild(h('tr', { class: 'sub' }, h('td', null, 'Yahtzee bonus', h('span', { class: 'cat-hint' }, '+100 each')),
          cols.map((id) => h('td', null, String(g.totals[id].yahtzeeBonus)))));
        continue;
      }
      if (key === '_total') {
        tbody.appendChild(h('tr', { class: 'total' }, h('td', null, 'TOTAL'),
          cols.map((id) => h('td', null, String(g.totals[id].total)))));
        continue;
      }
      tbody.appendChild(h('tr', null,
        h('td', null, h('span', { class: 'cat-name' }, label), h('span', { class: 'cat-hint' }, hintText)),
        cols.map((id) => {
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
    // With 9 or more players the card is too wide to fit, so it scrolls sideways (the box
    // names stay pinned on the left). It keeps its place between updates and slides to
    // show whoever's turn it is.
    const wide = g.order.length > 8;
    const card = h('div', { class: `scorecard-wrap ${wide ? 'wide' : ''}` }, h('table', { class: `scorecard ${g.order.length >= 6 ? 'many' : ''}` }, thead, tbody));
    if (wide) {
      card.addEventListener('scroll', () => { yzScroll.left = card.scrollLeft; }, { passive: true });
      requestAnimationFrame(() => {
        card.scrollLeft = yzScroll.left;
        if (yzScroll.turn !== g.current && !g.finished) {
          yzScroll.turn = g.current;
          const th = thead.querySelector('th.cur');
          const first = thead.querySelector('th');
          if (th && first) {
            const left = th.offsetLeft - first.offsetWidth;
            const right = th.offsetLeft + th.offsetWidth;
            if (left < card.scrollLeft || right > card.scrollLeft + card.clientWidth) card.scrollTo({ left: Math.max(0, left - 8), behavior: 'smooth' });
          }
        }
      });
    }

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
    const seats = h('div', { class: `seats ${g.order.length > 6 ? 'oh-many' : ''}` }, g.seatsFromMe.filter((id) => id !== me).map((id) => seatEl(id)));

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
        endGameBtn(),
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
  let unoDoubles = null; // { first, extra: [ids] } while choosing doubles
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
    const seats = h('div', { class: `seats ${g.order.length > 6 ? 'oh-many' : ''}` }, g.seatsFromMe.filter((id) => id !== me).map((id) => {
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
      if (g.myTurn) msg = g.drawnId ? 'You drew a card you can play — play it or keep it.' : g.drawCount ? `No match yet (${g.drawCount} drawn) — tap the deck to draw again.` : ok.size ? 'Your turn! Play a matching card or draw.' : 'Nothing matches — tap the deck to draw.';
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
              // Doubles: if you hold more cards with this number, offer to play them too
              const same = g.doubles && !g.drawnId && /^[0-9]$/.test(c.value) ? g.hand.filter((x) => x.id !== c.id && x.value === c.value) : [];
              if (same.length) { unoDoubles = { first: c.id, extra: [] }; render(); return; }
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

    if (unoDoubles && g.myTurn && g.hand) {
      const first = g.hand.find((x) => x.id === unoDoubles.first);
      const same = first ? g.hand.filter((x) => x.id !== first.id && x.value === first.value) : [];
      if (!first || !same.length) unoDoubles = null;
      else {
        const picked = unoDoubles.extra;
        const order = [first, ...picked.map((id) => g.hand.find((x) => x.id === id)).filter(Boolean)];
        const topCard = order[order.length - 1];
        const close = () => { unoDoubles = null; render(); };
        wrap.appendChild(h('div', { class: 'overlay', onclick: (e) => { if (e.target === e.currentTarget) close(); } },
          h('div', { class: 'modal uno-doubles' },
            h('h2', null, `Play more ${first.value}s?`),
            h('p', null, `You have ${same.length} more ${first.value}${same.length > 1 ? 's' : ''}. Tap the ones to play too — the last one you tap ends up on top and sets the color.`),
            h('div', { class: 'hand uno-hand' }, [first, ...same].map((c) => {
              const i = c.id === first.id ? 0 : picked.indexOf(c.id) + 1;
              return h('div', { class: 'uno-dbl-pick' }, unoCard(c, {
                cls: c.id === first.id || picked.includes(c.id) ? 'ok' : 'no',
                onclick: c.id === first.id ? undefined : () => { unoDoubles.extra = picked.includes(c.id) ? picked.filter((x) => x !== c.id) : [...picked, c.id]; render(); },
              }), i > 0 || c.id === first.id ? h('div', { class: 'uno-dbl-n' }, c.id === first.id ? '1st' : `${i + 1}${['', '', 'nd', 'rd'][i + 1] || 'th'}`) : null);
            })),
            h('div', { class: 'modal-actions' },
              h('button', { class: 'btn', onclick: close }, 'Cancel'),
              h('button', { class: 'btn primary', onclick: () => { const also = [...picked]; unoDoubles = null; act({ type: 'play', card: first.id, also }); } },
                picked.length ? `Play ${picked.length + 1} cards (${({ R: 'Red', Y: 'Yellow', G: 'Green', B: 'Blue' })[topCard.color]} on top)` : 'Play just this one')))));
      }
    }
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
        endGameBtn(),
        h('button', { class: 'btn primary', onclick: () => act({ type: 'next' }) }, 'Deal next round ▶'))));
  }

  // ---------- How to play ----------
  // ---------- Scrabble (internally 'jacktionary', so older saved games still open) ----------
  // Tiles you've put on the board this turn live only on your screen until you press Play.
  const jk = { placed: [], sel: null, order: [], exchange: null, preview: null, seq: 0, blankFor: null, moves: -1, timer: null };
  const PREM_LABEL = { TW: '3W', DW: '2W', TL: '3L', DL: '2L' };

  function jkSync(g) {
    const rack = g.myRack || [];
    const ids = new Set(rack.map((t) => t.id));
    // A new move on the board (or a changed rack) clears what you had laid out.
    if (g.moves !== jk.moves || jk.placed.some((p) => !ids.has(p.id)) || !g.myTurn) {
      if (g.moves !== jk.moves) jk.exchange = null;
      jk.moves = g.moves;
      jk.placed = [];
      jk.preview = null;
      jk.blankFor = null;
    }
    if (jk.sel && !ids.has(jk.sel)) jk.sel = null;
    if (jk.exchange) jk.exchange = new Set([...jk.exchange].filter((id) => ids.has(id)));
    // Keep your own rack order (Shuffle) but add new tiles at the end.
    jk.order = jk.order.filter((id) => ids.has(id));
    for (const t of rack) if (!jk.order.includes(t.id)) jk.order.push(t.id);
  }

  function jkPreview() {
    const seq = ++jk.seq;
    if (!jk.placed.length) { jk.preview = null; render(); return; }
    clearTimeout(jkPreview.t);
    jkPreview.t = setTimeout(async () => {
      const res = await new Promise((ok) => socket.emit('action', { type: 'preview', tiles: jk.placed }, (r) => ok(r || {})));
      if (seq !== jk.seq) return;
      jk.preview = res.preview || null;
      render();
    }, 120);
  }

  function jkTile(t, extra = {}) {
    const blank = t.l === '?' || t.blank;
    const letter = t.l === '?' ? (t.as || '') : t.l;
    const val = blank ? '' : (game.values[letter] ?? '');
    return h('div', { class: `jk-tile ${blank ? 'blank' : ''} ${extra.cls || ''}`, onclick: extra.onclick, role: extra.onclick ? 'button' : null, 'aria-label': extra.label || null },
      h('span', { class: 'jk-letter' }, letter),
      val !== '' ? h('span', { class: 'jk-val' }, String(val)) : null);
  }

  function renderJacktionary() {
    const g = game;
    jkSync(g);
    const playing = g.order.includes(me);
    const myTurn = g.myTurn;
    const rackById = Object.fromEntries((g.myRack || []).map((t) => [t.id, t]));
    const placedAt = (r, c) => jk.placed.find((p) => p.r === r && p.c === c);
    const recent = new Set(((g.pending && g.pending.cells) || (g.lastMove && g.lastMove.kind === 'play' && g.lastMove.cells) || []).map(([r, c]) => `${r},${c}`));

    const place = (r, c) => {
      if (!myTurn || !jk.sel || jk.exchange) return;
      const t = rackById[jk.sel];
      if (!t) return;
      if (t.l === '?') { jk.blankFor = { id: t.id, r, c }; render(); return; }
      jk.placed.push({ id: t.id, r, c });
      jk.sel = null;
      jkPreview();
    };
    const unplace = (p) => {
      jk.placed = jk.placed.filter((x) => x !== p);
      jk.sel = p.id;
      jkPreview();
    };

    // --- board ---
    const cells = [];
    for (let r = 0; r < 15; r++) {
      for (let c = 0; c < 15; c++) {
        const b = g.board[r][c];
        const prem = g.premium[r][c];
        const p = placedAt(r, c);
        const center = r === 7 && c === 7;
        let inner = null;
        if (b) inner = jkTile(b, { cls: `${recent.has(`${r},${c}`) ? 'recent' : ''} ${b.blank ? 'blank' : ''}` });
        else if (p) inner = jkTile({ ...rackById[p.id], as: p.as }, { cls: 'mine', onclick: (e) => { e.stopPropagation(); unplace(p); }, label: 'Take this tile back' });
        else if (center) inner = h('span', { class: 'jk-prem star' }, '★');
        else if (prem) inner = h('span', { class: 'jk-prem' }, PREM_LABEL[prem]);
        const canDrop = !b && !p && myTurn && jk.sel && !jk.exchange;
        cells.push(h('div', {
          class: `jk-cell ${prem ? `p-${prem}` : ''} ${canDrop ? 'drop' : ''}`,
          onclick: canDrop ? () => place(r, c) : undefined,
        }, inner));
      }
    }
    const board = h('div', { class: 'jk-board-wrap' }, h('div', { class: 'jk-board' }, cells));

    // --- scores ---
    const scores = h('div', { class: 'jk-scores' }, g.order.map((id) => {
      const p = player(id);
      return h('div', { class: `jk-score ${g.current === id ? 'turn' : ''}` },
        h('span', { class: 'dot', style: { background: p.color } }),
        h('span', { class: 'jk-name' }, nameOf(id)),
        !p.connected ? h('span', { class: 'tag' }, 'away') : null,
        g.skip.includes(id) ? h('span', { class: 'tag' }, 'skips next') : null,
        h('b', null, String(g.scores[id])));
    }));

    // --- what's happening ---
    let msg = '';
    if (g.phase === 'playing') msg = myTurn ? (jk.exchange ? 'Tap the tiles to swap, then press Exchange.' : 'Your turn! Tap a tile, then tap a square.') : `${nameOf(g.current)}'s turn`;
    else if (g.phase === 'lastPlay') msg = `${nameOf(g.pending.by)} used their last tile!`;

    let timer = null;
    if (g.timeLeftMs != null) {
      const end = stateAt + g.timeLeftMs;
      timer = h('div', { class: 'info-pill jk-timer', 'data-end': String(end) }, '⏱', h('b', null, jkClock(end)));
    }

    let banner = null;
    if (g.pending && g.opts.check === 'challenge') {
      const words = g.pending.words.map((w) => w.word).join(', ');
      const byMe = g.pending.by === me;
      if (g.phase === 'lastPlay') {
        banner = h('div', { class: 'jk-banner' },
          h('span', null, `${byMe ? 'You' : nameOf(g.pending.by)} played ${words} for ${g.pending.score} and went out.`),
          g.canChallenge && !g.accepts[me] ? h('span', { class: 'jk-banner-btns' },
            h('button', { class: 'btn danger', onclick: () => jkChallenge() }, '⚖️ Challenge'),
            h('button', { class: 'btn good', onclick: () => act({ type: 'accept' }) }, '👍 Looks good')) :
            h('span', { class: 'wait-note' }, 'Waiting for everyone to accept or challenge (the game ends when the clock runs out)…'));
      } else {
        banner = h('div', { class: 'jk-banner' },
          h('span', null, `${byMe ? 'You' : nameOf(g.pending.by)} played ${words} for ${g.pending.score}.`),
          g.canChallenge ? h('button', { class: 'btn danger', onclick: () => jkChallenge() }, '⚖️ Challenge') : h('span', { class: 'wait-note' }, 'Others can challenge until the next move.'));
      }
    }

    // --- rack + controls ---
    let handZone;
    if (playing && g.myRack) {
      const inRack = jk.order.map((id) => rackById[id]).filter((t) => t && !jk.placed.some((p) => p.id === t.id));
      const rack = h('div', { class: `jk-rack ${myTurn ? 'active' : ''}` }, inRack.map((t) => {
        const picked = jk.exchange ? jk.exchange.has(t.id) : jk.sel === t.id;
        return jkTile(t, {
          cls: picked ? 'picked' : '',
          label: t.l === '?' ? 'Blank tile' : `${t.l}, ${game.values[t.l]} points`,
          onclick: () => {
            if (jk.exchange) { jk.exchange.has(t.id) ? jk.exchange.delete(t.id) : jk.exchange.add(t.id); render(); return; }
            jk.sel = jk.sel === t.id ? null : t.id;
            render();
          },
        });
      }));
      let preview = null;
      if (jk.placed.length) {
        const pv = jk.preview;
        if (!pv) preview = h('div', { class: 'jk-preview muted' }, '…');
        else if (pv.error) preview = h('div', { class: 'jk-preview muted' }, pv.error);
        else if (pv.invalid && pv.invalid.length) preview = h('div', { class: 'jk-preview bad' }, `✗ ${pv.invalid.join(', ')} ${pv.invalid.length === 1 ? "isn't a word" : "aren't words"}`);
        else preview = h('div', { class: 'jk-preview good' }, `${pv.words.map((w) => w.word).join(' + ')} = ${pv.score} points${pv.bingo ? ' 🎉 BINGO!' : ''}`);
      }
      const canPlay = myTurn && jk.placed.length && jk.preview && !jk.preview.error && !(jk.preview.invalid && jk.preview.invalid.length);
      const controls = jk.exchange
        ? h('div', { class: 'jk-controls' },
          h('button', { class: 'btn primary', disabled: !jk.exchange.size, onclick: () => { act({ type: 'exchange', ids: [...jk.exchange] }); jk.exchange = null; } }, `Exchange ${jk.exchange.size || ''} tile${jk.exchange.size === 1 ? '' : 's'}`),
          h('button', { class: 'btn quiet', onclick: () => { jk.exchange = null; render(); } }, 'Cancel'))
        : h('div', { class: 'jk-controls' },
          h('button', { class: 'btn primary big', disabled: !canPlay, onclick: () => act({ type: 'play', tiles: jk.placed }) }, '✔ Play'),
          h('button', { class: 'btn', disabled: !jk.placed.length, onclick: () => { jk.placed = []; jk.preview = null; render(); } }, '↩ Recall'),
          h('button', { class: 'btn', onclick: () => { jk.order = shuffle([...jk.order]); render(); } }, '🔀 Shuffle'),
          myTurn ? h('button', { class: 'btn', disabled: !g.canExchange, title: g.canExchange ? '' : 'Fewer than 7 tiles left in the bag', onclick: () => { jk.placed = []; jk.preview = null; jk.sel = null; jk.exchange = new Set(); render(); } }, '🔄 Exchange') : null,
          myTurn ? h('button', { class: 'btn quiet', onclick: () => { if (confirm('Pass your turn?')) act({ type: 'pass' }); } }, 'Pass') : null);
      handZone = h('div', { class: 'jk-hand' }, preview, rack, controls);
    } else {
      handZone = h('div', { class: 'spectator-note' }, "You're watching — you'll play in the next game.");
    }

    const log = h('div', { class: 'jk-log' }, g.log.slice(-6).map((l, i, arr) => h('div', { class: i === arr.length - 1 ? 'latest' : '' }, l)));

    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, '👜 Bag', h('b', null, String(g.bagCount))),
      h('div', { class: 'info-pill jk-mode' }, g.opts.check === 'challenge' ? '⚖️ Challenges' : '📖 Words checked'),
      timer,
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } }, hostBar()));

    const side = h('div', { class: 'jk-side' }, scores, log);
    const wrap = h('div', { class: 'oh jk' }, info, banner,
      h('div', { class: 'jk-main' },
        h('div', { class: 'jk-play' }, msg ? h('div', { class: 'jk-msg' }, msg) : null, board, handZone),
        side));

    if (jk.blankFor) wrap.appendChild(jkBlankPicker());
    if (g.finished) wrap.appendChild(jkFinalModal());
    return wrap;
  }

  function jkClock(end) {
    const s = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  // Tick the turn timer without redrawing the whole screen.
  setInterval(() => {
    document.querySelectorAll('.jk-timer').forEach((el) => {
      const end = Number(el.dataset.end);
      const b = el.querySelector('b');
      if (b) b.textContent = jkClock(end);
      el.classList.toggle('low', end - Date.now() < 15000);
    });
  }, 500);

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  async function jkChallenge() {
    const words = game.pending.words.map((w) => w.word).join(', ');
    if (!confirm(`Challenge ${words}?\n\nIf it's not a real word, it comes off the board. If it is, you lose your next turn.`)) return;
    const res = await act({ type: 'challenge' });
    if (res.challenge) toast(res.challenge.success ? `✅ Good challenge — ${res.challenge.bad.join(', ')} isn't a word!` : '❌ It was a real word — you lose your next turn.', res.challenge.success ? '' : 'error');
  }

  function jkBlankPicker() {
    const { id, r, c } = jk.blankFor;
    const close = () => { jk.blankFor = null; render(); };
    return h('div', { class: 'overlay', onclick: (e) => { if (e.target === e.currentTarget) close(); } }, h('div', { class: 'modal jk-blank-modal' },
      h('h2', null, 'Blank tile — which letter?'),
      h('div', { class: 'jk-letters' }, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((L) => h('button', {
        class: 'btn jk-letter-btn',
        onclick: () => { jk.placed.push({ id, r, c, as: L }); jk.blankFor = null; jk.sel = null; jkPreview(); },
      }, L))),
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn quiet', onclick: close }, 'Cancel'))));
  }

  function jkFinalModal() {
    const g = game;
    const sorted = [...g.order].sort((a, b) => g.scores[b] - g.scores[a]);
    const names = (g.winners || []).map(nameOf);
    const title = names.length > 1 ? `It's a tie! ${names.join(' & ')}` : g.winners[0] === me ? 'You win!' : `${names[0]} wins!`;
    return h('div', { class: 'overlay' }, h('div', { class: 'modal' },
      h('div', { class: 'winner-box' }, h('div', { class: 'trophy' }, '🏆'), h('h2', null, title)),
      g.aborted ? h('p', { style: { textAlign: 'center', color: 'var(--muted)' } }, 'The game ended early because players left.') :
        h('p', { style: { textAlign: 'center', color: 'var(--muted)' } }, g.outBy ? `${nameOf(g.outBy)} used every tile and collects the leftovers.` : 'Nobody could score for a while, so the game ended.'),
      h('table', { class: 'simple' },
        h('thead', null, h('tr', null, h('th', null, 'Player'), h('th', null, 'Tiles left'), h('th', null, 'Leftovers'), h('th', null, 'Final'))),
        h('tbody', null, sorted.map((id, i) => {
          const f = (g.final && g.final[id]) || { left: [], adjust: 0 };
          return h('tr', null, h('td', null, `${i + 1}. ${nameOf(id)}`), h('td', null, f.left.join(' ') || '—'),
            h('td', null, f.adjust > 0 ? `+${f.adjust}` : String(f.adjust)), h('td', null, h('b', null, String(g.scores[id]))));
        }))),
      h('div', { class: 'modal-actions' },
        room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') :
          h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name} to pick the next game…`))));
  }

  // Uno speed-ups: from the game in play if there is one, otherwise from the lobby options
  function unoDoublesOn(o) {
    if (game && game.type === 'uno') return !!game.doubles;
    return o.doubles === 'on' || (o.doubles !== 'off' && !!room && room.players.length >= 9);
  }
  function unoHandSize(o) {
    if (game && game.type === 'uno') return game.handSize || 7;
    return ['7', '5', '4'].includes(String(o.hand)) ? Number(o.hand) : (room && room.players.length >= 9 ? 5 : 7);
  }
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
      case 'flip7': if (o.version === 'vengeance' || o.version === 'brutal') return [
        ['Goal', [`Be the first to ${o.target || 200} points. Same as Flip 7: Hit to take a card or Stay to keep your points; a number you already have busts you; 7 number cards is a Flip 7 (+15, and the round ends).`]],
        ['The deck', ['Numbers 1–13: one 1, two 2s… thirteen 13s.', '0️⃣ The Zero: you score 0 unless you Flip 7 — and you can’t stay, you have to keep hitting.', '7☠ Unlucky 7: throw away all your other cards. It never busts you.', '13🍀 Lucky 13: you may have one other 13 (both count toward Flip 7). A third 13 busts you.']],
        ['Minus cards', ['Whoever draws ÷2 or −2…−10 gives it to any player who hasn’t bust (maybe themself — but why would you?).', 'Score: add your numbers, halve them for ÷2 (round down), subtract the minus cards, +15 for a Flip 7. Never below 0.']],
        ['Action cards', ['Whoever draws one uses it. Players who stayed can still be picked — they carry it out but don’t come back into the round.', '☝️ Just One More!: that player takes the next card, then must stay.', '🔀 Swap: swap any two face-up cards from two different players (one can be yours).', '🫳 Steal: take any face-up card from another player.', '🗑️ Discard: pick a player and one of their cards to throw away (it can be yours).', '🔁 Flip Four!: that player takes the next four cards (stopping if they bust or Flip 7). Action and minus cards in those four are used afterwards.', 'Getting a repeat number from a Steal or Swap busts you too.']],
        ...(o.version === 'brutal' ? [['😈 Brutal Mode', ['Round scores can go below zero.', 'Minus cards can be given to players who bust.', 'When you Flip 7, choose: +15 for yourself, or −15 for someone else.']]] : []),
      ];
      return [
        ['Goal', [`Be the first to ${o.target || 200} points. Scores are added up after each round.`]],
        ['The deck', ['Numbers 0–12: there’s one 1, two 2s, three 3s… up to twelve 12s (and one 0).', 'Action cards: Freeze, Flip Three and Second Chance (3 of each).', 'Bonus cards: +2, +4, +6, +8, +10 and ×2.']],
        ['Your turn', ['Hit to take another card, or Stay to keep your points and sit out the rest of the round.', 'If you get a number you already have, you bust and score 0 this round.', 'Get 7 different numbers and you Flip 7: +15 points, and the round ends for everyone.']],
        ['Action cards', ['Whoever draws one picks a player still in the round to get it — it can be yourself.', '🧊 Freeze: that player must stay now and keeps their points.', '🔁 Flip Three: that player must take the next three cards, one at a time. A Freeze or Flip Three in those three is dealt with afterwards.', '🛟 Second Chance: keep it. The next time you’d bust, the repeat card and the Second Chance are thrown away instead, and your turn ends. You can only hold one — a second one goes to another player.']],
        ['Scoring', ['Add up your numbers, double them with ×2, then add any +2…+10 cards, and +15 for a Flip 7.', 'The deck isn’t reshuffled between rounds — only when it runs out — so keep an eye on what’s left. The game shows your chance of busting on your turn.']],
      ];
      case 'mao': return [
        ['The first rule of Mao', ['Nobody will tell you the rules. That’s the game! You learn them by breaking them and getting penalty cards.']],
        ['What you are told', ['Play a card that matches the suit or the number of the top card — or draw a card.', 'Be the first to get rid of all your cards to win the round.']],
        ['Saying things', ['Some cards need you to say something when you play them. To “say” something, tap the phrase buttons before you tap your card. Everyone hears what you say.', 'Saying things you didn’t need to is a penalty too (“Talking”).']],
        ['Penalties', ['Break a rule and you get a penalty card with a short hint — “Bad card”, “Failure to say the right thing” or “Talking” — but never the rule itself.', 'A bad card goes back into your hand and your turn is over.', 'If you get a penalty on your last card, you haven’t won yet!']],
        ['New rules', ['Whoever wins a round secretly adds a new rule from a list — and the game makes everyone follow it. You can always see the rules you made.', `After ${o.rounds || 5} rounds, whoever won the most rounds wins, and all the rules are shown.`]],
      ];
      case 'uno': return [
        ['Goal', ['Be the first to play all your cards.']],
        ['Your turn', ['Play a card that matches the color, number or symbol on the pile (bright cards are playable).', 'Wild cards can always be played — then pick the color.', 'Can’t play? Tap the deck to draw a card. If it doesn’t match, tap again — keep drawing one at a time until you get a card you can play, then play it or keep it.']],
        ['Action cards', ['Skip ⊘: the next player misses a turn.', 'Reverse ⇄: changes direction.', '+2: the next player draws 2 and misses a turn (no stacking).', 'Wild +4: pick a color; the next player draws 4 and misses a turn. Can be played anytime.']],
        ['UNO!', ['When you’re down to one card, press the red UNO! button.', 'If you forget, anyone can press Catch! and you draw 2.']],
        unoDoublesOn(o) ? ['Doubles', ['You can play two or more number cards with the same number at once (like two 7s). The first must match the pile; the last one you pick goes on top and sets the color.']] : null,
        unoHandSize(o) !== 7 ? ['Starting hand', [`Everyone starts with ${unoHandSize(o)} cards to keep the game moving.`]] : null,
      ].filter(Boolean);
      case 'pictionary': return [
        ['Goal', [o.mode === 'teams' ? 'Get your team to guess what you’re drawing. A right answer is a point for your team. The team with more points wins.' : 'Guess other people’s drawings fast, and draw well so they guess yours. Most points wins.']],
        ['Drawing', ['When it’s your turn, pick one of three words. Then draw it! No letters, numbers or spelling it out.', 'Pick a color and a brush size. The eraser, Undo and Clear are there if you need them. A mouse, a finger or a pen all work.', 'Stuck? “Give up” ends your turn.']],
        ['Guessing', [o.mode === 'teams' ? 'Only the drawer’s team guesses. Type your guess, or say it in voice chat.' : 'Everyone except the drawer guesses. Type your guess and press Enter — or say it in voice chat. Guess as many times as you like.', 'Said it out loud? The drawer taps “🗣️ Someone said it!” and picks your name, and you get the same points as typing it.', 'You’ll see blanks for the letters, and one letter shows up halfway through.', 'If a guess is just one letter off, you’ll get a private “So close!”.']],
        ['Points', o.mode === 'teams' ? ['+1 for your team when a teammate guesses it.'] : ['Guessers: 50–100 points — the sooner you guess, the more you get.', 'The drawer gets 25 for each person who guesses it.']],
      ];
      case 'balderdash': return [
        ['Goal', ['Fool everyone with fake definitions — and spot the real one. Most points after the last word wins.']],
        ['Write', ['Everyone sees the same strange (but real) word. Write a definition that sounds like it could be real, then press Submit. You can change it until everyone’s done.' + (o.seconds ? ` You have ${o.seconds} seconds.` : '')]],
        ['Vote', ['All the fake definitions and the real one are shuffled together. Tap the one you think is real. (You can’t pick your own.)']],
        ['Points', ['+2 if you pick the real definition.', '+1 for every player who picks your fake.', '+3 if you accidentally write the real definition!']],
        ['Tips', ['Write like a dictionary: “A small…”, “To…”, “A person who…”.', 'Make yours sound boring and believable rather than funny — or go funny if you know your family!']],
      ];
      case 'risk': return [
        ['Goal', [{ classic: 'Conquer the world: knock out every other player.', missions: 'Complete your secret mission (shown only to you), like holding two continents or a number of territories.', capitals: 'Each player has a capital 🏰. Hold every capital at once to win — including your own!', turns: `After ${o.rounds || 10} rounds, whoever holds the most territories wins.` }[o.goal || 'classic']]],
        ['Setup', [o.setup === 'pick' ? 'Players take turns claiming empty territories, one army each. Then everyone places the rest of their starting armies.' : 'Territories are dealt out at random, one army each. Then everyone places the rest of their starting armies.', 'With 2 players, a gray Neutral army also holds territories. It never attacks, but it defends.']],
        ['1. Reinforce', ['Get your territories ÷ 3 armies (at least 3), plus a bonus for each whole continent you hold. Tap your territories to place them (+1, +5 or All per tap).', 'Cards: trade in 3 alike, 1 of each kind, or any 2 with a wild ⭐. Sets are worth 4, 6, 8, 10, 12, 15, then 5 more each time. With 5 or more cards you must trade.']],
        ['2. Attack', ['Tap one of your territories with 2+ armies, then an enemy next to it. You roll up to 3 dice (one fewer than your armies), the defender up to 2.', 'The highest dice are compared in pairs; the higher die wins and the defender wins ties. Each loss removes one army.', '⚡ Blitz keeps rolling until you win or have 1 army left. Win the territory and choose how many armies to move in.', 'Conquer at least one territory in a turn to earn a card. Knock a player out and you take their cards.']],
        ['3. Fortify', ['Once per turn, move armies between two of your territories that connect through your own territories. Then your turn ends.']],
        ['Screen', ['🗺️ Map or 📋 List view (the list is easier on a phone). Glowing territories are the ones you can tap right now.']],
        ['Correspondence', ['Pick “Correspondence” in the lobby to play over days instead of all at once. Take your turn whenever you like, then close the page — the game is saved.', 'The home page lists “Your games” and shows 📬 Your turn! when it’s your move. Bots still take their turns while nobody is on the page.', 'The host can set a time limit for each turn (1 day, 3 days or 1 week). If you run out of time, your turn is finished for you: your armies are placed and play moves on.']],
      ];
      case 'oregon': return [
        ['Goal', ['Get your party from Independence, Missouri to the Willamette Valley in Oregon — about 2,000 miles — before winter, with as many people alive as you can. Everyone wins or loses together.']],
        ['Getting ready', ['Choose your occupation: a banker has the most money, a farmer the least — but a farmer scores three times as many points, a carpenter twice as many.', 'Choose the month to leave. April and May are best.', 'Buy supplies at the store: oxen to pull the wagon (a yoke is 2 oxen), food, clothing for the cold, bullets for hunting, and spare parts.']],
        ['On the trail', ['The wagon rolls on by itself, one day at a time. Anyone can press SPACE BAR (or tap) to stop and size up the situation.', 'Pace: steady, strenuous or grueling. Faster is harder on your health.', 'Rations: filling, meager or bare bones. Smaller meals save food but wear people down.', 'Rest to get healthier. Hunt for food. Trade with other travelers. At forts you can buy supplies (prices go up the farther west you go). Talk to people at landmarks for advice.']],
        ['Rivers', ['Ford (walk the oxen across) — fine in shallow water, dangerous over 3 feet. Caulk the wagon and float it — works in deep water but can tip. Take a ferry — safest, costs money. Or wait a day for the river to go down.']],
        ['Votes', [o.mode === 'train' ? 'The wagons travel together, so everyone votes on going on, the pace, resting, hunting and which way to go. Each wagon sets its own rations, does its own shopping, picks how to cross each river, and can share supplies with other wagons.' : 'You share one wagon, so everyone votes on what to do. When there’s a tie, the first player’s choice wins. Bots go along with the people.']],
        ['Hunting', ['Animals run across the field. Tap one to shoot it — each shot uses a bullet. Everyone hunts on the same field. Each hunter can carry about 100 pounds of meat back.']],
        ['Dangers', ['Illness (dysentery, cholera, measles…), injuries, broken wagon parts, thieves, bad water, lost trails, storms and snow. Keep your health up with good food, a sensible pace and rest.']],
      ];
      case 'wumpus': return [
        ['Goal', ['Work together to shoot the Wumpus with the team’s arrows. Everyone wins or loses together.']],
        ['The cave', ['20 rooms, each with tunnels to 3 others. Somewhere in the dark: the Wumpus 👹, bottomless pits 🕳️ and super bats 🦇. You can’t see them — but you can sense them from the room next door.', '👃 “I smell a Wumpus” — it’s in a room next to yours. 💨 “I feel a draft” — a pit is next door. 🔊 “I hear bats” — bats are next door.', 'Everything the team senses goes on the shared map. Tap any room to mark it 🕳️? 🦇? 👹? or ✅ safe.']],
        ['On your turn', ['🚶 Move: go through a tunnel to a connected room (tap a glowing room or a button).', '🏹 Shoot: tap up to 5 rooms for the arrow to fly through. If a room isn’t connected to where the arrow is, it goes down a random tunnel instead. Hit the Wumpus to win!', o.turns === 'together' ? 'Everyone can move or shoot whenever they like — no waiting for turns.' : 'Players take turns in order.']],
        ['Dangers', ['Walk into a pit and you fall in. Walk into the Wumpus and it usually runs away — but sometimes it eats you.', 'Bats grab you and drop you in a random room.', 'A missed arrow may wake the Wumpus, and it moves to a room next to it. Old smells on the map then fade out, because they might be wrong.', (o.level || 'normal') === 'easy' ? 'On Easy, arrows fly past teammates safely.' : 'Arrows hit anyone in their path — including teammates!']],
        ['Knocked out', [o.revive === 'off' ? 'Revive is off: a knocked-out player is out for the rest of the game, but can still help with marks and advice.' : 'Revive is on: a knocked-out player comes back at the cave entrance 🚪 after the team makes a few more moves.', 'The team loses if everyone is knocked out at the same time, or the arrows run out.']],
        ['Levels', ['Easy: 1 pit, 1 bat swarm, 8 arrows; the Wumpus always runs away when bumped. Normal: the classic game — 2 pits, 2 bat swarms, 5 arrows. Hard: like Normal, but the Wumpus also wanders every few moves.']],
      ];
      case 'boggle': return [
        ['Goal', ['Find more (and longer) words than everyone else. Everyone plays at the same time.']],
        ['Finding words', [`Chain letters that touch — up, down, sideways or diagonally. Each die can be used only once in a word. Words need at least ${(o.size || 4) === 5 ? 4 : 3} letters.`, 'Type a word and press Enter, or tap the dice in order and tap the last one again to send it. As you type, the letters light up on the board.', '“Qu” is one die. Plurals and other forms count (the dictionary is the same one Scrabble uses), but names don’t.']],
        ['Points', ['3–4 letters: 1 · 5 letters: 2 · 6 letters: 3 · 7 letters: 5 · 8 or more: 11', (o.dupes === 'keep') ? 'Every word you find scores, even if someone else found it too.' : 'Classic rule: a word that more than one player found scores for nobody — so go for the words others will miss.']],
        ['Each round', [`The round ends when the ${Math.round((o.seconds || 180) / 60)}-minute timer runs out, or when everyone presses “I’m done”. Then everyone sees all the words, plus some that nobody found. Press the button to shake the dice for the next round.`, `After ${o.rounds || 3} round${(o.rounds || 3) > 1 ? 's' : ''}, the most points wins.`]],
      ];
      case 'taboo': return [
        ['Goal', ['Get your team to say the word on the card — without saying any of the taboo words. The team with more points at the end wins.']],
        ['Teams', ['After the host presses Start, set up two teams (anyone can move players, or press Shuffle). Each team needs at least 2 people.']],
        ['Your turn to give clues', [`Press Start my turn. You get ${o.seconds || 60} seconds.`, 'Give clues out loud (voice chat). You can’t say the word, part of it, or any of the 5 taboo words. No “sounds like”, no spelling, no pointing.', 'Tap ✅ Got it when your team says it, or ⏭️ Skip to pass.']],
        ['Guessing', ['Shout out guesses in voice chat, or type them in the box — typed guesses are checked automatically.']],
        ['The other team', ['You can see the card too. If the clue-giver says a taboo word, tap 🚨 Buzz — the card is thrown out and your team gets a point.']],
        ['Points', ['Got it: +1 for the clue team. Buzz: +1 for the other team.', o.skips === 'cost' ? 'Skip: +1 for the other team.' : 'Skips are free.']],
      ];
      case 'spite': return [
        ['Goal', [`Be the first to get rid of your pay-off pile (${o.payoff || 20} cards). Only its top card is face up.`]],
        ['The middle', ['Up to 4 building piles everyone shares. A pile starts with an Ace and goes up one at a time — 2, 3, 4 … to the Queen. Suits don’t matter.', 'A pile that reaches the Queen is cleared away. Kings are wild: they count as whatever the pile needs.']],
        ['Your turn', ['You start with 5 cards in your hand (you draw back up to 5 each turn).', 'Tap a card — from your hand, the top of your pay-off pile, or the top of one of your 4 discard piles — then tap a glowing building pile. Play as many as you like.', 'Use up all 5 hand cards and you draw 5 more.', 'End your turn by tapping a card in your hand and then one of your discard piles.']],
        ['Tips', ['Your pay-off card is what matters — use your hand and discard piles to build up to it.', 'Watch the other players’ pay-off cards and try not to set them up.', 'Save Kings for when they get your pay-off card out.', 'Stack discard piles high to low so they play out in order.']],
      ];
      case 'holdem': return [
        ['Goal', [o.mode === 'rebuy' ? 'Win chips! Run out and you buy back in at the next hand. When the host ends the game, whoever is furthest ahead wins.' : 'Win all the chips. Run out and you’re out; the last player with chips wins.', 'Pretend chips only.']],
        ['A hand', ['Everyone gets 2 cards only they can see. The dealer button (D) moves one seat each hand, and the next two players put in the small and big blinds (SB, BB).', 'Betting goes around the table. Then 3 shared cards (the flop), more betting, 1 more card (the turn), betting, 1 last card (the river), and a final round of betting.', 'Your hand is the best 5 cards out of your 2 and the 5 shared cards.']],
        ['On your turn', ['Fold: give up this hand. Check: pass, if nobody has bet. Call: match the bet. Bet / Raise: put in more — use the slider or the ½ pot / Pot / All-in buttons.', 'A raise has to be at least as big as the last bet or raise, unless you go all-in.', 'If you go all-in you can only win as much as you put in from each player; the rest goes to a side pot.']],
        ['Hands, best to worst', ['Royal flush · Straight flush · Four of a kind · Full house · Flush · Straight · Three of a kind · Two pair · Pair · High card', 'Tap 📋 Hand rankings during the game for a cheat sheet with examples. It marks the hand you have right now.']],
        o.odds !== 'off' ? ['Win chances', ['During each hand you see what you have and your chance of winning right now. It’s worked out by dealing the rest of the cards thousands of times against the players still in, without knowing their cards — so it’s a guide, not a promise. Nobody else sees yours.']] : null,
        o.blindsUp ? ['Blinds', [`The blinds go up every ${o.blindsUp} hands, so the game keeps moving.`]] : null,
      ].filter(Boolean);
      case 'chess': return [
        ['Goal', ['Checkmate the other king: put it in check (under attack) so it has no way to escape.']],
        ['Moving', ['Tap one of your pieces — dots show where it can go — then tap a square. Tap the piece again to put it back.', 'White moves first. The last move is highlighted, and a king in check glows red.', 'Only legal moves are shown, so you can’t accidentally leave your king in check.']],
        ['The pieces', ['♙ Pawn: one square forward (two on its first move), captures diagonally. Reach the far side and it becomes a queen (or another piece you pick).', '♘ Knight: an L shape, and it can jump over pieces. ♗ Bishop: diagonally. ♖ Rook: straight lines. ♕ Queen: any straight line or diagonal. ♔ King: one square any way.']],
        ['Special moves', ['Castling: move the king two squares toward a rook and the rook hops over — only if neither has moved, nothing is between them, and the king isn’t in, through, or into check.', 'En passant: if a pawn moves two squares and lands beside your pawn, your pawn can capture it as if it had moved one — but only right away.']],
        o.undo === 'off' ? ['Undo', ['Undo is turned off for this game.']] : ['Undo', ['Press ↩️ Undo to take back your last move. If your opponent already replied, both moves go back so it’s your turn again.', 'Against a bot it happens right away. Against a person, they’re asked first.']],
        ['Draws', ['Stalemate (the player to move has no legal move but isn’t in check), not enough pieces to checkmate, the same position three times, or 50 moves each with no capture or pawn move. You can also offer a draw.']],
        ['Correspondence', ['Pick “Correspondence” in the lobby to play over days instead of all at once. Take your turn whenever you like, then close the page — the game is saved.', 'The home page lists “Your games” and shows 📬 Your turn! when it’s your move. Bots still take their turns while nobody is on the page.', 'The host can set a time limit for each move (1 day, 3 days or 1 week). Run out of time and you lose the game.']],
      ];
      case 'mancala': return [
        ['Goal', ['Have the most seeds in your store (the big pit on your right) when the game ends.']],
        ['The board', [`Each player has the 6 pits on their side (yours are along the bottom) and a store. Every pit starts with ${o.seeds || 4} seeds.`]],
        ['Your turn', ['Tap one of your pits that has seeds to pick them all up. Then sow them yourself: tap the glowing pit to drop one seed, and keep going — counterclockwise (to the right along your side, then around).', 'You drop seeds into your own store, but you skip your opponent’s store.', '⏩ Finish for me drops the rest. Tick “Quick sow” to have every move sown for you. Before you drop a seed, ↩️ Put them back lets you choose a different pit.']],
        ['Extra turn', ['If your last seed lands in your store, take another turn!']],
        ['Capture', ['If your last seed lands in one of YOUR empty pits, and the pit straight across has seeds, you capture them all — plus your last seed. The two pits glow red: tap them to sweep the seeds into your store.']],
        o.preview === 'on' ? ['Move preview', ['The host turned on the preview: point at one of your pits (on a phone, tap it once) to see where the last seed would land — and whether it earns a free turn or a capture. Tap again to pick it up.']] : null,
        ['Game over', ['When either player’s six pits are all empty, the game ends. The other player adds whatever is left on their side to their store. Most seeds wins.']],
      ];
      case 'mexicantrain': return [
        ['Goal', [`Have the fewest dots left in your hand at the end of each round. After ${o.rounds || 13} rounds, the lowest total wins.`]],
        ['Setup', ['Each round starts from an engine double in the middle: 12-12 first, then 11-11, and so on.', 'Everyone has their own train, and there’s one shared Mexican Train. They all start from the engine’s number.']],
        ['Your turn', ['Tap a tile that fits (they glow), then tap the train to put it on. If it only fits one place, it goes there right away.', 'You can play on your own train, the Mexican Train, or anyone’s train that has a 🚂 marker (it’s open).', 'Can’t play? Press Draw. If the new tile fits you can play it; otherwise press Pass — and your train gets a 🚂 marker until you play on it again.']],
        ['Doubles', ['Play a double and you go again.', 'A double has to be covered before anyone plays anywhere else. If you can’t cover it, draw; if you still can’t, pass and the next player has to try.']],
        ['End of a round', ['The round ends when someone plays their last tile, or nobody can play and the boneyard is empty.', 'Everyone adds the dots left in their hand to their score (0-0 counts 0).']],
      ];
      case 'president': return [
        ['Goal', [`Get rid of all your cards before everyone else. Points each hand by finishing place; first to ${o.target || 20} wins.`]],
        ['Card order', ['2 is lowest, then 3, 4 … Queen, King, and Ace is highest. Suits don’t matter.']],
        ['Your turn', ['Tap cards of the same number to pick them, then press Play — a single, a pair, three or four of a kind.', 'You must play the same number of cards as the pile, and they must be higher.', 'Or press Pass — but then you’re out until the pile is cleared.', 'When everyone else has passed, the last person who played clears the pile and leads anything they like.']],
        ['Titles', ['First out is President, then Vice-President. Last out is the Scum, second-to-last the Vice-Scum (Vice titles need 4+ players). Everyone else is a Citizen.']],
        ['Swapping', ['At the start of the next hand the Scum hands the President their 2 best cards, and the President gives back any 2 cards they choose.', 'With 4+ players the Vice-Scum gives the Vice-President their best card and gets back 1.', 'The 2♣ leads the first hand; after that the Scum leads.']],
        ['Points', ['Each hand: 1st gets (players − 1) points, 2nd one less, … the Scum gets 0.']],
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
        ['Scoring', ['Make your team’s bid: 10 points per trick bid, +1 for each extra trick.', 'Miss it: lose 10 points per trick bid.', o.ten200 === 'on' ? '10 for 200 (house rule): if your team bids 10 or more together, making it scores 200 (plus bags) and missing it loses 200.' : null, 'Extra tricks are “bags” — every 10 bags costs 100 points.', 'A team that drops to −200 loses.'].filter(Boolean)],
      ];
      case 'ohhell': return [
        ['Goal', ['Bid exactly how many tricks you’ll take each hand — no more, no less.']],
        ['Each hand', ['The number of cards changes every hand.', 'The card turned up shows the trump suit — trump beats every other suit.', 'Everyone bids. The dealer bids last and can’t make the bids add up to the number of cards.']],
        ['Playing', ['Follow the suit that was led if you can. Highest trump wins, otherwise the highest card of the suit led.']],
        ['Scoring', ['1 point for every trick you take, plus 10 if you take exactly what you bid.']],
      ];
      case 'jacktionary': return [
        ['Goal', ['Score the most points by building words on the board, crossword-style.']],
        ['Your turn', ['Tap a tile on your rack, then tap a square to put it there. Tap a tile on the board to take it back.', 'Put all your tiles in one straight line, across or down. They must connect to the tiles already on the board, and every group of 2+ letters they touch must be a word.', 'The first word must cover the center ★.', 'The score shows before you press Play. Then you draw back up to 7 tiles.', 'Instead of playing you can Exchange tiles (while 7+ are left in the bag) or Pass.']],
        ['Scoring', ['Each letter shows its points. Blank tiles can be any letter but score 0.', 'Colored squares: 2L / 3L = double / triple that letter. 2W / 3W (and the ★) = double / triple the whole word. They only count the turn a tile is placed on them.', 'Every word you make or add to scores — words that cross count too.', 'Use all 7 tiles in one turn: 🎉 BINGO! +50.']],
        [o.check === 'challenge' ? 'Challenges' : 'Word checking', o.check === 'challenge'
          ? ['Any word can be played. If you think one isn\'t real, tap Challenge before the next player moves.', 'If it\'s not in the dictionary, the tiles come off the board and score nothing.', 'If it is a real word, the challenger loses their next turn.']
          : ['Words are checked against the dictionary as you play, so a made-up word can\'t be played. The preview tells you before you press Play.']],
        o.timer ? ['Turn timer', [`Each turn has ${o.timer / 60} minute${o.timer === 60 ? '' : 's'}. When time runs out, the turn passes.`]] : null,
        ['Ending', [`When the bag is empty and someone uses their last tile, the game ends${o.check === 'challenge' ? ' — after everyone else has had a minute (or the turn timer) to challenge that last word or tap Looks good' : ''}.`, 'They get the points of everyone else\'s leftover tiles, and everyone else loses theirs.', 'The game also ends after a long stretch of turns where nobody scores.']],
      ].filter(Boolean);
      case 'rummy': return [
        ['Goal', ['Be the first to get rid of all your cards.']],
        ['Your turn', ['1. Draw: tap the deck, or tap the top discard to take it.', '2. Lay down sets (optional): tap cards to select them, then press Lay down set. To add cards to a set already on the table, select them and tap that set.', '3. Discard: select one card and press Discard selected.']],
        ['Sets', ['A set is 3 or more cards that go together, either:', 'Same number: 3 or 4 cards of the same number (7♠ 7♥ 7♦), or', 'In a row: 3 or more in a row in the same suit (4♥ 5♥ 6♥).', 'Aces can be low (A-2-3) or high (Q-K-A).']],
        o.callRummy ? ['Calling Rummy!', ['If someone discards a card that could have gone on a set on the table, a red Rummy! button appears for everyone else.', 'Tap it first and the card goes onto that set, so the next player can’t pick it up.', 'You have until the next player draws.']] : null,
        ['Scoring', [`Going out scores the cards left in everyone else’s hands: Ace 1, J/Q/K 10, others their number. ${o.length === 'tally' ? 'We just count who wins each hand.' : `First to ${o.length || 100} wins.`}`]],
      ].filter(Boolean);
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
        sections.filter(Boolean).map(([head, items]) => h('section', { class: 'rules-section' },
          h('h3', null, head),
          h('ul', null, items.map((t) => h('li', null, t))))),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn primary big', onclick: close }, 'Got it'))));
    $('rulesHost').replaceChildren(modal);
  }
  function closeRules() { $('rulesHost').replaceChildren(); }

  // ---------- Rummy ----------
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

  function rumHand(cards, { selectable, picked }) {
    const mk = (c) => {
      const id = cid(c);
      const sel = rumSel.has(id);
      return cardEl(c, {
        cls: `${selectable ? 'ok' : ''} ${sel ? 'picked' : ''} ${picked === id ? 'received' : ''}`,
        onclick: selectable ? () => { if (sel) rumSel.delete(id); else rumSel.add(id); render(); } : undefined,
      });
    };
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
        title: canLay ? 'Add your selected card(s) to this set' : '',
        onclick: canLay ? () => act({ type: 'layoff', cards: [...rumSel], meld: m.id }) : undefined,
      }, h('div', { class: 'rum-meld-cards' }, m.cards.map((c) => cardEl(c, { small: true }))),
      h('span', { class: 'rum-meld-owner', style: { color: player(m.owner).color } }, nameOf(m.owner))))
        : h('div', { class: 'wait-note' }, 'No sets on the table yet.'));

    let msg;
    if (g.phase === 'draw') msg = g.myTurn ? 'Your turn — draw from the deck or take the discard.' : `${nameOf(g.current)} is drawing…`;
    else if (g.phase === 'play') msg = g.myTurn ? 'Select cards to lay down a set, or tap a set on the table to add to it. Then discard one card.' : `${nameOf(g.current)} is playing…`;
    const log = h('div', { class: 'uno-log' }, g.log.slice(-3).map((l, i, arr) => h('div', { class: i === arr.length - 1 ? 'latest' : '' }, l)));

    let controls = null;
    if (myPlay) {
      controls = h('div', { class: 'uno-controls rum-controls' },
        h('button', { class: 'btn primary', disabled: rumSel.size < 3, onclick: () => act({ type: 'meld', cards: [...rumSel] }) }, `Lay down set (${rumSel.size})`),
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

    let callBar = null;
    if (g.callable) {
      const fromName = nameOf(g.callable.from);
      callBar = g.canCallRummy
        ? h('div', { class: 'call-rummy' },
          h('span', null, `${fromName === 'You' ? 'Your' : `${fromName}'s`} discard fits a set!`),
          h('button', { class: 'btn uno-btn urgent', onclick: () => act({ type: 'callRummy' }) }, 'Rummy!'))
        : h('div', { class: 'call-rummy quiet' }, 'Your discard fits a set — someone could call Rummy!');
    }
    const table = h('div', { class: 'table' }, seats, piles(g, g.myTurn && g.phase === 'draw'), callBar, meldArea,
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

  // Host-only button on end-of-hand screens: stop here instead of dealing again.
  function endGameBtn() {
    if (!room || room.hostId !== me) return null;
    return h('button', {
      class: 'btn danger',
      onclick: () => { if (confirm('End this game for everyone and go back to the lobby?')) send('endGame'); },
    }, 'End game');
  }

  function nextOrLobby(g, label) {
    if (g.finished) {
      return room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby')
        : h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name}…`);
    }
    return [
      h('span', { class: 'wait-note', style: { marginRight: 'auto' } }, 'Anyone can deal.'),
      h('button', { class: 'btn', onclick: () => { showScores = true; render(); } }, 'Full scoreboard'),
      endGameBtn(),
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
            endGameBtn(),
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

  // ---------- Pictionary ----------
  const PC_W = 1000;
  const PC_H = 700;
  const PC_COLORS = ['#222222', '#7a7a7a', '#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa', '#ec407a', '#795548', '#00acc1', '#ffffff'];
  const PC_SIZES = [4, 10, 24];
  let pcCanvas = null;
  let pcCtx = null;
  let pcStrokes = [];
  let pcDrawId = -1;
  let pcVersion = -1;
  let pcSyncing = false;
  let pcColor = '#222222';
  let pcSize = 10;
  let pcCur = null; // the stroke being drawn by me
  let pcBuf = [];
  let pcInput = null;
  let pcCanDraw = false;
  let pcAwardOpen = false;

  function pcClearCanvas() {
    pcCtx.fillStyle = '#ffffff';
    pcCtx.fillRect(0, 0, PC_W, PC_H);
  }
  function pcLine(c, w, pts, fromX, fromY) {
    const ctx = pcCtx;
    ctx.strokeStyle = c; ctx.fillStyle = c; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    let sx = fromX; let sy = fromY;
    if (sx == null) { sx = pts[0]; sy = pts[1]; }
    ctx.moveTo(sx, sy);
    for (let i = 0; i + 1 < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    if (fromX == null && pts.length === 2) { ctx.arc(pts[0], pts[1], w / 2, 0, Math.PI * 2); ctx.fill(); }
    else ctx.stroke();
  }
  function pcRedraw() {
    if (!pcCtx) return;
    pcClearCanvas();
    for (const st of pcStrokes) pcLine(st.c, st.w, st.pts);
  }
  function pcAddSeg(seg) {
    const last = pcStrokes[pcStrokes.length - 1];
    if (last && last.id === seg.id) {
      const lx = last.pts[last.pts.length - 2]; const ly = last.pts[last.pts.length - 1];
      last.pts.push(...seg.pts);
      pcLine(last.c, last.w, seg.pts, lx, ly);
    } else {
      pcStrokes.push({ id: seg.id, c: seg.c, w: seg.w, pts: [...seg.pts] });
      pcLine(seg.c, seg.w, seg.pts);
    }
  }
  socket.on('draw:seg', (seg) => {
    if (!game || game.type !== 'pictionary' || !seg || seg.drawId !== pcDrawId || pcSyncing) return;
    pcAddSeg(seg);
  });
  function pcSync(drawId, version) {
    pcSyncing = true;
    socket.emit('draw:sync', {}, (res) => {
      pcSyncing = false;
      if (!res || !res.ok) return;
      pcDrawId = res.drawId; pcVersion = res.version;
      pcStrokes = res.strokes.map((x) => ({ ...x, pts: [...x.pts] }));
      pcRedraw();
    });
    pcDrawId = drawId; pcVersion = version;
  }
  function pcFlush() {
    if (!pcCur || !pcBuf.length) return;
    socket.emit('draw:seg', { id: pcCur.id, c: pcCur.c, w: pcCur.w, pts: pcBuf });
    pcBuf = [];
  }
  setInterval(pcFlush, 50);
  function pcPoint(e) {
    const r = pcCanvas.getBoundingClientRect();
    return [Math.round(((e.clientX - r.left) / r.width) * PC_W), Math.round(((e.clientY - r.top) / r.height) * PC_H)];
  }
  function pcSetup() {
    pcCanvas = h('canvas', { class: 'pc-canvas', width: PC_W, height: PC_H });
    pcCanvas.width = PC_W; pcCanvas.height = PC_H;
    pcCtx = pcCanvas.getContext('2d');
    pcClearCanvas();
    pcCanvas.addEventListener('pointerdown', (e) => {
      if (!pcCanDraw) return;
      e.preventDefault();
      pcCanvas.setPointerCapture(e.pointerId);
      const [x, y] = pcPoint(e);
      pcCur = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), c: pcColor, w: pcSize, pts: [x, y] };
      pcStrokes.push(pcCur);
      pcLine(pcCur.c, pcCur.w, [x, y]);
      pcBuf = [x, y];
    });
    pcCanvas.addEventListener('pointermove', (e) => {
      if (!pcCur || !pcCanDraw) return;
      e.preventDefault();
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of evs.length ? evs : [e]) {
        const [x, y] = pcPoint(ev);
        const lx = pcCur.pts[pcCur.pts.length - 2]; const ly = pcCur.pts[pcCur.pts.length - 1];
        if (Math.abs(x - lx) + Math.abs(y - ly) < 2) continue;
        pcCur.pts.push(x, y);
        pcLine(pcCur.c, pcCur.w, [x, y], lx, ly);
        pcBuf.push(x, y);
      }
    });
    const end = () => { if (pcCur) { pcFlush(); pcCur = null; } };
    pcCanvas.addEventListener('pointerup', end);
    pcCanvas.addEventListener('pointercancel', end);
  }

  function renderPictionary() {
    const g = game;
    if (!pcCanvas) pcSetup();
    if (g.drawId !== pcDrawId || g.strokeVersion !== pcVersion) {
      if (g.drawId !== pcDrawId) { pcStrokes = []; pcRedraw(); }
      pcSync(g.drawId, g.strokeVersion);
    }
    pcCanDraw = g.amDrawer && g.phase === 'drawing';
    const hadFocus = pcInput && document.activeElement === pcInput;
    const teams = g.opts.mode === 'teams';
    const T = (t) => TB_TEAM[t];
    const drawerName = g.drawer === me ? 'You' : nameOf(g.drawer);

    const info = h('div', { class: 'oh-info' },
      g.phase !== 'teams' ? h('div', { class: 'info-pill' }, 'Drawing', h('b', null, `${Math.min(g.turnsPlayed + 1, g.totalTurns)}/${g.totalTurns}`)) : null,
      g.timeLeftMs != null ? h('div', { class: 'info-pill jk-timer', 'data-end': String(stateAt + g.timeLeftMs) }, '⏱', h('b', null, jkClock(stateAt + g.timeLeftMs))) : null,
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } }, hostBar()));

    // Scores
    let scoreBar;
    if (teams) {
      scoreBar = h('div', { class: 'tb-scores' }, ['A', 'B'].map((t) => h('div', { class: `tb-team ${g.turnTeam === t && g.phase !== 'teams' ? 'up' : ''}`, style: { borderColor: T(t).color } },
        h('div', { class: 'tb-team-name', style: { color: T(t).color } }, `${T(t).emoji} ${T(t).name} team`, g.phase !== 'teams' ? h('b', { class: 'pc-tscore' }, ` ${g.teamScores[t]}`) : null),
        h('div', { class: 'tb-members' }, g.teams[t].map((id) => h('span', { class: `tb-member ${g.drawer === id && g.phase !== 'teams' ? 'giver' : ''}` },
          id === me ? 'You' : nameOf(id),
          g.phase === 'teams' ? h('button', { class: 'tb-move', title: 'Move to the other team', onclick: () => act({ type: 'switch', pid: id }) }, '⇄') : null))))));
    } else {
      scoreBar = h('div', { class: 'bd-scores' }, [...g.order].sort((a, b) => g.scores[b] - g.scores[a]).map((id) => h('div', { class: `bd-score ${g.correct.includes(id) ? 'done' : ''} ${g.drawer === id ? 'pc-drawing' : ''}` },
        h('span', { class: 'dot', style: { background: player(id).color } }), id === me ? 'You' : nameOf(id), h('b', null, String(g.scores[id])),
        g.drawer === id && g.phase !== 'reveal' ? h('span', null, '✏️') : g.correct.includes(id) ? h('span', null, '✅') : null)));
    }

    if (g.phase === 'teams') {
      const box = h('div', { class: 'tb-center' },
        h('h3', null, 'Set up the teams'),
        h('p', { class: 'wait-note' }, 'Tap ⇄ to move someone to the other team. Each team needs at least 2 people. Anyone can do this.'),
        h('div', { class: 'bid-buttons' },
          h('button', { class: 'btn', onclick: () => act({ type: 'shuffle' }) }, '🔀 Shuffle teams'),
          h('button', { class: 'btn primary', disabled: g.teams.A.length < 2 || g.teams.B.length < 2, onclick: () => act({ type: 'begin' }) }, 'Teams are ready ▶')));
      return h('div', { class: 'oh' }, info, h('div', { class: 'table tb-table' }, scoreBar, box));
    }

    // Word bar
    let wordBar;
    if (g.phase === 'choosing') wordBar = h('div', { class: 'pc-word' }, g.amDrawer ? 'Pick a word to draw:' : `${drawerName} is picking a word…`);
    else if (g.phase === 'drawing') {
      if (g.amDrawer) wordBar = h('div', { class: 'pc-word' }, 'Draw: ', h('b', null, g.word));
      else if (g.word) wordBar = h('div', { class: 'pc-word got' }, '✅ You got it: ', h('b', null, g.word));
      else wordBar = h('div', { class: 'pc-word' }, `${drawerName} is drawing${teams && g.myTeam !== g.turnTeam ? ' (the other team is guessing)' : ''}: `, h('span', { class: 'pc-blanks' }, (g.blanks || []).map((ch) => (ch === ' ' ? ' ' : ch)).join(' ')));
    } else wordBar = h('div', { class: 'pc-word' }, 'The word was ', h('b', null, g.word));

    // The board + tools
    const boardWrap = h('div', { class: `pc-board ${pcCanDraw ? 'drawing' : ''}` }, pcCanvas);
    if (g.phase === 'choosing') {
      boardWrap.appendChild(h('div', { class: 'pc-cover' }, g.amDrawer
        ? h('div', { class: 'pc-choices' }, g.choices.map((w) => h('button', { class: 'btn primary big', onclick: () => act({ type: 'choose', word: w }) }, w)))
        : h('div', { class: 'pc-wait' }, `✏️ ${drawerName} is picking a word…`)));
    }
    let tools = null;
    if (pcCanDraw) {
      tools = h('div', { class: 'pc-tools' },
        h('div', { class: 'pc-colors' }, PC_COLORS.map((c) => h('button', { class: `pc-color ${pcColor === c ? 'on' : ''} ${c === '#ffffff' ? 'eraser' : ''}`, style: { background: c }, title: c === '#ffffff' ? 'Eraser' : 'Color', onclick: () => { pcColor = c; render(); } }, c === '#ffffff' ? '🧽' : ''))),
        h('div', { class: 'pc-sizes' }, PC_SIZES.map((sz) => h('button', { class: `pc-size ${pcSize === sz ? 'on' : ''}`, onclick: () => { pcSize = sz; render(); }, title: `Brush ${sz}` }, h('span', { style: { width: `${Math.max(4, sz / 1.4)}px`, height: `${Math.max(4, sz / 1.4)}px`, background: pcColor === '#ffffff' ? '#999' : pcColor } })))),
        h('div', { class: 'pc-actions' },
          h('button', { class: `btn small good ${pcAwardOpen ? 'on' : ''}`, onclick: () => { pcAwardOpen = !pcAwardOpen; render(); } }, '🗣️ Someone said it!'),
          h('button', { class: 'btn small quiet', onclick: () => act({ type: 'undo' }) }, '↶ Undo'),
          h('button', { class: 'btn small quiet', onclick: () => act({ type: 'clear' }) }, '🗑️ Clear'),
          h('button', { class: 'btn small danger', onclick: () => act({ type: 'giveup' }) }, 'Give up')));
    }

    // The drawer gives credit for an answer said out loud
    let awardBox = null;
    if (pcCanDraw && pcAwardOpen) {
      const left = g.guessers.filter((id) => !g.correct.includes(id));
      awardBox = h('div', { class: 'pc-award' },
        h('div', { class: 'bd-label' }, left.length ? 'Who said it? Tap their name:' : 'Everyone has already got it!'),
        h('div', { class: 'pc-award-names' }, left.map((id) => h('button', { class: 'btn good', onclick: () => { pcAwardOpen = false; act({ type: 'award', pid: id }); } },
          h('span', { class: 'dot', style: { background: player(id).color } }), ` ${nameOf(id)}`))),
        h('button', { class: 'btn small quiet', onclick: () => { pcAwardOpen = false; render(); } }, 'Cancel'));
    }
    if (!pcCanDraw) pcAwardOpen = false;

    // Guessing
    let guessBox = null;
    if (g.canGuess) {
      if (!pcInput) {
        pcInput = h('input', { class: 'tb-guess', type: 'text', maxlength: 40, placeholder: 'Type a guess and press Enter', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
        pcInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && pcInput.value.trim()) { act({ type: 'guess', text: pcInput.value.trim() }); pcInput.value = ''; } });
      }
      guessBox = h('div', { class: 'tb-guess-row' }, pcInput,
        h('button', { class: 'btn primary', onclick: () => { if (pcInput.value.trim()) { act({ type: 'guess', text: pcInput.value.trim() }); pcInput.value = ''; pcInput.focus(); } } }, 'Guess'));
    }
    const feed = g.guesses.length && g.phase === 'drawing' ? h('div', { class: 'pc-feed' }, g.guesses.slice(-8).map((x) => {
      if (x.right) return h('span', { class: 'tb-g right' }, `${x.pid === me ? 'You' : nameOf(x.pid)} ${x.said ? 'said' : 'guessed'} it! ✅`);
      if (x.close) return h('span', { class: 'tb-g close' }, `“${x.text}” is so close! 🔥`);
      return h('span', { class: 'tb-g' }, `${x.pid === me ? 'You' : nameOf(x.pid)}: ${x.text}`);
    })) : null;

    let reveal = null;
    if (g.phase === 'reveal') {
      const last = g.history[g.history.length - 1];
      reveal = h('div', { class: 'tb-center' },
        h('div', { class: 'pc-reveal' }, last.correct.length
          ? `${last.correct.map((id) => (id === me ? 'You' : nameOf(id))).join(', ')} guessed it!`
          : 'Nobody guessed it this time.'),
        h('div', { class: 'bid-buttons' }, h('button', { class: 'btn primary big', onclick: () => act({ type: 'next' }) }, g.turnsPlayed + 1 >= g.totalTurns ? 'See the final scores ▶' : 'Next drawing ▶')));
    }
    const logBox = g.log.length ? h('div', { class: 'pres-log' }, g.log.slice(-2).map((l) => h('div', null, l))) : null;

    const table = h('div', { class: 'table pc-table' }, scoreBar, wordBar, boardWrap, tools, awardBox, guessBox, feed, reveal, logBox);
    const wrap = h('div', { class: 'oh' }, info, table);
    if (g.finished) {
      let title; let rows;
      if (teams) {
        const w = g.winners || [];
        title = g.aborted ? 'Game ended' : w.length > 1 ? 'It’s a tie!' : `${T(w[0]).emoji} The ${T(w[0]).name} team wins! 🎉`;
        rows = h('p', { class: 'tb-final' }, `${T('A').emoji} ${g.teamScores.A}  —  ${g.teamScores.B} ${T('B').emoji}`);
      } else {
        const names = (g.winners || []).map(nameOf);
        title = g.aborted ? 'Game ended' : names.length > 1 ? `Tie! ${names.join(' & ')} win` : g.winners[0] === me ? 'You win! 🎉' : `${names[0]} wins!`;
        rows = h('table', { class: 'simple' }, h('tbody', null, [...g.order].sort((a, b) => g.scores[b] - g.scores[a]).map((id, i) => h('tr', null, h('td', null, `${i + 1}.`), h('td', null, nameOf(id)), h('td', null, h('b', null, String(g.scores[id])))))));
      }
      wrap.appendChild(h('div', { class: 'overlay' }, h('div', { class: 'modal' },
        h('div', { class: 'winner-box' }, h('div', { class: 'trophy' }, '🏆'), h('h2', null, title)), rows,
        h('div', { class: 'modal-actions' }, room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name}…`)))));
    }
    if (hadFocus) setTimeout(() => { if (pcInput && document.body.contains(pcInput)) pcInput.focus(); }, 0);
    return wrap;
  }

  // ---------- Balderdash ----------
  let bdInput = null;
  let bdEditing = false;
  let bdRoundSeen = '';
  function renderBalderdash() {
    const g = game;
    const iPlay = g.order.includes(me);
    const hadFocus = bdInput && document.activeElement === bdInput;
    const bdKey = `${room.code}:${g.round}:${g.word}`;
    if (bdKey !== bdRoundSeen) { bdRoundSeen = bdKey; bdEditing = false; if (bdInput) bdInput.value = ''; }
    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, 'Word', h('b', null, `${g.round}/${g.opts.rounds}`)),
      g.timeLeftMs != null ? h('div', { class: 'info-pill jk-timer', 'data-end': String(stateAt + g.timeLeftMs) }, '⏱', h('b', null, jkClock(stateAt + g.timeLeftMs))) : null,
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } }, hostBar()));

    const done = g.phase === 'writing' ? g.written : g.phase === 'voting' ? g.voted : [];
    const scores = h('div', { class: 'bd-scores' }, g.order.map((id) => h('div', { class: `bd-score ${done.includes(id) ? 'done' : ''}` },
      h('span', { class: 'dot', style: { background: player(id).color } }), id === me ? 'You' : nameOf(id),
      h('b', null, String(g.scores[id])),
      g.phase === 'reveal' && g.points[id] ? h('span', { class: 'bd-plus' }, `+${g.points[id]}`) : null,
      (g.phase === 'writing' || g.phase === 'voting') ? h('span', { class: 'bd-check' }, done.includes(id) ? '✓' : '…') : null)));

    const wordCard = h('div', { class: 'bd-word' }, g.word);
    let body;
    if (g.phase === 'writing') {
      if (!bdInput) {
        bdInput = h('textarea', { class: 'bd-input', maxlength: 160, rows: 3, placeholder: 'Write a definition that sounds real… e.g. “A small wooden tool used for…”' });
        bdInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); bdSubmit(); } });
      }
      if (!iPlay) body = h('p', { class: 'wait-note' }, 'Players are writing their definitions…');
      else if (g.myFake && !bdEditing) {
        body = h('div', { class: 'bd-mine' },
          h('div', { class: 'bd-label' }, 'Your fake definition:'),
          h('div', { class: 'bd-def' }, g.myFake),
          h('button', { class: 'btn small quiet', onclick: () => { bdEditing = true; bdInput.value = g.myFake; render(); } }, '✏️ Change it'),
          h('p', { class: 'wait-note' }, `Waiting for ${g.order.filter((id) => !g.written.includes(id)).map(nameOf).join(', ')}…`));
      } else {
        body = h('div', { class: 'bd-write' },
          h('div', { class: 'bd-label' }, 'What does it mean? Make something up that sounds real:'),
          bdInput,
          h('button', { class: 'btn primary', onclick: bdSubmit }, g.myFake ? 'Save change ✓' : 'Submit ✓'));
      }
    } else if (g.phase === 'voting') {
      const canVote = g.voters.includes(me);
      body = h('div', { class: 'bd-vote' },
        h('div', { class: 'bd-label' }, canVote ? (g.myVote ? 'Your pick is highlighted — you can still change it.' : 'Which one is the REAL definition? Tap it.') : 'Players are voting…'),
        g.entries.map((e, i) => h('button', {
            class: `bd-entry ${e.mine ? 'mine' : ''} ${g.myVote === e.id ? 'picked' : ''}`,
            disabled: !canVote || e.mine,
            onclick: () => act({ type: 'vote', id: e.id }),
          },
          h('span', { class: 'bd-letter' }, String.fromCharCode(65 + i)),
          h('span', { class: 'bd-text' }, e.text),
          e.mine ? h('span', { class: 'tag' }, 'yours') : null)),
        g.myVote ? h('p', { class: 'wait-note' }, `Waiting for ${g.voters.filter((id) => !g.voted.includes(id)).map(nameOf).join(', ') || 'everyone'}…`) : null);
    } else {
      const sorted = [...g.entries].sort((a, b) => (b.real ? 1 : 0) - (a.real ? 1 : 0) || b.voters.length - a.voters.length);
      body = h('div', { class: 'bd-vote' },
        g.nailed.length ? h('div', { class: 'bd-nailed' }, `🎯 ${g.nailed.map((id) => (id === me ? 'You' : nameOf(id))).join(' & ')} wrote the real definition! +3`) : null,
        sorted.map((e) => h('div', { class: `bd-entry reveal ${e.real ? 'real' : ''}` },
          h('span', { class: 'bd-text' }, e.text),
          h('div', { class: 'bd-who' },
            e.real ? h('span', { class: 'bd-realtag' }, '✅ The real definition') : h('span', { class: 'bd-by' }, `🃏 Fake by ${e.authors.map((a) => (a === me ? 'you' : nameOf(a))).join(' & ') || 'someone who left'}`),
            e.voters.length ? h('span', { class: 'bd-voters' }, `Picked by: ${e.voters.map((v) => (v === me ? 'you' : nameOf(v))).join(', ')}`) : h('span', { class: 'bd-voters none' }, 'Nobody picked this')))),
        !g.finished ? h('div', { class: 'bid-buttons' }, h('button', { class: 'btn primary big', onclick: () => act({ type: 'next' }) }, g.round >= g.opts.rounds ? 'See the final scores ▶' : 'Next word ▶')) : null);
    }

    const table = h('div', { class: 'table bd-table' }, scores, wordCard, body);
    const wrap = h('div', { class: 'oh' }, info, table);
    if (g.finished) {
      const sortedP = [...g.order].sort((a, b) => g.scores[b] - g.scores[a]);
      const names = (g.winners || []).map(nameOf);
      const title = g.aborted ? 'Game ended' : names.length > 1 ? `Tie! ${names.join(' & ')} win` : g.winners[0] === me ? 'You win! 🎉' : `${names[0]} wins!`;
      wrap.appendChild(h('div', { class: 'overlay' }, h('div', { class: 'modal' },
        h('div', { class: 'winner-box' }, h('div', { class: 'trophy' }, '🏆'), h('h2', null, title)),
        h('table', { class: 'simple' }, h('tbody', null, sortedP.map((id, i) => h('tr', null, h('td', null, `${i + 1}.`), h('td', null, nameOf(id)), h('td', null, h('b', null, String(g.scores[id]))))))),
        h('div', { class: 'modal-actions' }, room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name}…`)))));
    }
    if (hadFocus) setTimeout(() => { if (bdInput && document.body.contains(bdInput)) bdInput.focus(); }, 0);
    return wrap;
  }
  function bdSubmit() {
    const text = bdInput ? bdInput.value.trim() : '';
    if (text.length < 3) { toast('Write a definition first.', 'error'); return; }
    bdEditing = false;
    act({ type: 'write', text });
  }

  // ---------- Taboo ----------
  const TB_TEAM = { A: { name: 'Blue', emoji: '🔵', color: '#4fc3f7' }, B: { name: 'Orange', emoji: '🟠', color: '#ff9a5c' } };
  let tbInput = null;
  function renderTaboo() {
    const g = game;
    const hadFocus = tbInput && document.activeElement === tbInput;
    const T = (t) => TB_TEAM[t];
    const scoreBar = h('div', { class: 'tb-scores' }, ['A', 'B'].map((t) => h('div', { class: `tb-team ${g.turnTeam === t && g.phase !== 'teams' ? 'up' : ''}`, style: { borderColor: T(t).color } },
      h('div', { class: 'tb-team-name', style: { color: T(t).color } }, `${T(t).emoji} ${T(t).name} team`),
      g.phase !== 'teams' ? h('div', { class: 'tb-team-score' }, String(g.scores[t])) : null,
      h('div', { class: 'tb-members' }, g.teams[t].map((id) => h('span', { class: `tb-member ${g.giver === id && g.phase !== 'teams' ? 'giver' : ''}` },
        id === me ? 'You' : nameOf(id),
        g.phase === 'teams' ? h('button', { class: 'tb-move', title: `Move to the ${T(t === 'A' ? 'B' : 'A').name} team`, onclick: () => act({ type: 'switch', pid: id }) }, '⇄') : null))))));

    const info = h('div', { class: 'oh-info' },
      g.phase !== 'teams' ? h('div', { class: 'info-pill' }, 'Turn', h('b', null, `${Math.min(g.turnsPlayed + 1, g.totalTurns)}/${g.totalTurns}`)) : null,
      g.timeLeftMs != null ? h('div', { class: 'info-pill jk-timer tb-timer', 'data-end': String(stateAt + g.timeLeftMs) }, '⏱', h('b', null, jkClock(stateAt + g.timeLeftMs))) : null,
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } }, hostBar()));

    const giverName = g.giver === me ? 'You' : nameOf(g.giver);
    let main;
    if (g.phase === 'teams') {
      main = h('div', { class: 'tb-center' },
        h('h3', null, 'Set up the teams'),
        h('p', { class: 'wait-note' }, 'Tap ⇄ to move someone to the other team. Each team needs at least 2 people. Anyone can do this.'),
        h('div', { class: 'bid-buttons' },
          h('button', { class: 'btn', onclick: () => act({ type: 'shuffle' }) }, '🔀 Shuffle teams'),
          h('button', { class: 'btn primary', disabled: g.teams.A.length < 2 || g.teams.B.length < 2, onclick: () => act({ type: 'begin' }) }, 'Teams are ready ▶')));
    } else if (g.phase === 'ready') {
      main = h('div', { class: 'tb-center' },
        h('div', { class: 'tb-up', style: { color: T(g.turnTeam).color } }, `${T(g.turnTeam).emoji} ${T(g.turnTeam).name} team’s turn`),
        h('div', { class: 'tb-who' }, g.amGiver ? 'You’re giving the clues!' : `${giverName} is giving the clues.`),
        g.amGiver
          ? h('button', { class: 'btn primary big', onclick: () => act({ type: 'start' }) }, `▶ Start my turn (${g.opts.seconds} seconds)`)
          : h('p', { class: 'wait-note' }, g.myTeam === g.turnTeam ? 'Get ready to guess!' : 'Get ready to watch for taboo words!'));
    } else if (g.phase === 'turn') {
      let body;
      if (g.card) {
        const cardBox = h('div', { class: 'tb-card' },
          h('div', { class: 'tb-word' }, g.card.word),
          h('div', { class: 'tb-taboo-label' }, 'Don’t say:'),
          h('ul', { class: 'tb-taboo' }, g.card.taboo.map((w) => h('li', null, w))));
        if (g.amGiver) {
          body = [cardBox, h('div', { class: 'bid-buttons tb-giver-btns' },
            h('button', { class: 'btn good big', onclick: () => act({ type: 'got', card: g.cardNo }) }, '✅ Got it'),
            h('button', { class: 'btn big', onclick: () => act({ type: 'skip', card: g.cardNo }) }, '⏭️ Skip'))];
        } else {
          body = [h('div', { class: 'tb-who' }, `${giverName} is giving clues — listen for taboo words!`), cardBox,
            g.myTeam ? h('button', { class: 'btn danger big tb-buzz', onclick: () => act({ type: 'buzz', card: g.cardNo }) }, '🚨 Buzz!') : null];
        }
      } else {
        if (!tbInput) {
          tbInput = h('input', { class: 'tb-guess', type: 'text', maxlength: 40, placeholder: 'Type a guess and press Enter', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
          tbInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && tbInput.value.trim()) { act({ type: 'guess', text: tbInput.value.trim() }); tbInput.value = ''; }
          });
        }
        body = [h('div', { class: 'tb-guess-head' }, `🗣️ Guess! ${giverName} is giving clues.`),
          h('div', { class: 'tb-guess-row' }, tbInput,
            h('button', { class: 'btn primary', onclick: () => { if (tbInput.value.trim()) { act({ type: 'guess', text: tbInput.value.trim() }); tbInput.value = ''; tbInput.focus(); } } }, 'Guess'))];
      }
      const feed = g.guesses.length ? h('div', { class: 'tb-feed' }, g.guesses.slice(-6).map((x) => h('span', { class: `tb-g ${x.right ? 'right' : ''}` }, `${nameOf(x.pid)}: ${x.text}${x.right ? ' ✅' : ''}`))) : null;
      main = h('div', { class: 'tb-center' }, body, feed);
    } else {
      const last = g.history[g.history.length - 1];
      main = h('div', { class: 'tb-center' },
        h('h3', null, last ? `${last.giver === me ? 'Your' : `${nameOf(last.giver)}’s`} turn is over` : 'Turn over'),
        g.phase === 'review' ? h('div', { class: 'bid-buttons' }, h('button', { class: 'btn primary big', onclick: () => act({ type: 'next' }) }, 'Next turn ▶')) : null);
    }

    // Words from this turn (or the last one)
    const res = g.phase === 'review' && g.history.length ? g.history[g.history.length - 1].results : g.results;
    const words = res.length ? h('div', { class: 'tb-results' },
      res.map((r) => h('span', { class: `tb-r ${r.result}` }, `${r.result === 'got' ? '✅' : r.result === 'buzz' ? '🚨' : '⏭️'} ${r.word}`))) : null;
    const logBox = g.log.length ? h('div', { class: 'pres-log' }, g.log.slice(-2).map((l) => h('div', null, l))) : null;

    const table = h('div', { class: 'table tb-table' }, scoreBar, main, words, logBox);
    const wrap = h('div', { class: 'oh' }, info, table);
    if (g.finished) {
      const w = g.winners || [];
      const title = g.aborted ? 'Game ended' : w.length > 1 ? 'It’s a tie!' : `${T(w[0]).emoji} The ${T(w[0]).name} team wins! 🎉`;
      wrap.appendChild(h('div', { class: 'overlay' }, h('div', { class: 'modal' },
        h('div', { class: 'winner-box' }, h('div', { class: 'trophy' }, '🏆'), h('h2', null, title)),
        h('p', { class: 'tb-final' }, `${T('A').emoji} ${g.scores.A}  —  ${g.scores.B} ${T('B').emoji}`),
        h('div', { class: 'modal-actions' }, room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name}…`)))));
    }
    if (hadFocus) setTimeout(() => { if (tbInput && document.body.contains(tbInput)) tbInput.focus(); }, 0);
    return wrap;
  }

  // ---------- Spite and Malice ----------
  let spSel = null; // { type: 'hand'|'payoff'|'discard', id?, pile? }
  let spKey = '';
  const SP_NAME = (n) => ({ 1: 'Ace', 11: 'Jack', 12: 'Queen' }[n] || String(n));
  function renderSpite() {
    const g = game;
    const iPlay = g.order.includes(me);
    const key = `${g.current}:${(g.myHand || []).map((c) => c.id).join(',')}:${g.payoffCount[me]}:${JSON.stringify(g.center.map((p) => p && p.count))}`;
    if (key !== spKey) { spSel = null; spKey = key; }
    const valueOf = (c) => (c.r === 14 ? 1 : c.r);
    const wild = (c) => c.r === 13;
    let selCard = null;
    if (spSel && g.myTurn) {
      if (spSel.type === 'hand') selCard = g.myHand.find((c) => c.id === spSel.id) || null;
      else if (spSel.type === 'payoff') selCard = g.payoffTop[me];
      else { const p = g.discards[me][spSel.pile]; selCard = p[p.length - 1] || null; }
    }
    const fits = (slot) => {
      if (!selCard) return false;
      const need = g.center[slot] ? g.center[slot].next : 1;
      return wild(selCard) || valueOf(selCard) === need;
    };
    const select = (src) => {
      if (!g.myTurn) return;
      spSel = spSel && spSel.type === src.type && spSel.id === src.id && spSel.pile === src.pile ? null : src;
      render();
    };
    const isSel = (src) => spSel && spSel.type === src.type && spSel.id === src.id && spSel.pile === src.pile;

    const pileStack = (pid, i, { mine } = {}) => {
      const pile = g.discards[pid][i];
      const shown = pile.slice(-4);
      const src = { type: 'discard', pile: i };
      const canDiscard = mine && g.myTurn && spSel && spSel.type === 'hand';
      const onTop = mine && g.myTurn && pile.length && !canDiscard ? () => select(src) : undefined;
      return h('div', {
          class: `sp-discard ${canDiscard ? 'target' : ''} ${mine && isSel(src) ? 'sel' : ''}`,
          onclick: canDiscard ? () => act({ type: 'discard', id: spSel.id, pile: i }) : onTop,
        },
        pile.length ? shown.map((c, k) => cardEl(c, { small: true, cls: k === shown.length - 1 ? 'sp-top' : 'sp-under' })) : h('div', { class: 'sp-empty' }, mine ? (canDiscard ? 'Discard here' : 'empty') : ''),
        pile.length > 4 ? h('div', { class: 'sp-count' }, `${pile.length}`) : null);
    };

    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, 'Draw pile', h('b', null, String(g.stock))),
      h('div', { class: 'info-pill' }, 'Kings are wild'),
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } }, hostBar()));

    const start = Math.max(0, g.order.indexOf(me));
    const around = g.order.map((_, k) => g.order[(start + k) % g.order.length]).filter((id) => id !== me);
    const opps = h('div', { class: 'sp-opps' }, around.map((id) => {
      const p = player(id);
      const top = g.payoffTop[id];
      return h('div', { class: `sp-opp ${g.current === id ? 'turn' : ''}` },
        h('div', { class: 'seat-name' }, h('span', { class: 'dot', style: { background: p.color } }), p.name, h('span', { class: 'tag' }, `${g.handCounts[id]} in hand`), !p.connected ? h('span', { class: 'tag' }, 'away') : null),
        h('div', { class: 'sp-row' },
          h('div', { class: 'sp-payoff' }, top ? cardEl(top, { small: true }) : h('div', { class: 'sp-empty' }, '—'), h('div', { class: 'sp-label' }, `Pay-off: ${g.payoffCount[id]}`)),
          h('div', { class: 'sp-discards' }, [0, 1, 2, 3].map((i) => pileStack(id, i)))));
    }));

    const middle = h('div', { class: 'sp-middle' },
      h('div', { class: 'sp-stock' }, h('div', { class: 'sp-back' }), h('div', { class: 'sp-label' }, `${g.stock} to draw`)),
      g.center.map((p, slot) => {
        const can = fits(slot);
        const next = p ? p.next : 1;
        return h('div', { class: `sp-build ${can ? 'target' : ''}`, onclick: can ? () => act({ type: 'play', from: spSel, to: slot }) : undefined },
          p ? cardEl(p.top, { cls: wild(p.top) ? 'sp-wild' : '' }) : h('div', { class: 'sp-slot' }, 'A'),
          p && wild(p.top) ? h('div', { class: 'sp-as' }, `as ${SP_NAME(p.top.as)}`) : null,
          h('div', { class: 'sp-label' }, p ? `needs ${SP_NAME(next)}` : 'start with an Ace'));
      }));

    let msg;
    if (g.finished) msg = null;
    else if (!g.myTurn) msg = `${nameOf(g.current)}'s turn`;
    else if (!g.myHand.length) msg = 'No cards left to draw — press Pass.';
    else if (!spSel) msg = 'Tap a card to play. End your turn by putting a hand card on one of your discard piles.';
    else if (spSel.type === 'hand') msg = 'Tap a glowing building pile to play it — or one of your discard piles to discard it and end your turn.';
    else msg = g.center.some((_, i) => fits(i)) ? 'Tap a glowing building pile.' : 'That card doesn’t fit anywhere right now.';
    const logBox = g.log.length ? h('div', { class: 'pres-log' }, g.log.slice(-2).map((l) => h('div', null, l))) : null;

    let mine;
    if (iPlay) {
      const top = g.payoffTop[me];
      const paySrc = { type: 'payoff' };
      mine = h('div', { class: 'hand-zone sp-mine' },
        h('div', { class: 'sp-row' },
          h('div', { class: `sp-payoff big ${isSel(paySrc) ? 'sel' : ''}`, onclick: top && g.myTurn ? () => select(paySrc) : undefined },
            top ? cardEl(top, { cls: g.myTurn ? 'ok' : '' }) : h('div', { class: 'sp-empty' }, '—'),
            h('div', { class: 'sp-label' }, `Your pay-off: ${g.payoffCount[me]} left`)),
          h('div', { class: 'sp-discards mine' }, [0, 1, 2, 3].map((i) => pileStack(me, i, { mine: true })))),
        h('div', { class: `hand ${g.myTurn ? 'active' : ''}` }, g.myHand.map((c) => {
          const src = { type: 'hand', id: c.id };
          return cardEl(c, { cls: `${g.myTurn ? 'ok' : ''} ${isSel(src) ? 'picked' : ''} ${wild(c) ? 'sp-wild' : ''}`, onclick: g.myTurn ? () => select(src) : undefined });
        })),
        g.myTurn && !g.myHand.length ? h('div', { class: 'bid-buttons' }, h('button', { class: 'btn primary', onclick: () => act({ type: 'pass' }) }, 'Pass')) : null);
    } else mine = h('div', { class: 'spectator-note' }, "You're watching this game.");

    const table = h('div', { class: 'table sp-table' }, opps, middle, msg ? h('div', { class: 'table-msg', style: { fontSize: '1rem' } }, msg) : null, logBox, mine);
    const wrap = h('div', { class: 'oh' }, info, table);
    if (g.finished) {
      const names = (g.winners || []).map(nameOf);
      const title = g.aborted ? 'Game ended' : names.length > 1 ? `Tie! ${names.join(' & ')} win` : g.winners[0] === me ? 'You win! 🎉' : `${names[0]} wins!`;
      const sorted = [...g.order].sort((a, b) => g.payoffCount[a] - g.payoffCount[b]);
      wrap.appendChild(h('div', { class: 'overlay' }, h('div', { class: 'modal' },
        h('div', { class: 'winner-box' }, h('div', { class: 'trophy' }, '🏆'), h('h2', null, title)),
        h('table', { class: 'simple' }, h('tbody', null, sorted.map((id) => h('tr', null, h('td', null, nameOf(id)), h('td', null, `${g.payoffCount[id]} pay-off cards left`))))),
        h('div', { class: 'modal-actions' }, room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name}…`)))));
    }
    return wrap;
  }

  // ---------- Texas Hold 'Em ----------
  let hzRaise = null;
  let hzRaiseKey = '';
  const chipsTxt = (n) => (n || 0).toLocaleString();
  let hzCheat = store.get('fgn_hz_cheat', 'closed') === 'open';
  const HZ_RANKS = [
    ['Royal flush', 'A, K, Q, J, 10, all the same suit', [[14, 'S'], [13, 'S'], [12, 'S'], [11, 'S'], [10, 'S']], 8],
    ['Straight flush', 'Five in a row, all the same suit', [[9, 'H'], [8, 'H'], [7, 'H'], [6, 'H'], [5, 'H']], 8],
    ['Four of a kind', 'Four cards of the same rank', [[12, 'S'], [12, 'H'], [12, 'D'], [12, 'C'], [7, 'S']], 7],
    ['Full house', 'Three of a kind plus a pair', [[10, 'S'], [10, 'H'], [10, 'D'], [4, 'C'], [4, 'S']], 6],
    ['Flush', 'Any five of the same suit', [[14, 'D'], [11, 'D'], [8, 'D'], [6, 'D'], [3, 'D']], 5],
    ['Straight', 'Five in a row, any suits (A-2-3-4-5 counts too)', [[8, 'C'], [7, 'H'], [6, 'S'], [5, 'D'], [4, 'C']], 4],
    ['Three of a kind', 'Three cards of the same rank', [[7, 'S'], [7, 'H'], [7, 'C'], [13, 'D'], [2, 'S']], 3],
    ['Two pair', 'Two different pairs', [[11, 'H'], [11, 'C'], [5, 'S'], [5, 'D'], [14, 'H']], 2],
    ['Pair', 'Two cards of the same rank', [[9, 'S'], [9, 'D'], [14, 'C'], [8, 'H'], [3, 'S']], 1],
    ['High card', 'None of the above — your highest card counts', [[14, 'H'], [12, 'C'], [9, 'S'], [6, 'D'], [2, 'H']], 0],
  ];
  function hzCheatSheet(cat, made) {
    return h('div', { class: 'hz-cheat' },
      h('div', { class: 'hz-cheat-head' }, h('b', null, 'Poker hands, best to worst'), h('button', { class: 'btn small quiet', onclick: () => { hzCheat = false; store.set('fgn_hz_cheat', 'closed'); render(); } }, '✕ Close')),
      HZ_RANKS.map(([name, desc, cards, c], i) => {
        const mineHere = cat != null && c === cat && (c !== 8 || (name === 'Royal flush') === /^Royal/.test(made || ''));
        return h('div', { class: `hz-rank ${mineHere ? 'mine' : ''}` },
          h('div', { class: 'hz-rank-n' }, String(i + 1)),
          h('div', { class: 'hz-rank-text' }, h('div', { class: 'hz-rank-name' }, name, mineHere ? h('span', { class: 'tag' }, 'You have this') : null), h('div', { class: 'hz-rank-desc' }, desc)),
          h('div', { class: 'hz-rank-cards' }, cards.map(([r, su]) => h('span', { class: `hz-mini ${su === 'H' || su === 'D' ? 'red' : ''}` }, `${({ 14: 'A', 13: 'K', 12: 'Q', 11: 'J' })[r] || r}${({ S: '♠', H: '♥', D: '♦', C: '♣' })[su]}`))));
      }),
      h('div', { class: 'hz-rank-desc', style: { marginTop: '6px' } }, 'Your hand is the best 5 cards from your 2 cards and the 5 shared cards. If two players have the same kind of hand, the higher cards win.'));
  }

  function renderHoldem() {
    const g = game;
    const iPlay = g.order.includes(me);
    const inHandIds = g.dealt;
    const shown = g.shown || {};
    const ended = g.phase !== 'betting';
    const tag = (id) => [
      g.button === id ? h('span', { class: 'hz-tag d' }, 'D') : null,
      g.sbPid === id && !ended ? h('span', { class: 'hz-tag' }, 'SB') : null,
      g.bbPid === id && !ended ? h('span', { class: 'hz-tag' }, 'BB') : null,
    ];
    const statusOf = (id) => {
      if (!inHandIds.includes(id)) return g.stacks[id] > 0 ? 'Sitting out' : g.opts.mode === 'rebuy' ? 'Buys back in next hand' : 'Out';
      if (g.folded[id]) return 'Folded';
      if (g.allIn[id]) return 'ALL-IN';
      if (g.lastAction && g.lastAction.pid === id && !ended) return g.lastAction.text;
      return '';
    };

    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, 'Hand', h('b', null, String(g.handNo))),
      h('div', { class: 'info-pill' }, 'Blinds', h('b', null, `${chipsTxt(g.blinds.sb)}/${chipsTxt(g.blinds.bb)}`)),
      g.nextLevelIn ? h('div', { class: 'info-pill' }, g.nextLevelIn === 1 ? `Blinds go up to ${chipsTxt(g.nextBlinds.sb)}/${chipsTxt(g.nextBlinds.bb)} next hand` : `Blinds up in ${g.nextLevelIn} hands`) : null,
      h('div', { class: 'info-pill' }, g.opts.mode === 'rebuy' ? 'Relaxed (rebuys)' : 'Tournament'),
      h('button', { class: `btn small ${hzCheat ? 'primary' : 'quiet'}`, onclick: () => { hzCheat = !hzCheat; store.set('fgn_hz_cheat', hzCheat ? 'open' : 'closed'); render(); } }, '📋 Hand rankings'),
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } }, hostBar()));

    // At showdown, light up the winning five cards.
    const bestIds = new Set();
    if (g.results && ended) for (const pt of g.results.pots) for (const w of pt.winners) if (shown[w]) shown[w].best.forEach((c) => bestIds.add(cid(c)));
    const hi = (c) => (bestIds.size ? (bestIds.has(cid(c)) ? 'hz-best' : 'hz-dim') : '');
    const start = Math.max(0, g.order.indexOf(me));
    const around = g.order.map((_, k) => g.order[(start + k) % g.order.length]).filter((id) => id !== me);
    const seats = h('div', { class: 'seats hz-seats' }, around.map((id) => {
      const p = player(id);
      const sh = shown[id];
      const inH = inHandIds.includes(id) && !g.folded[id];
      const won = g.results && g.results.pots.some((pt) => pt.winners.includes(id));
      return h('div', { class: `seat hz-seat ${g.toAct === id ? 'turn' : ''} ${!inH ? 'faded' : ''} ${won ? 'hz-won' : ''}` },
        h('div', { class: 'seat-name' }, h('span', { class: 'dot', style: { background: p.color } }), p.name, tag(id), !p.connected ? h('span', { class: 'tag' }, 'away') : null),
        h('div', { class: 'seat-stats' }, `🪙 ${chipsTxt(g.stacks[id])}`, g.opts.mode === 'rebuy' && g.rebuys[id] ? ` · ${g.rebuys[id]} rebuy${g.rebuys[id] > 1 ? 's' : ''}` : ''),
        sh ? h('div', { class: 'hz-shown' }, sh.cards.map((c) => cardEl(c, { small: true, cls: won ? hi(c) : '' })), h('div', { class: 'hz-hand-name' }, sh.name))
          : inH ? h('div', { class: 'hz-backs' }, h('span', { class: 'hz-back' }), h('span', { class: 'hz-back' })) : null,
        h('div', { class: 'hz-status' }, statusOf(id)),
        g.bets[id] && !ended ? h('div', { class: 'hz-bet' }, `🪙 ${chipsTxt(g.bets[id])}`) : null);
    }));

    const board = h('div', { class: 'hz-board' },
      Array.from({ length: 5 }, (_, i) => (g.board[i] ? cardEl(g.board[i], { cls: `hz-card ${hi(g.board[i])}` }) : h('div', { class: 'hz-slot' }))));
    const potPill = h('div', { class: 'hz-pot' }, ended ? '' : `Pot: 🪙 ${chipsTxt(g.pot)}`);

    let results = null;
    if (g.results && ended) {
      results = h('div', { class: 'hz-results' },
        g.results.pots.map((pt, i) => h('div', { class: 'hz-result-line' },
          `🏆 ${pt.winners.map((w) => (w === me ? 'You' : nameOf(w))).join(' & ')} ${pt.winners.length > 1 ? 'split' : pt.winners[0] === me ? 'win' : 'wins'} ${g.results.pots.length > 1 ? (i === 0 ? 'the main pot' : `side pot ${i}`) : 'the pot'} — 🪙 ${chipsTxt(pt.amount)}`,
          pt.hand ? h('span', { class: 'hz-with' }, ` with ${pt.hand}`) : g.results.uncontested ? h('span', { class: 'hz-with' }, ' (everyone else folded)') : null)),
        !g.finished ? h('div', { class: 'bid-buttons' }, h('button', { class: 'btn primary', onclick: () => act({ type: 'next' }) }, 'Deal next hand ▶')) : null);
    }

    let panel = null;
    if (g.myTurn && g.actions) {
      const a = g.actions;
      const myBet = g.bets[me] || 0;
      const current = myBet + a.toCall;
      const key = `${g.handNo}:${g.street}:${current}`;
      if (key !== hzRaiseKey || hzRaise === null) { hzRaise = a.minTo; hzRaiseKey = key; }
      hzRaise = Math.max(a.minTo, Math.min(a.maxTo, hzRaise));
      const setTo = (v) => { hzRaise = Math.max(a.minTo, Math.min(a.maxTo, Math.round(v))); render(); };
      const potAfterCall = g.pot + a.toCall;
      const verb = a.isBet ? 'Bet' : 'Raise to';
      const raiseLabel = () => (hzRaise >= a.maxTo ? `All-in 🪙 ${chipsTxt(a.maxTo)}` : `${verb} 🪙 ${chipsTxt(hzRaise)}`);
      // All the buttons that act sit in one row at the top, and the panel sticks to the bottom
      // of the screen, so Bet / Raise is always visible without scrolling.
      panel = h('div', { class: 'bid-panel hz-actions' },
        g.odds ? h('div', { class: 'hz-odds-line' }, g.odds.win != null ? h('span', null, '🎯 ', h('b', null, `${g.odds.win}%`), ' chance to win') : null, g.odds.win != null ? ' · ' : '', h('span', null, g.odds.made)) : null,
        h('div', { class: 'bid-buttons hz-main' },
          a.toCall > 0 ? h('button', { class: 'btn danger', onclick: () => act({ type: 'fold' }) }, 'Fold') : null,
          a.canCheck ? h('button', { class: 'btn', onclick: () => act({ type: 'check' }) }, 'Check')
            : h('button', { class: 'btn good', onclick: () => act({ type: 'call' }) }, a.toCall >= g.stacks[me] ? `Call all-in 🪙 ${chipsTxt(a.toCall)}` : `Call 🪙 ${chipsTxt(a.toCall)}`),
          a.canRaise ? h('button', { id: 'hzRaiseBtn', class: 'btn primary', onclick: () => act({ type: 'raise', to: hzRaise }) }, raiseLabel()) : null),
        a.canRaise ? h('div', { class: 'hz-raise' },
          h('div', { class: 'hz-quick' },
            h('button', { class: 'btn small quiet', onclick: () => setTo(a.minTo) }, 'Min'),
            h('button', { class: 'btn small quiet', onclick: () => setTo(current + potAfterCall / 2) }, '½ pot'),
            h('button', { class: 'btn small quiet', onclick: () => setTo(current + potAfterCall) }, 'Pot'),
            h('button', { class: 'btn small quiet', onclick: () => setTo(a.maxTo) }, 'All-in')),
          a.maxTo > a.minTo ? h('input', { type: 'range', class: 'hz-slider', min: a.minTo, max: a.maxTo, step: Math.max(1, Math.round(g.blinds.bb / 2)), value: hzRaise, 'aria-label': 'Bet amount',
            oninput: (e) => { hzRaise = Number(e.target.value); const b = document.getElementById('hzRaiseBtn'); if (b) b.textContent = raiseLabel(); } }) : null) : null);
    }

    let mine;
    if (iPlay) {
      const sh = shown[me];
      const inH = inHandIds.includes(me);
      let note = null;
      if (!inH) note = g.stacks[me] > 0 ? 'You’ll be dealt in next hand.' : g.opts.mode === 'rebuy' ? 'You’re out of chips — you’ll buy back in next hand.' : 'You’re out of chips — you can watch the rest of the game.';
      else if (g.folded[me] && !ended) note = 'You folded this hand.';
      else if (g.phase === 'betting' && !g.myTurn) note = g.allIn[me] ? 'You’re all-in!' : `Waiting for ${nameOf(g.toAct)}…`;
      mine = h('div', { class: 'hand-zone hz-mine' },
        h('div', { class: 'my-stats' },
          h('span', null, `🪙 ${chipsTxt(g.stacks[me])}`),
          g.bets[me] && !ended ? h('span', null, `Bet: ${chipsTxt(g.bets[me])}`) : null,
          tag(me),
          sh ? h('span', { class: 'tag' }, sh.name) : null),
        g.myCards ? h('div', { class: `hz-mycards ${g.folded[me] ? 'folded' : ''}` }, g.myCards.map((c) => cardEl(c, { cls: shown[me] && bestIds.size && g.results.pots.some((pt) => pt.winners.includes(me)) ? hi(c) : '' }))) : null,
        g.odds ? h('div', { class: 'hz-odds' },
          h('div', { class: 'hz-odds-made' }, 'You have: ', h('b', null, g.odds.made)),
          g.odds.win != null ? h('div', { class: 'hz-odds-win' },
            h('span', null, '🎯 Chance to win: ', h('b', null, `${g.odds.win}%`)),
            h('div', { class: 'hz-odds-bar' }, h('div', { style: { width: `${g.odds.win}%`, background: g.odds.win >= 50 ? '#43a047' : g.odds.win >= 25 ? '#fdd835' : '#e53935' } })),
            h('span', { class: 'hz-odds-note' }, g.odds.opponents ? `against ${g.odds.opponents} player${g.odds.opponents > 1 ? 's' : ''} still in, not knowing their cards` : 'everyone else folded')) : null) : null,
        note ? h('div', { class: 'bid-note' }, note) : null);
    } else mine = h('div', { class: 'spectator-note' }, "You're watching this game.");

    const logBox = g.log.length ? h('div', { class: 'pres-log' }, g.log.slice(-2).map((l) => h('div', null, l))) : null;
    const table = h('div', { class: 'table hz-table' }, seats, h('div', { class: 'hz-middle' }, board, potPill), results, logBox, h('div', { class: `hz-bottom ${panel ? 'acting' : ''}` }, mine, panel));
    const wrap = h('div', { class: 'oh' }, info, hzCheat ? hzCheatSheet(g.odds ? g.odds.cat : null, g.odds ? g.odds.made : null) : null, table);
    if (g.finished) {
      const net = (id) => g.stacks[id] - g.opts.chips * (1 + (g.rebuys[id] || 0));
      const sorted = g.opts.mode === 'rebuy' ? [...g.order].sort((a, b) => net(b) - net(a)) : [...g.order].sort((a, b) => (g.stacks[b] - g.stacks[a]) || (g.out.indexOf(b) - g.out.indexOf(a)));
      const names = (g.winners || []).map(nameOf);
      const title = g.aborted ? 'Game ended' : names.length > 1 ? `Tie! ${names.join(' & ')} win` : g.winners[0] === me ? 'You win! 🎉' : `${names[0]} wins!`;
      wrap.appendChild(h('div', { class: 'overlay' }, h('div', { class: 'modal' },
        h('div', { class: 'winner-box' }, h('div', { class: 'trophy' }, '🏆'), h('h2', null, title)),
        h('table', { class: 'simple' }, h('tbody', null, sorted.map((id, i) => h('tr', null,
          h('td', null, `${i + 1}.`), h('td', null, nameOf(id)),
          h('td', null, g.opts.mode === 'rebuy' ? `${net(id) >= 0 ? '+' : ''}${chipsTxt(net(id))}` : `🪙 ${chipsTxt(g.stacks[id])}`))))),
        h('div', { class: 'modal-actions' }, room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name}…`)))));
    }
    return wrap;
  }

  // ---------- Mancala ----------
  const MC_COLORS = ['#e53935', '#1e88e5', '#43a047', '#fdd835', '#8e24aa', '#fb8c00', '#00acc1', '#ec407a'];
  // ---------- Chess ----------
  let csSel = null; // square name of the piece I've picked up
  let csPromo = null; // { from, to } waiting for a promotion choice
  let csFen = '';
  const CS_GLYPH = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };
  const csName = (i) => 'abcdefgh'[i & 7] + ((i >> 3) + 1);
  function renderChess() {
    const g = game;
    if (g.fen !== csFen) { csFen = g.fen; csSel = null; csPromo = null; }
    const flip = g.myColor === 'b';
    const pieceEl = (p, extra) => h('span', { class: `cs-piece ${p === p.toUpperCase() ? 'w' : 'b'} ${extra || ''}` }, CS_GLYPH[p.toUpperCase()] + '︎');
    const targets = csSel ? g.legal.filter((m) => m.from === csSel) : [];
    const canMove = g.myTurn && !g.undoRequest;
    const tryMove = (from, to) => {
      const opts = g.legal.filter((m) => m.from === from && m.to === to);
      if (!opts.length) return false;
      if (opts.length > 1) { csPromo = { from, to }; render(); return true; }
      csSel = null;
      act({ type: 'move', from, to });
      return true;
    };
    const tap = (sq, piece) => {
      if (!canMove) return;
      if (csSel && csSel !== sq && tryMove(csSel, sq)) return;
      const mine = piece && (piece === piece.toUpperCase() ? 'w' : 'b') === g.myColor;
      csSel = mine && csSel !== sq && g.legal.some((m) => m.from === sq) ? sq : null;
      csPromo = null;
      render();
    };
    const squares = [];
    for (let r = 7; r >= 0; r--) {
      for (let f = 0; f < 8; f++) {
        const rank = flip ? 7 - r : r;
        const file = flip ? 7 - f : f;
        const i = rank * 8 + file;
        const sq = csName(i);
        const p = g.board[i];
        const t = targets.find((m) => m.to === sq);
        const cls = ['cs-sq', (rank + file) % 2 ? 'light' : 'dark'];
        if (g.lastMove && (g.lastMove.from === sq || g.lastMove.to === sq)) cls.push('last');
        if (csSel === sq) cls.push('sel');
        if (g.checkSquare === sq) cls.push('check');
        if (t) cls.push(p ? 'cs-take' : 'cs-to');
        const kids = [];
        if (f === 0) kids.push(h('span', { class: 'cs-coord rank' }, String(rank + 1)));
        if (r === 0) kids.push(h('span', { class: 'cs-coord file' }, 'abcdefgh'[file]));
        if (p) kids.push(pieceEl(p));
        squares.push(h('div', { class: cls.join(' '), onclick: () => tap(sq, p), 'aria-label': sq }, kids));
      }
    }
    const boardEl = h('div', { class: `cs-board ${canMove ? 'live' : ''}` }, squares);

    // Captured pieces: show what each side has taken, plus who's ahead
    const val = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };
    const takenBy = (c) => g.captured.filter((x) => (x === x.toUpperCase() ? 'w' : 'b') !== c).sort((a, b) => val[b.toUpperCase()] - val[a.toUpperCase()]);
    const pts = (c) => takenBy(c).reduce((n, x) => n + val[x.toUpperCase()], 0);
    const pidOf = (c) => g.order[c === 'w' ? 0 : 1];
    const bar = (c) => {
      const pid = pidOf(c);
      const lead = pts(c) - pts(c === 'w' ? 'b' : 'w');
      const turn = !g.finished && g.turn === c;
      return h('div', { class: `cs-bar ${turn ? 'turn' : ''}` },
        h('span', { class: 'dot', style: { background: player(pid).color } }),
        h('b', null, pid === me ? 'You' : nameOf(pid)), h('span', { class: 'cs-side' }, c === 'w' ? ' (White)' : ' (Black)'),
        h('span', { class: 'cs-taken' }, takenBy(c).map((x) => pieceEl(x, 'small')), lead > 0 ? h('span', { class: 'cs-lead' }, `+${lead}`) : null));
    };
    const myC = g.myColor || 'w';
    const theirC = myC === 'w' ? 'b' : 'w';

    // Status line
    let msg = null;
    const opp = g.order.find((x) => x !== me);
    const oppIsBot = opp && player(opp).bot;
    if (g.finished) msg = null;
    else if (g.undoRequest && g.undoRequest.by === me) msg = `Waiting for ${nameOf(opp)} to say yes to the take-back…`;
    else if (g.myTurn) msg = g.checkSquare ? '⚠️ You’re in check! Your turn.' : csSel ? 'Tap a highlighted square (or the piece again to put it back).' : 'Your turn — tap a piece.';
    else if (g.current) msg = `${nameOf(g.current)} is thinking…`;

    // Questions for me
    let ask = null;
    if (!g.finished && g.undoRequest && g.undoRequest.by !== me && g.myColor) {
      ask = h('div', { class: 'cs-ask' }, `${nameOf(g.undoRequest.by)} wants to take back ${g.undoRequest.plies === 2 ? 'their move (and yours)' : 'their last move'}.`,
        h('button', { class: 'btn primary small', onclick: () => act({ type: 'acceptUndo' }) }, 'OK'),
        h('button', { class: 'btn small', onclick: () => act({ type: 'declineUndo' }) }, 'No'));
    } else if (!g.finished && g.drawOffer && g.drawOffer !== me && g.myColor) {
      ask = h('div', { class: 'cs-ask' }, `${nameOf(g.drawOffer)} offers a draw.`,
        h('button', { class: 'btn primary small', onclick: () => act({ type: 'acceptDraw' }) }, 'Accept'),
        h('button', { class: 'btn small', onclick: () => act({ type: 'declineDraw' }) }, 'Keep playing'));
    }
    const promo = csPromo ? h('div', { class: 'cs-promo' }, h('span', null, 'Promote to:'),
      ['Q', 'R', 'B', 'N'].map((k) => h('button', { class: 'btn', onclick: () => { const m = csPromo; csPromo = null; csSel = null; act({ type: 'move', from: m.from, to: m.to, promotion: k }); } },
        pieceEl(g.myColor === 'w' ? k : k.toLowerCase()))),
      h('button', { class: 'btn small', onclick: () => { csPromo = null; render(); } }, 'Cancel')) : null;

    const buttons = g.myColor && !g.finished ? h('div', { class: 'cs-buttons' },
      g.opts.undo !== 'off' ? h('button', { class: 'btn', disabled: !g.canUndo, title: oppIsBot ? 'Take back your last move' : 'Ask to take back your last move', onclick: () => act({ type: 'undo' }) }, oppIsBot ? '↩️ Undo' : '↩️ Ask to undo') : null,
      g.undoRequest && g.undoRequest.by === me ? h('button', { class: 'btn small', onclick: () => act({ type: 'cancelUndo' }) }, 'Never mind') : null,
      g.canSwap ? h('button', { class: 'btn', onclick: () => act({ type: 'swap' }) }, '🔄 Swap colors') : null,
      !g.drawOffer && g.moves.length >= 2 ? h('button', { class: 'btn', onclick: () => act({ type: 'offerDraw' }) }, '🤝 Offer draw') : null,
      g.drawOffer === me ? h('span', { class: 'wait-note' }, 'Draw offered…') : null,
      h('button', { class: 'btn danger', onclick: () => { if (confirm('Resign this game?')) act({ type: 'resign' }); } }, '🏳️ Resign')) : null;

    const movePairs = [];
    for (let i = 0; i < g.moves.length; i += 2) movePairs.push(h('li', null, h('span', { class: 'cs-mn' }, `${i / 2 + 1}.`), ` ${g.moves[i]}`, g.moves[i + 1] ? `  ${g.moves[i + 1]}` : ''));
    const list = h('ol', { class: 'cs-moves' }, movePairs.length ? movePairs : h('li', { class: 'wait-note' }, 'No moves yet.'));
    setTimeout(() => { list.scrollTop = list.scrollHeight; }, 0);

    const side = h('div', { class: 'cs-sidebar' },
      h('div', { class: 'cs-head' }, 'Moves'), list,
      (g.log || []).length ? h('div', { class: 'cs-log' }, g.log.map((l) => h('div', null, l))) : null,
      buttons, hostBar());
    const main = h('div', { class: 'cs-main' }, bar(theirC), boardEl, bar(myC), promo, ask, msg ? h('div', { class: 'table-msg' }, msg) : null);
    const wrap = h('div', null, corrBar(g), h('div', { class: 'cs' }, main, side));
    if (g.finished) {
      const names = (g.winners || []).map(nameOf);
      const title = g.aborted ? 'Game ended' : names.length > 1 ? 'It’s a draw' : g.winners[0] === me ? 'You win! 🎉' : `${names[0]} wins!`;
      wrap.appendChild(h('div', { class: 'overlay' }, h('div', { class: 'modal' },
        h('div', { class: 'winner-box' }, h('div', { class: 'trophy' }, names.length > 1 ? '🤝' : '🏆'), h('h2', null, title)),
        h('p', { class: 'tb-final' }, g.result || ''),
        h('div', { class: 'modal-actions' }, room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name}…`)))));
    }
    return wrap;
  }

  // ---------- Boggle ----------
  let bgPath = []; // dice tapped so far
  let bgInput = null;
  let bgFlash = null; // { text, ok, at }
  let bgKey = '';
  const bgAdj = (a, b, n) => a !== b && Math.abs(Math.floor(a / n) - Math.floor(b / n)) <= 1 && Math.abs((a % n) - (b % n)) <= 1;
  function bgFind(board, n, word) {
    const used = new Array(board.length).fill(false);
    const path = [];
    const go = (i, at) => {
      if (!word.startsWith(board[i], at)) return false;
      used[i] = true; path.push(i);
      const next = at + board[i].length;
      if (next === word.length) return true;
      for (let j = 0; j < board.length; j++) if (!used[j] && bgAdj(i, j, n) && go(j, next)) return true;
      used[i] = false; path.pop();
      return false;
    };
    // A partial word: also accept a path that ends mid-"Qu"
    for (let i = 0; i < board.length; i++) if (go(i, 0)) return path;
    return null;
  }
  function bgSubmit(word) {
    const w = String(word || '').toUpperCase().replace(/[^A-Z]/g, '');
    bgPath = [];
    if (bgInput) bgInput.value = '';
    if (!w) { render(); return; }
    socket.emit('action', { type: 'word', word: w }, (res) => {
      bgFlash = res && res.ok ? { text: `✓ ${res.word} +${res.points}`, ok: true, at: Date.now() } : { text: (res && res.error) || 'Hmm, that didn’t work.', ok: false, at: Date.now() };
      render();
      setTimeout(() => { if (bgFlash && Date.now() - bgFlash.at >= 1900) { bgFlash = null; render(); } }, 2000);
    });
    render();
  }
  let bgDom = null; // the live Boggle screen during a round: { key, wrap, info, grid, flash, side }
  function bgParts() {
    const g = game;
    const n = g.size;
    const playing = g.phase === 'play' && !g.finished;
    const word = bgInput ? bgInput.value.toUpperCase().replace(/[^A-Z]/g, '') : '';
    // What's highlighted: the dice tapped, or the path for what's typed
    const lit = bgPath.length ? bgPath : word ? bgFind(g.board, n, word) || [] : [];
    const typedMissing = !bgPath.length && word && !lit.length;
    const tapDie = (i) => {
      if (!playing) return;
      if (!bgPath.length && bgInput && bgInput.value) bgInput.value = '';
      const at = bgPath.indexOf(i);
      if (at === bgPath.length - 1 && at >= 0) { bgSubmit(bgPath.map((k) => g.board[k]).join('')); return; }
      if (at >= 0) bgPath = bgPath.slice(0, at + 1);
      else if (!bgPath.length || bgAdj(bgPath[bgPath.length - 1], i, n)) bgPath = [...bgPath, i];
      else bgPath = [i];
      // Tapped letters show in the typing box
      if (bgInput) bgInput.value = bgPath.map((k) => (g.board[k] === 'QU' ? 'Qu' : g.board[k])).join('');
      render();
    };
    const dice = g.board.map((f, i) => {
      const k = lit.indexOf(i);
      return h('button', { class: `bg-die ${k >= 0 ? 'lit' : ''} ${k === lit.length - 1 && k >= 0 ? 'last' : ''}`, disabled: !playing, onclick: () => tapDie(i), 'aria-label': f },
        h('span', { class: `bg-face ${f === 'QU' ? 'qu' : ''} ${'MWNZ'.includes(f) && f.length === 1 ? 'ul' : ''}` }, f === 'QU' ? 'Qu' : f));
    });
    const grid = h('div', { class: `bg-grid n${n}`, style: { gridTemplateColumns: `repeat(${n}, 1fr)` } }, dice);

    const flash = bgFlash ? h('div', { class: `bg-flash ${bgFlash.ok ? 'ok' : 'bad'}` }, bgFlash.text)
      : bgPath.length ? h('div', { class: 'bg-flash soft' }, 'Tap the last letter again (or ✓) to send it.')
      : typedMissing ? h('div', { class: 'bg-flash bad soft' }, 'Not on the board') : null;

    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, `Round ${g.round} of ${g.opts.rounds}`),
      g.timeLeftMs != null ? h('div', { class: 'info-pill jk-timer', 'data-end': String(stateAt + g.timeLeftMs) }, '⏱', h('b', null, jkClock(stateAt + g.timeLeftMs))) : null,
      h('div', { class: 'info-pill' }, `${g.minLen}+ letters${g.opts.dupes === 'cancel' ? ' · shared words cancel' : ''}`),
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } }, hostBar()));

    const score = (id) => g.scores[id] || 0;
    const standings = h('div', { class: 'bg-standings' }, [...g.order].sort((a, b) => score(b) - score(a)).map((id) =>
      h('div', { class: 'bg-stand' }, h('span', { class: 'dot', style: { background: player(id).color } }), id === me ? 'You' : nameOf(id),
        playing ? h('span', { class: 'wait-note' }, ` ${g.counts[id]} word${g.counts[id] === 1 ? '' : 's'}${g.done.includes(id) ? ' · done' : ''}`) : null,
        h('b', null, String(score(id))))));

    let side;
    if (playing) {
      const mine = [...g.myWords].reverse();
      const pts = g.myWords.reduce((s2, w) => s2 + w.points, 0);
      side = h('div', { class: 'bg-side' },
        h('div', { class: 'cs-head' }, `Your words (${g.myWords.length}) · up to ${pts} pts`),
        h('div', { class: 'bg-words' }, mine.length ? mine.map((w) => h('span', { class: 'bg-word' }, w.word, h('small', null, `${w.points}`))) : h('span', { class: 'wait-note' }, 'None yet. Go!')),
        g.order.includes(me) ? h('button', { class: 'btn', onclick: () => act({ type: g.iAmDone ? 'undone' : 'done' }) }, g.iAmDone ? '✋ Wait, keep playing' : '🏁 I’m done') : null,
        g.iAmDone ? h('div', { class: 'wait-note' }, 'The round ends when everyone is done or time runs out.') : null,
        standings);
    } else {
      const r = g.results || { players: {}, missed: [], total: 0 };
      const cols = g.order.map((id) => {
        const pr = r.players[id] || { words: [], points: 0 };
        return h('div', { class: 'bg-col' },
          h('div', { class: 'bg-col-head' }, h('span', { class: 'dot', style: { background: player(id).color } }), id === me ? 'You' : nameOf(id), h('b', null, `+${pr.points}`)),
          h('div', { class: 'bg-col-words' }, pr.words.length ? pr.words.map((w) => h('div', { class: `bg-rw ${w.dup ? 'dup' : ''}`, title: w.dup ? 'Someone else found it too' : '' }, w.word, h('small', null, String(w.points)))) : h('span', { class: 'wait-note' }, 'No words')));
      });
      side = h('div', { class: 'bg-review' },
        h('div', { class: 'cs-head' }, `Round ${g.round} results`),
        h('div', { class: 'bg-cols' }, cols),
        r.missed.length ? h('div', { class: 'bg-missed' }, h('div', { class: 'cs-head' }, `Words nobody found (${r.total} on the board in all):`), h('div', null, r.missed.join(' · '))) : null,
        standings,
        !g.finished ? h('button', { class: 'btn primary', onclick: () => act({ type: 'next' }) }, `Shake the dice — round ${g.round + 1} ▶`) : null);
    }
    return { info, grid, flash, side, playing };
  }
  function bgEntry() {
    if (!bgInput) {
      bgInput = h('input', { class: 'bg-input', type: 'text', maxlength: 25, placeholder: 'Type a word, press Enter', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'characters', spellcheck: 'false', enterkeyhint: 'send' });
      bgInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); bgSubmit(bgInput.value); } });
      bgInput.addEventListener('input', () => { bgPath = []; render(); });
    }
    return h('div', { class: 'bg-entry' }, bgInput,
      h('button', { class: 'btn primary', onmousedown: (e) => e.preventDefault(), onclick: () => bgSubmit(bgInput.value) }, '✓'),
      h('button', { class: 'btn', onmousedown: (e) => e.preventDefault(), onclick: () => { bgPath = []; bgInput.value = ''; render(); } }, '✕'));
  }
  const bgKeyOf = (g) => `${g.round}|${g.board.join('')}`;
  // Update the live screen in place; false if it has to be drawn from scratch
  function bgPatch() {
    const g = game;
    const main = $('main');
    if (!bgDom || !g || g.phase !== 'play' || g.finished || bgDom.key !== bgKeyOf(g) || !main.contains(bgDom.wrap)) return false;
    const p = bgParts();
    bgDom.info.replaceWith(p.info); bgDom.info = p.info;
    bgDom.grid.replaceWith(p.grid); bgDom.grid = p.grid;
    bgDom.flashBox.replaceChildren(...(p.flash ? [p.flash] : []));
    bgDom.side.replaceWith(p.side); bgDom.side = p.side;
    return true;
  }
  function renderBoggle() {
    const g = game;
    const key = bgKeyOf(g);
    if (key !== bgKey) { bgKey = key; bgPath = []; bgFlash = null; if (bgInput) bgInput.value = ''; }
    const p = bgParts();
    const flashBox = h('div', null, p.flash);
    const left = h('div', { class: 'bg-left' }, p.grid, p.playing ? bgEntry() : null, flashBox);
    const wrap = h('div', { class: 'oh' }, p.info, h('div', { class: `bg ${p.playing ? '' : 'review'}` }, left, p.side));
    if (g.finished) {
      const names = (g.winners || []).map(nameOf);
      const title = g.aborted ? 'Game ended' : names.length > 1 ? `It's a tie! ${names.join(' & ')}` : g.winners[0] === me ? 'You win! 🎉' : `${names[0]} wins!`;
      wrap.appendChild(h('div', { class: 'bg-final' }, h('h2', null, `🏆 ${title}`),
        room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name}…`)));
    }
    bgDom = p.playing ? { key, wrap, info: p.info, grid: p.grid, flashBox, side: p.side } : null;
    return wrap;
  }


  // ---------- Hunt the Wumpus ----------
  let wpMode = 'move'; // 'move' | 'shoot'
  let wpPath = [];
  let wpMarkRoom = null;
  let wpKey = '';
  const WP_ANG = { 1: -90, 2: -18, 3: 54, 4: 126, 5: 198, 8: -90, 10: -18, 12: 54, 14: 126, 6: 198, 7: 234, 9: 306, 11: 18, 13: 90, 15: 162, 17: 234, 18: 306, 19: 18, 20: 90, 16: 162 };
  function wpXY(r) {
    const rad = r <= 5 ? 240 : r <= 15 ? (r % 2 === 0 ? 168 : 146) : 76;
    const a = (WP_ANG[r] * Math.PI) / 180;
    return [300 + rad * Math.cos(a), 300 + rad * Math.sin(a)];
  }
  const WP_MARK = { pit: '🕳️?', bats: '🦇?', wumpus: '👹?', safe: '✅' };
  function renderWumpus() {
    const g = game;
    const key = `${g.myRoom}|${g.arrows}|${g.finished}`;
    if (key !== wpKey) { wpKey = key; wpPath = []; if (!g.myTurn) wpMode = 'move'; }
    if (!g.myTurn && wpMode === 'shoot') wpMode = 'move';
    const me_ = me;
    const out = g.out || {};
    const iAmOut = me_ in out;
    const exits = g.myRoom && !iAmOut ? g.cave[g.myRoom] : [];
    const NS = 'http://www.w3.org/2000/svg';
    const S = (tag, attrs, ...kids) => {
      const el = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs || {})) if (v != null) { if (k === 'onclick') el.addEventListener('click', v); else el.setAttribute(k, v); }
      for (const c of kids.flat()) if (c != null) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      return el;
    };
    const svg = S('svg', { viewBox: '0 0 600 600', class: 'wp-map' });
    // Tunnels
    for (let r = 1; r <= 20; r++) for (const n of g.cave[r]) if (n > r) {
      const [x1, y1] = wpXY(r); const [x2, y2] = wpXY(n);
      const lit = g.myTurn && wpMode === 'move' && ((r === g.myRoom && exits.includes(n)) || (n === g.myRoom && exits.includes(r)));
      svg.appendChild(S('line', { x1, y1, x2, y2, class: `wp-tunnel ${lit ? 'lit' : ''}` }));
    }
    // The arrow path being planned, and the last arrow shot
    const drawPath = (from, list, cls) => {
      if (!from || !list.length) return;
      const pts = [from, ...list].map((r) => wpXY(r).join(',')).join(' ');
      svg.appendChild(S('polyline', { points: pts, class: cls }));
    };
    if (g.lastShot) {
      const startRoom = g.lastShot.from || null;
      if (startRoom) drawPath(startRoom, g.lastShot.path, 'wp-shot');
    }
    if (wpMode === 'shoot') drawPath(g.myRoom, wpPath, 'wp-plan');
    const playersIn = {};
    for (const id of g.order) if (!(id in out) && g.pos[id]) (playersIn[g.pos[id]] = playersIn[g.pos[id]] || []).push(id);
    const rv = g.reveal;
    for (let r = 1; r <= 20; r++) {
      const [x, y] = wpXY(r);
      const s = g.sensed[r];
      const isExit = exits.includes(r);
      const canMove = g.myTurn && wpMode === 'move' && isExit;
      const inPlan = wpMode === 'shoot' && wpPath.includes(r);
      const cls = ['wp-room', s ? 'seen' : 'unseen', r === g.myRoom && !iAmOut ? 'me' : '', canMove ? 'exit' : '', inPlan ? 'plan' : '', wpMarkRoom === r ? 'marking' : ''].join(' ');
      const click = () => {
        if (g.finished) return;
        if (wpMode === 'shoot' && g.myTurn) {
          if (wpPath[wpPath.length - 1] === r) wpPath = wpPath.slice(0, -1);
          else if (wpPath.length < 5 && r !== (wpPath.length >= 2 ? wpPath[wpPath.length - 2] : null)) wpPath = [...wpPath, r];
          render();
          return;
        }
        if (canMove) { wpMarkRoom = null; act({ type: 'move', to: r }); return; }
        wpMarkRoom = wpMarkRoom === r ? null : r;
        render();
      };
      const gEl = S('g', { class: cls, onclick: click, transform: `translate(${x},${y})` });
      gEl.appendChild(S('circle', { r: 27 }));
      gEl.appendChild(S('text', { class: 'wp-num', y: 5 }, String(r)));
      const icons = [];
      if (s) {
        if (s.pit) icons.push('🕳️');
        if (s.batsHere) icons.push('🦇');
        if (s.draft) icons.push('💨');
        if (s.bats) icons.push('🔊');
        if (s.smell && !s.smellOld) icons.push('👃');
      }
      if (rv) {
        if (rv.wumpus === r) icons.unshift('👹');
        if (rv.pits.includes(r) && !icons.includes('🕳️')) icons.unshift('🕳️');
        if (rv.bats.includes(r) && !icons.includes('🦇')) icons.unshift('🦇');
      }
      if (icons.length) gEl.appendChild(S('text', { class: 'wp-icons', y: -32 }, icons.join('')));
      if (g.marks[r]) gEl.appendChild(S('text', { class: 'wp-mark', y: 46 }, WP_MARK[g.marks[r]]));
      if (r === g.entrance) gEl.appendChild(S('text', { class: 'wp-door', x: 22, y: 26 }, '🚪'));
      (playersIn[r] || []).forEach((id, k, arr) => {
        const a = ((k / arr.length) * 2 * Math.PI) - Math.PI / 2;
        gEl.appendChild(S('circle', { class: `wp-token ${id === me_ ? 'mine' : ''}`, r: 8, cx: 30 * Math.cos(a) * (arr.length > 1 ? 1 : 0) + (arr.length > 1 ? 0 : -22), cy: 30 * Math.sin(a) * (arr.length > 1 ? 1 : 0) + (arr.length > 1 ? 0 : 20), fill: player(id).color }));
      });
      svg.appendChild(gEl);
    }

    // What I sense
    const senses = [];
    if (g.here && !iAmOut) {
      if (g.here.smell) senses.push(h('div', { class: 'wp-sense smell' }, '👃 I smell a Wumpus! (it’s in a room next to this one)'));
      if (g.here.draft) senses.push(h('div', { class: 'wp-sense draft' }, '💨 I feel a draft… (a pit is next door)'));
      if (g.here.bats) senses.push(h('div', { class: 'wp-sense bats' }, '🔊 I hear bats nearby…'));
      if (!senses.length) senses.push(h('div', { class: 'wp-sense calm' }, '😌 Nothing unusual here. The rooms next door are safe.'));
    }
    let status;
    if (g.finished) status = null;
    else if (iAmOut) status = out[me_] < 0 ? 'You’re knocked out for the rest of the game. Help your team with the map and marks!' : `You’re knocked out. You’ll be back in ${out[me_]} team move${out[me_] === 1 ? '' : 's'}.`;
    else if (g.myTurn) status = g.opts.turns === 'together' ? 'Move or shoot whenever you’re ready.' : 'Your turn!';
    else status = g.current ? `${nameOf(g.current)}’s turn…` : '';

    const modeBtns = g.myTurn ? h('div', { class: 'wp-modes' },
      h('button', { class: `btn ${wpMode === 'move' ? 'primary' : ''}`, onclick: () => { wpMode = 'move'; wpPath = []; render(); } }, '🚶 Move'),
      h('button', { class: `btn ${wpMode === 'shoot' ? 'primary' : ''}`, disabled: g.arrows <= 0, onclick: () => { wpMode = 'shoot'; wpPath = []; wpMarkRoom = null; render(); } }, '🏹 Shoot')) : null;
    let actions = null;
    if (g.myTurn && wpMode === 'move') {
      actions = h('div', { class: 'wp-exits' }, h('span', { class: 'wait-note' }, 'Tunnels lead to:'),
        exits.map((r) => h('button', { class: 'btn wp-exit', onclick: () => act({ type: 'move', to: r }) }, `Room ${r}${g.marks[r] ? ` ${WP_MARK[g.marks[r]]}` : ''}`)));
    } else if (g.myTurn && wpMode === 'shoot') {
      actions = h('div', { class: 'wp-shootbox' },
        h('div', null, wpPath.length ? `Arrow path: ${[g.myRoom, ...wpPath].join(' → ')}` : `Tap up to 5 rooms on the map for the arrow to fly through, starting next to room ${g.myRoom}.`),
        wpPath.length && !g.cave[g.myRoom].includes(wpPath[0]) ? h('div', { class: 'wp-warn' }, `⚠️ Room ${wpPath[0]} isn’t connected to your room — the arrow will go down a random tunnel instead.`) : null,
        h('div', { class: 'wp-exits' },
          exits.map((r) => h('button', { class: 'btn small', onclick: () => { wpPath = [r]; render(); } }, `Just room ${r}`)),
          h('button', { class: 'btn primary', disabled: !wpPath.length, onclick: () => { const p = wpPath; wpPath = []; wpMode = 'move'; act({ type: 'shoot', path: p }); } }, `🏹 Shoot! (${g.arrows} left)`),
          wpPath.length ? h('button', { class: 'btn small', onclick: () => { wpPath = []; render(); } }, 'Clear') : null),
        g.level.friendlyFire ? h('div', { class: 'wait-note' }, 'Careful: an arrow that goes through a teammate’s room hits them.') : null);
    }
    const markBox = wpMarkRoom ? h('div', { class: 'wp-markbox' }, h('b', null, `Mark room ${wpMarkRoom}:`),
      Object.entries({ pit: '🕳️ Pit?', bats: '🦇 Bats?', wumpus: '👹 Wumpus?', safe: '✅ Safe' }).map(([k, label]) =>
        h('button', { class: `btn small ${g.marks[wpMarkRoom] === k ? 'primary' : ''}`, onclick: () => { const r = wpMarkRoom; wpMarkRoom = null; act({ type: 'mark', room: r, mark: g.marks[r] === k ? null : k }); } }, label)),
      g.marks[wpMarkRoom] ? h('button', { class: 'btn small', onclick: () => { const r = wpMarkRoom; wpMarkRoom = null; act({ type: 'mark', room: r, mark: null }); } }, 'Clear') : null,
      h('button', { class: 'btn small', onclick: () => { wpMarkRoom = null; render(); } }, '✕')) : null;

    const team = h('div', { class: 'wp-team' }, g.order.map((id) => h('div', { class: `wp-mate ${g.current === id ? 'turn' : ''}` },
      h('span', { class: 'dot', style: { background: player(id).color } }), id === me_ ? 'You' : nameOf(id),
      h('span', { class: 'wait-note' }, id in out ? (out[id] < 0 ? ' — knocked out' : ` — knocked out (back in ${out[id]})`) : ` — room ${g.pos[id]}`))));

    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, `🏹 ${g.arrows} arrow${g.arrows === 1 ? '' : 's'}`),
      h('div', { class: 'info-pill' }, { easy: 'Easy', normal: 'Normal', hard: 'Hard' }[g.opts.level]),
      h('div', { class: 'info-pill' }, g.opts.turns === 'together' ? 'Everyone at once' : 'Taking turns'),
      g.opts.revive === 'on' ? h('div', { class: 'info-pill' }, '✨ Revive on') : null,
      g.nextWander ? h('div', { class: 'info-pill' }, `👣 Wumpus wanders in ${g.nextWander}`) : null,
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } }, hostBar()));
    const legend = h('div', { class: 'wp-legend' }, '💨 draft (pit next door) · 🔊 bats next door · 👃 Wumpus next door · 🚪 entrance · tap any room to mark it');
    const side = h('div', { class: 'wp-side' },
      !iAmOut && g.myRoom && !g.finished ? h('div', { class: 'wp-here' }, h('div', { class: 'wp-room-title' }, `You’re in room ${g.myRoom}`), senses) : null,
      status ? h('div', { class: 'table-msg wp-status' }, status) : null,
      modeBtns, actions, markBox,
      g.finished ? h('div', { class: `wp-result ${g.won ? 'won' : 'lost'}` }, h('h2', null, g.won ? '🏆 You got the Wumpus!' : '👹 The Wumpus wins'), h('p', null, g.result),
        room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name}…`)) : null,
    );
    const sideBottom = h('div', { class: 'wp-side wp-side2' }, h('div', { class: 'wp-log' }, g.log.map((l) => h('div', null, l))), team);
    return h('div', { class: 'oh' }, info, h('div', { class: 'wq-game' }, h('div', { class: 'wp-mapwrap' }, svg, legend), side, sideBottom));
  }

  // ---------- Flip 7 ----------
  // Number cards get their own bright colors; Freeze, Flip Three and Second Chance are
  // action cards; +2…+10 and ×2 are bonus cards.
  const F7_COLORS = ['#9e9e9e', '#8d6e63', '#ef5350', '#ff7043', '#ffa726', '#fdd835', '#9ccc65', '#26a69a', '#29b6f6', '#5c6bc0', '#ab47bc', '#ec407a', '#7e57c2', '#00897b'];
  const F7_ACTION = { freeze: ['🧊', 'Freeze', '#4fc3f7'], flip3: ['🔁', 'Flip Three', '#ffb74d'], second: ['🛟', 'Second Chance', '#e57373'] };
  let f7LastSeen = 0;
  function f7Num(v, extra = '') { return h('span', { class: `f7-card num ${extra}`, style: { background: F7_COLORS[v] } }, String(v)); }
  function f7Mod(t) { return h('span', { class: 'f7-card mod' }, t); }
  function f7Status(s) {
    return s.status === 'bust' ? h('span', { class: 'f7-status bust' }, '💥 Bust') : s.flip7 ? h('span', { class: 'f7-status flip7' }, '🎉 Flip 7!')
      : s.status === 'frozen' ? h('span', { class: 'f7-status frozen' }, '🧊 Frozen') : s.status === 'stayed' ? h('span', { class: 'f7-status stayed' }, '✋ Stayed') : null;
  }
  function renderFlip7() {
    if (game.variant) return renderFlip7V();
    const g = game;
    const meIn = g.order.includes(me);
    const P = g.pending;
    // A little sound for news
    if (g.last && g.last.n !== f7LastSeen) {
      if (f7LastSeen && soundOn) { if (g.last.what === 'bust') mcSound('capture', true); else if (g.last.what === 'flip7') chime(); else mcSound('seed', true); }
      f7LastSeen = g.last.n;
    }
    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, 'Round', h('b', null, String(g.round))),
      h('div', { class: 'info-pill' }, 'First to', h('b', null, String(g.target))),
      h('div', { class: 'info-pill' }, 'Cards left', h('b', null, String(g.deckCount))),
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } }, hostBar()));

    // What just happened
    let banner = null;
    if (g.last && g.phase !== 'roundEnd' && g.phase !== 'finished') {
      const L = g.last;
      const card = L.kind === 'num' ? f7Num(L.value, 'big') : L.kind === 'action' ? h('span', { class: 'f7-card act big', style: { background: F7_ACTION[L.value][2] } }, `${F7_ACTION[L.value][0]} ${F7_ACTION[L.value][1]}`) : h('span', { class: 'f7-card mod big' }, L.text);
      banner = h('div', { class: `f7-last ${L.what || ''}` }, h('span', null, `${L.pid === me ? 'You' : nameOf(L.pid)} ${L.pid === me ? 'drew' : 'drew'}`), card,
        L.what === 'bust' ? h('b', null, 'Bust!') : L.what === 'flip7' ? h('b', null, 'FLIP 7!') : L.what === 'saved' ? h('b', null, 'Saved by Second Chance!') : null);
    }

    // Everyone's row
    const rows = g.order.map((id) => {
      const s = g.seats[id];
      const isTurn = g.phase === 'play' && g.turn === id && !P;
      return h('div', { class: `f7-row ${id === me ? 'me' : ''} ${isTurn ? 'turn' : ''} ${s.status !== 'in' ? 'out' : ''}` },
        h('div', { class: 'f7-who' },
          h('span', { class: 'dot', style: { background: player(id).color } }),
          h('b', null, id === me ? 'You' : nameOf(id)),
          id === g.dealer ? h('span', { class: 'tag' }, 'Dealer') : null,
          s.second ? h('span', { class: 'f7-second', title: 'Has a Second Chance' }, '🛟') : null,
          f7Status(s),
          h('span', { class: 'f7-pts' }, h('b', null, String(s.score)), ' this round · ', String(g.totals[id]), ' total')),
        h('div', { class: 'f7-cards' },
          [...s.nums].sort((a, b) => a - b).map((v, i, arr) => f7Num(v, s.status === 'bust' && arr.indexOf(v) !== i ? 'dupe' : '')),
          s.mods.map(f7Mod),
          !s.nums.length && !s.mods.length ? h('span', { class: 'f7-empty' }, '—') : null));
    });

    // What I can do
    let panel = null;
    if (g.finished || g.phase === 'roundEnd') {
      panel = f7RoundPanel(g, meIn);
    } else if (P && g.mustChoose) {
      const [emo, name] = F7_ACTION[P.kind];
      const what = P.kind === 'freeze' ? 'They stop now and keep their points.' : P.kind === 'flip3' ? 'They must take the next three cards.' : 'It saves them from one bust.';
      panel = h('div', { class: 'bid-panel f7-panel' },
        h('h3', null, `${emo} You drew ${name}! Who gets it?`),
        h('div', { class: 'bid-note' }, what),
        h('div', { class: 'f7-targets' }, P.options.map((id) => h('button', { class: `btn ${id === me ? '' : 'primary'} big`, onclick: () => act({ type: 'target', to: id }) },
          `${id === me ? 'Me' : nameOf(id)} (${g.seats[id].score} pts, ${g.seats[id].nums.length} cards)`))));
    } else if (P) {
      panel = h('div', { class: 'bid-panel f7-panel' }, h('div', { class: 'bid-note' }, `${F7_ACTION[P.kind][0]} ${nameOf(P.by)} is choosing who gets the ${F7_ACTION[P.kind][1]}…`));
    } else if (g.myTurn) {
      const s = g.seats[me];
      const dupes = s.nums.reduce((a, v) => a + (g.unseen[v] || 0), 0);
      const riskP = s.second ? 0 : g.unseen.total ? (dupes / g.unseen.total) * 100 : 0;
      const risk = riskP > 0 && riskP < 1 ? 'under 1' : String(Math.round(riskP));
      panel = h('div', { class: 'bid-panel f7-panel f7-turn' },
        h('h3', null, `Your turn — you have ${s.score} points`),
        s.nums.length || s.mods.length ? h('div', { class: 'f7-cards f7-mine' }, [...s.nums].sort((a, b) => a - b).map((v) => f7Num(v)), s.mods.map(f7Mod), s.second ? h('span', { class: 'f7-second' }, '🛟') : null) : null,
        h('div', { class: 'bid-buttons' },
          h('button', { class: 'btn primary big', onclick: () => act({ type: 'hit' }) }, '🃏 Hit (take a card)'),
          h('button', { class: 'btn big', disabled: s.status !== 'in', onclick: () => act({ type: 'stay' }) }, `✋ Stay (keep ${s.score})`)),
        h('div', { class: 'bid-note' }, s.second ? '🛟 Your Second Chance will save you from one bust.' : s.nums.length ? `Chance the next card busts you: ${risk === 'under 1' ? 'under 1%' : `about ${risk}%`}` : 'No risk yet — you have no numbers.'));
    } else if (g.turn) {
      panel = h('div', { class: 'bid-panel f7-panel' }, h('div', { class: 'bid-note' }, `Waiting for ${nameOf(g.turn)}…`));
    }

    const log = h('div', { class: 'log f7-log' }, g.log.slice(-6).map((l) => h('div', null, l)));
    return h('div', { class: 'oh f7' }, info, banner, h('div', { class: 'f7-table' }, rows), panel, log);
  }

  // ---------- Mao ----------
  // Tap phrases to "say" them, then tap a card to play it. Penalties come with a short hint.
  let maoSay = new Set();
  let maoLastSeen = 0;
  function renderMao() {
    const g = game;
    const meIn = g.order.includes(me);
    if (g.last && g.last.n !== maoLastSeen) {
      if (maoLastSeen && soundOn) { if (g.last.hints.length) mcSound('capture', true); else mcSound('seed', true); }
      maoLastSeen = g.last.n;
    }
    if (!g.myTurn && maoSay.size) maoSay = new Set();
    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, 'Round', h('b', null, `${g.round} / ${g.rounds}`)),
      h('div', { class: 'info-pill' }, 'Secret rules', h('b', null, g.finished ? String(g.ruleCount) : '🤫 ?')),
      h('div', { class: 'info-pill' }, 'Deck', h('b', null, String(g.deckCount))),
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } }, hostBar()));

    // What just happened
    let banner = null;
    if (g.last) {
      const L = g.last;
      const who = L.pid === me ? 'You' : nameOf(L.pid);
      banner = h('div', { class: `mao-last ${L.hints.length ? 'pen' : ''}` },
        h('div', { class: 'mao-did' }, h('b', null, who), L.drew ? ' drew a card' : L.bad ? ' tried' : ' played', L.card ? cardEl(L.card, { small: true }) : null,
          L.said.length ? h('span', { class: 'mao-said' }, L.said.map((w) => `“${w}”`).join(' ')) : null),
        L.hints.length ? h('div', { class: 'mao-pen' }, `⚠️ Penalt${L.hints.length > 1 ? 'ies' : 'y'}: ${L.hints.join(', ')} (+${L.hints.length} card${L.hints.length > 1 ? 's' : ''}${L.bad ? ', card taken back' : ''})`) : null);
    }

    // The table: pile and players
    const seats = h('div', { class: 'mao-seats' }, g.order.map((id) => h('div', { class: `mao-seat ${g.turn === id ? 'turn' : ''} ${id === me ? 'me' : ''}` },
      h('span', { class: 'dot', style: { background: player(id).color } }),
      h('b', null, id === me ? 'You' : nameOf(id)),
      h('span', { class: 'mao-n' }, `🂠 ${g.counts[id]}`),
      g.wins[id] ? h('span', { class: 'mao-w' }, `🏆 ${g.wins[id]}`) : null)));
    const pile = g.top ? h('div', { class: 'mao-pile' }, cardEl(g.top), h('div', { class: 'mao-dir' }, g.dir === 1 ? '↻' : '↺')) : null;

    let panel = null;
    if (g.finished) {
      panel = h('div', { class: 'bid-panel mao-panel' },
        h('h3', null, g.winners && g.winners.length ? `🏆 ${g.winners.map((id) => (id === me ? 'You' : nameOf(id))).join(' & ')} win${g.winners.length > 1 || g.winners[0] === me ? '' : 's'}!` : 'Game over'),
        h('div', { class: 'bid-note' }, 'Here were all the secret rules:'),
        h('ol', { class: 'mao-rules' }, (g.allRules || []).map((r) => h('li', null, r.text, h('span', { class: 'mao-by' }, r.by ? ` — ${r.by === me ? 'your rule' : `${nameOf(r.by)}’s rule`} (round ${r.round})` : ' — from the start')))));
    } else if (g.phase === 'newRule') {
      if (g.mustPick) {
        const groups = {};
        for (const c of g.choices) (groups[c.group] = groups[c.group] || []).push(c);
        panel = h('div', { class: 'bid-panel mao-panel' },
          h('h3', null, '🎉 You won the round! Add a secret rule'),
          h('div', { class: 'bid-note' }, 'Only you will know it. The game will hand out penalties for it from now on.'),
          Object.entries(groups).map(([gname, list]) => h('div', { class: 'mao-group' }, h('div', { class: 'mao-gname' }, gname),
            list.map((c) => h('button', { class: 'btn mao-choice', onclick: () => { if (confirm(`Add this secret rule?\n\n${c.text}`)) act({ type: 'pickRule', id: c.id }); } }, c.text)))));
      } else panel = h('div', { class: 'bid-panel mao-panel' }, h('h3', null, `🎉 ${nameOf(g.chooser)} won the round`), h('div', { class: 'bid-note' }, `🤫 ${nameOf(g.chooser)} is making up a secret rule…`));
    } else if (meIn) {
      const phrases = h('div', { class: 'mao-phrases' }, g.phrases.map((w) => h('button', {
        class: `mao-phrase ${maoSay.has(w) ? 'on' : ''}`, disabled: !g.myTurn,
        onclick: () => { if (maoSay.has(w)) maoSay.delete(w); else maoSay.add(w); render(); },
      }, w)));
      const say = () => [...maoSay];
      const hand = h('div', { class: 'hand mao-hand' }, g.hand.map((c) => cardEl(c, g.myTurn ? { onclick: () => { const s = say(); maoSay = new Set(); act({ type: 'play', card: c.id, say: s }); } } : { cls: 'dim' })));
      panel = h('div', { class: 'bid-panel mao-panel' },
        h('div', { class: 'mao-head' }, g.top && g.myTurn ? cardEl(g.top, { small: true }) : null, h('h3', null, g.myTurn ? 'Your turn — play on this card' : `Waiting for ${nameOf(g.turn)}…`)),
        g.myTurn ? h('div', { class: 'bid-note' }, maoSay.size ? `You'll say: ${say().map((w) => `“${w}”`).join(' ')} — now tap a card` : 'Tap phrases to say them (if you think you need to), then tap a card.') : null,
        phrases, hand,
        g.myTurn ? h('button', { class: 'btn big', onclick: () => { const s = say(); maoSay = new Set(); act({ type: 'draw', say: s }); } }, '🂠 Draw a card') : null);
    }
    const mine = g.myRules.length && !g.finished ? h('div', { class: 'mao-mine' }, h('b', null, '🤫 Your secret rules: '), g.myRules.join(' · ')) : null;
    const log = h('div', { class: 'log f7-log' }, g.log.slice(-6).map((l) => h('div', null, l)));
    return h('div', { class: 'oh mao' }, info, banner, h('div', { class: 'mao-table' }, pile, seats), mine, panel, log);
  }

  // After each round: scores and Next round. At the end of the game the host chooses: play again or the lobby.
  function f7RoundPanel(g, meIn) {
    const nm = (id) => (id === me ? 'You' : nameOf(id));
    const last = g.history[g.history.length - 1];
    const amHost = room.hostId === me;
    const hostName = player(room.hostId) ? player(room.hostId).name : 'the host';
    const sign = (n) => `${n < 0 ? '' : '+'}${n}`;
    const standings = [...g.order].sort((a, b) => g.totals[b] - g.totals[a]);
    const scores = h('div', { class: 'f7-round' }, standings.map((id) => h('div', null, `${nm(id)}: `, h('b', null, sign(last ? last.scores[id] : 0)), ` → ${g.totals[id]}`)));
    if (g.finished) {
      return h('div', { class: 'bid-panel f7-panel' },
        h('h3', null, g.winners && g.winners.length ? `🏆 ${g.winners.map(nm).join(' & ')} win${g.winners.length > 1 || g.winners[0] === me ? '' : 's'}!` : 'Game over'),
        last ? h('div', { class: 'bid-note' }, `Final scores (last round → total):`) : null, scores,
        amHost ? [h('div', { class: 'f7-ask' }, 'Play another game?'),
          h('div', { class: 'bid-buttons' },
            h('button', { class: 'btn primary big', onclick: () => send('playAgain') }, '🔁 Play again'),
            h('button', { class: 'btn big', onclick: () => send('endGame') }, 'Back to lobby'))]
          : h('div', { class: 'bid-note' }, `Waiting for ${hostName} to choose: play again or go back to the lobby…`));
    }
    const head = h('h3', null, last && last.flip7 ? `🎉 ${nm(last.flip7)} flipped 7!` : `Round ${g.round} is over`);
    return h('div', { class: 'bid-panel f7-panel' }, head, scores, meIn ? h('button', { class: 'btn primary big', onclick: () => act({ type: 'next' }) }, 'Next round ▶') : null);
  }

  // ---------- Flip 7: With a Vengeance ----------
  const F7V_ACTION = { jom: ['☝️', 'Just One More!', '#ffd54f', 'takes the next card, then must stay'], swap: ['🔀', 'Swap', '#81d4fa', ''], steal: ['🫳', 'Steal', '#ce93d8', ''],
    discard: ['🗑️', 'Discard', '#bcaaa4', ''], flip4: ['🔁', 'Flip Four!', '#ffb74d', 'must take the next four cards'] };
  let f7vSwap = null;
  function f7vCard(c, o = {}) {
    const cls = `f7-card ${c.kind === 'num' ? 'num' : c.kind === 'action' ? 'act' : 'mod minus'} ${c.sp ? `sp-${c.sp}` : ''} ${o.big ? 'big' : ''} ${o.pick ? 'pick' : ''} ${o.sel ? 'sel' : ''} ${o.extra || ''}`;
    const style = c.kind === 'num' && !c.sp ? { background: F7_COLORS[c.value] || '#6d4c41' } : c.kind === 'action' ? { background: F7V_ACTION[c.value][2] } : null;
    const text = c.kind === 'num' ? (c.sp === 'zero' ? '0' : c.sp === 'unlucky' ? '7☠' : c.sp === 'lucky' ? '13🍀' : String(c.value)) : c.kind === 'action' ? `${F7V_ACTION[c.value][0]} ${F7V_ACTION[c.value][1]}` : c.text;
    return h(o.onclick ? 'button' : 'span', { class: cls, style, onclick: o.onclick, title: c.text }, text);
  }
  function renderFlip7V() {
    const g = game;
    const meIn = g.order.includes(me);
    const P = g.pending;
    const nm = (id) => (id === me ? 'You' : nameOf(id));
    if (g.last && g.last.n !== f7LastSeen) {
      if (f7LastSeen && soundOn) { if (g.last.what === 'bust' || g.last.what === 'unlucky') mcSound('capture', true); else if (g.last.what === 'flip7') chime(); else mcSound('seed', true); }
      f7LastSeen = g.last.n;
    }
    if (!P || P.kind !== 'swap' || !g.mustChoose) f7vSwap = null;
    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, g.brutal ? '😈 Brutal' : '😠 Vengeance'),
      h('div', { class: 'info-pill' }, 'Round', h('b', null, String(g.round))),
      h('div', { class: 'info-pill' }, 'First to', h('b', null, String(g.target))),
      h('div', { class: 'info-pill' }, 'Cards left', h('b', null, String(g.deckCount))),
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } }, hostBar()));
    let banner = null;
    if (g.last && g.phase !== 'roundEnd' && g.phase !== 'finished') {
      const L = g.last;
      banner = h('div', { class: `f7-last ${L.what || ''}` }, h('span', null, `${nm(L.pid)} drew`), f7vCard({ kind: L.kind, value: L.value, sp: L.sp, text: L.text }, { big: true }),
        L.what === 'bust' ? h('b', null, 'Bust!') : L.what === 'flip7' ? h('b', null, 'FLIP 7!') : L.what === 'unlucky' ? h('b', null, 'Everything else is gone!') : L.what === 'lucky' ? h('b', null, 'Lucky — a second 13!') : null);
    }
    // Which cards can be tapped right now (Steal / Discard / Swap)
    const picking = P && g.mustChoose && P.cards ? P.kind : null;
    const canPick = (pid, id) => picking && P.cards.some((c) => c.pid === pid && c.id === id) && (!f7vSwap || (f7vSwap.pid !== pid));
    const pickCard = (pid, c) => {
      if (picking === 'swap') {
        if (!f7vSwap) { f7vSwap = { pid, id: c.id, text: c.text }; render(); return; }
        const first = f7vSwap; f7vSwap = null;
        act({ type: 'target', card: { pid: first.pid, id: first.id }, card2: { pid, id: c.id } });
        return;
      }
      act({ type: 'target', card: { pid, id: c.id } });
    };
    const rows = g.order.map((id) => {
      const s = g.seats[id];
      const isTurn = g.phase === 'play' && g.turn === id && !P;
      const cardsOf = (list) => list.map((c) => f7vCard(c, {
        pick: canPick(id, c.id), sel: f7vSwap && f7vSwap.pid === id && f7vSwap.id === c.id,
        onclick: canPick(id, c.id) ? () => pickCard(id, c) : null,
        extra: s.status === 'bust' ? 'face-down' : '',
      }));
      const sorted = [...s.nums].sort((a, b) => a.value - b.value);
      return h('div', { class: `f7-row ${id === me ? 'me' : ''} ${isTurn ? 'turn' : ''} ${s.status !== 'in' ? 'out' : ''}` },
        h('div', { class: 'f7-who' },
          h('span', { class: 'dot', style: { background: player(id).color } }),
          h('b', null, nm(id)),
          id === g.dealer ? h('span', { class: 'tag' }, 'Dealer') : null,
          s.zero && !s.flip7 && s.status === 'in' ? h('span', { class: 'f7-status zero' }, '0️⃣ Must hit') : null,
          s.pen15 ? h('span', { class: 'f7-status bust' }, '−15') : null,
          s.status === 'bust' ? h('span', { class: 'f7-status bust' }, '💥 Bust') : s.flip7 ? h('span', { class: 'f7-status flip7' }, '🎉 Flip 7!') : s.status === 'stayed' ? h('span', { class: 'f7-status stayed' }, '✋ Stayed') : null,
          h('span', { class: 'f7-pts' }, h('b', null, String(s.score)), ' this round · ', String(g.totals[id]), ' total')),
        h('div', { class: 'f7-cards' }, cardsOf(sorted), cardsOf(s.mods), !s.nums.length && !s.mods.length ? h('span', { class: 'f7-empty' }, '—') : null));
    });

    let panel = null;
    const riskText = (p) => (p > 0 && p < 0.01 ? 'under 1%' : `about ${Math.round(p * 100)}%`);
    if (g.finished || g.phase === 'roundEnd') {
      panel = f7RoundPanel(g, meIn);
    } else if (P && g.mustChoose) {
      const who = (id) => `${id === me ? 'Me' : nameOf(id)} (${g.seats[id].score} pts${g.seats[id].status === 'stayed' ? ', stayed' : g.seats[id].status === 'bust' ? ', bust' : ''})`;
      let body;
      if (P.kind === 'bonus') {
        body = [h('h3', null, '🎉 You flipped 7! Brutal choice:'),
          h('div', { class: 'f7-targets' }, P.options.map((id) => h('button', { class: `btn ${id === me ? 'primary' : ''} big`, onclick: () => act({ type: 'target', to: id }) }, id === me ? 'Take +15 myself' : `Give ${nameOf(id)} −15`)))];
      } else if (P.kind === 'mod') {
        body = [h('h3', null, 'You drew ', f7vCard(P.card), ' — who gets it?'), h('div', { class: 'bid-note' }, P.card.kind === 'div' ? 'It halves their number total.' : `It takes ${P.card.value} off their score.`),
          h('div', { class: 'f7-targets' }, P.options.map((id) => h('button', { class: `btn ${id === me ? '' : 'primary'} big`, onclick: () => act({ type: 'target', to: id }) }, who(id))))];
      } else if (P.kind === 'jom' || P.kind === 'flip4') {
        const [emo, name, , what] = F7V_ACTION[P.kind];
        body = [h('h3', null, `${emo} You drew ${name} Who gets it?`), h('div', { class: 'bid-note' }, `That player ${what}.`),
          h('div', { class: 'f7-targets' }, P.options.map((id) => h('button', { class: `btn ${id === me ? '' : 'primary'} big`, onclick: () => act({ type: 'target', to: id }) },
            `${who(id)} — bust chance ${riskText(1 - (1 - (g.bust[id] || 0)) ** (P.kind === 'flip4' ? 4 : 1))}`)))];
      } else {
        const [emo, name] = F7V_ACTION[P.kind];
        const how = P.kind === 'steal' ? 'Tap any glowing card to take it.' : P.kind === 'discard' ? 'Tap any glowing card to throw it away (it can be your own).'
          : f7vSwap ? `Now tap a card of another player to swap with ${f7vSwap.pid === me ? 'your' : `${nameOf(f7vSwap.pid)}’s`} ${f7vSwap.text}.` : 'Tap the first card, then a card of a different player.';
        body = [h('h3', null, `${emo} ${name}!`), h('div', { class: 'bid-note' }, how), h('div', { class: 'bid-note small' }, 'A repeat number busts whoever gets it.'),
          f7vSwap ? h('button', { class: 'btn', onclick: () => { f7vSwap = null; render(); } }, 'Pick again') : null];
      }
      panel = h('div', { class: 'bid-panel f7-panel' }, body);
    } else if (P) {
      const what = P.kind === 'bonus' ? 'is deciding: +15 for themself, or −15 for someone' : P.kind === 'mod' ? `is choosing who gets ${P.card.text}` : `is using ${F7V_ACTION[P.kind][1]}`;
      panel = h('div', { class: 'bid-panel f7-panel' }, h('div', { class: 'bid-note' }, `${nameOf(P.by)} ${what}…`));
    } else if (g.myTurn) {
      const s = g.seats[me];
      panel = h('div', { class: 'bid-panel f7-panel f7-turn' },
        h('h3', null, `Your turn — you have ${s.score} points`),
        s.nums.length || s.mods.length ? h('div', { class: 'f7-cards f7-mine' }, [...s.nums].sort((a, b) => a.value - b.value).map((c) => f7vCard(c)), s.mods.map((c) => f7vCard(c))) : null,
        h('div', { class: 'bid-buttons' },
          h('button', { class: 'btn primary big', onclick: () => act({ type: 'hit' }) }, '🃏 Hit (take a card)'),
          h('button', { class: 'btn big', disabled: s.zero, onclick: () => act({ type: 'stay' }) }, s.zero ? '✋ Can’t stay (The Zero)' : `✋ Stay (keep ${s.score})`)),
        h('div', { class: 'bid-note' }, s.nums.length ? `Chance the next card busts you: ${riskText(g.bust[me] || 0)}` : 'No risk yet — you have no numbers.'));
    } else if (g.turn) {
      panel = h('div', { class: 'bid-panel f7-panel' }, h('div', { class: 'bid-note' }, `Waiting for ${nameOf(g.turn)}…`));
    }
    const log = h('div', { class: 'log f7-log' }, g.log.slice(-6).map((l) => h('div', null, l)));
    return h('div', { class: 'oh f7' }, info, banner, h('div', { class: 'f7-table' }, rows), panel, log);
  }

  // ---------- The Oregon Trail ----------
  // An Apple II-style screen: a picture on top (canvas, chunky pixels) and plain text below.
  const OA = window.OregonArt;
  let otPanel = null; // 'supplies' | 'map' | 'talk' | 'buy' | 'trade' | 'give' | 'rations'
  let otTalk = 0;
  let otOffset = 0; // server clock - our clock
  let otRaf = null;
  let otCanvas = null;
  let otHuntCanvas = null;
  let otLocalShots = [];
  let otLastMsgs = '';
  let otAdvice = null;
  let otGive = { to: null, item: 'food', qty: 50 };
  const OT_ITEMS = [
    ['oxen', 'Oxen', 2, 'yoke (2 oxen)'], ['food', 'Food', 50, 'lb'], ['clothing', 'Clothing', 1, 'set'], ['ammo', 'Bullets', 20, 'box of 20'],
    ['wheel', 'Wagon wheels', 1, ''], ['axle', 'Wagon axles', 1, ''], ['tongue', 'Wagon tongues', 1, ''],
  ];
  const OT_MONTHS = [['mar', 'March'], ['apr', 'April'], ['may', 'May'], ['jun', 'June'], ['jul', 'July']];
  const money2 = (n) => `$${Number(n).toFixed(2)}`;
  const otWagon = (g, id) => g.wagons.find((w) => w.id === (id || g.myWagon)) || g.wagons[0];
  const otLead = (w) => (w.owners.length ? player(w.owners[0]).name : `${(w.people.find((p) => p.alive) || w.people[0]).name}`);

  function otSound(kind) {
    if (!soundOn) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtx = audioCtx || new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const t0 = audioCtx.currentTime;
      const tone = (f, at, dur, vol = 0.07, type = 'square') => {
        const o = audioCtx.createOscillator();
        const gn = audioCtx.createGain();
        o.type = type;
        o.frequency.value = f;
        gn.gain.setValueAtTime(vol, t0 + at);
        gn.gain.setValueAtTime(0.0001, t0 + at + dur);
        o.connect(gn).connect(audioCtx.destination);
        o.start(t0 + at);
        o.stop(t0 + at + dur + 0.02);
      };
      if (kind === 'msg') tone(988, 0, 0.07);
      else if (kind === 'shot') { tone(180, 0, 0.04, 0.12, 'sawtooth'); tone(90, 0.04, 0.06, 0.08, 'sawtooth'); }
      else if (kind === 'hit') { tone(660, 0, 0.05); tone(880, 0.06, 0.08); }
      else if (kind === 'die') [392, 349, 311, 262].forEach((f, i) => tone(f, i * 0.28, 0.25, 0.06));
      else if (kind === 'tune') {
        // "Oh! Susanna" (Stephen Foster, 1848 — the year of this journey)
        const C = 523, D = 587, E = 659, G = 784, A = 880;
        const notes = [[C, 1], [D, 1], [E, 2], [G, 2], [G, 1.5], [A, 0.5], [G, 2], [E, 2], [C, 1.5], [D, 0.5], [E, 2], [E, 2], [D, 2], [C, 2], [D, 4]];
        let at = 0;
        for (const [f, d] of notes) { tone(f, at, d * 0.13 - 0.02, 0.05); at += d * 0.13; }
      }
    } catch { /* sound is optional */ }
  }

  function otCanvasFor(cw, ch) {
    const c = h('canvas', { width: cw, height: ch, class: 'ot-pic' });
    c.getContext('2d').imageSmoothingEnabled = false;
    return c;
  }
  function otAnimalX(a, t) {
    const s = (t - a.t0) / 1000;
    if (s < 0) return null;
    const x = a.dir > 0 ? -24 + a.speed * s : 280 + 24 - a.speed * s;
    return x < -30 || x > 310 ? null : x;
  }
  function otDraw() {
    const g = game;
    if (!g || g.type !== 'oregon') { otRaf = null; return; }
    const t = Date.now();
    if (otCanvas && otCanvas.isConnected) {
      const ctx = otCanvas.getContext('2d');
      const m = g.msg;
      const atScene = g.scene || 'pass';
      if (g.phase === 'travel') OA.travel(ctx, g, t, true);
      else if (g.phase === 'setup' || g.phase === 'store') OA.place(ctx, 'town', t);
      else if (g.phase === 'river') OA.river(ctx, t, 0.02);
      else if (g.phase === 'finished') { if (g.won) OA.place(ctx, 'valley', t); else OA.tomb(ctx); }
      else if (g.phase === 'event' && m) {
        if (m.tomb) OA.tomb(ctx);
        else if (m.arrive) OA.place(ctx, m.scene || atScene, t, g.rain);
        else if (m.river) OA.river(ctx, t, 0.5, /tipped|swamped|rock/.test(m.text));
        else if (m.ferry) OA.river(ctx, t, ((t % 4000) / 4000));
        else if (m.hunt) OA.huntField(ctx, true, t);
        else if (g.at) OA.place(ctx, atScene, t, g.rain);
        else OA.travel(ctx, g, t, false);
      } else if (g.at) OA.place(ctx, atScene, t, g.rain);
      else OA.travel(ctx, g, t, false);
    }
    if (otHuntCanvas && otHuntCanvas.isConnected && g.hunt) otDrawHunt(otHuntCanvas.getContext('2d'), g, t);
    otRaf = requestAnimationFrame(otDraw);
  }
  function otHunterXY(g, pid) { const i = g.order.indexOf(pid); return [Math.round(((i + 1) * 280) / (g.order.length + 1)), 174]; }
  function otDrawHunt(ctx, g, now) {
    const H = g.hunt;
    const t = now + otOffset - H.startAt;
    OA.huntField(ctx, H.plains, now);
    for (const a of H.animals) {
      const x = a.dead ? a.dead.x : otAnimalX(a, t);
      if (x == null) continue;
      OA.animal(ctx, a, x, now);
    }
    const cols = ['W', 'O', 'B', 'V', 'G', 'W'];
    g.order.forEach((p, i) => { const [x, y] = otHunterXY(g, p); OA.hunter(ctx, x, y, H.done[p] ? '#555' : cols[i % 6]); });
    const shots = [...H.shots.map((s) => ({ ...s, at: s.at })), ...otLocalShots.map((s) => ({ ...s, at: s.at - H.startAt }))];
    for (const s of shots) {
      const age = t - s.at;
      if (age < 0 || age > 250) continue;
      const [hx, hy] = otHunterXY(g, s.by);
      const n = 24;
      for (let i = 0; i < n; i += 2) OA.px(ctx, hx + ((s.x - hx) * i) / n, hy + ((s.y - hy) * i) / n, 1, 1, 'W');
      OA.px(ctx, s.x - 2, s.y - 2, 5, 5, s.hit != null ? 'O' : 'W');
    }
    otLocalShots = otLocalShots.filter((s) => now + otOffset - s.at < 400);
    // A countdown before the animals come out
    if (t < 0) {
      const n = Math.ceil(-t / 1000);
      ctx.fillStyle = '#000'; ctx.fillRect(110, 80, 60, 24);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 16px monospace'; ctx.textAlign = 'center'; ctx.fillText(String(n), 140, 98);
    }
  }
  function otStartLoop() { if (!otRaf) otRaf = requestAnimationFrame(otDraw); }

  // Space bar / Enter / number keys, like the original
  document.addEventListener('keydown', (e) => {
    if (!game || game.type !== 'oregon' || game.finished) return;
    if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if (e.key === ' ' || e.key === 'Enter') {
      if (game.phase === 'event') { e.preventDefault(); act({ type: 'continue', n: game.msgCount }); }
      else if (game.phase === 'travel' && game.order.includes(me)) { e.preventDefault(); act({ type: 'stop' }); }
      return;
    }
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= 9 && game.vote) {
      const o = game.vote.options[n - 1];
      if (o && !o.disabled) { e.preventDefault(); act({ type: 'vote', key: o.key }); }
    }
  });

  function otStatus(g) {
    const w = otWagon(g);
    const lines = [
      ['Date', g.dateText],
      ['Weather', `${g.weather}${g.rain && g.rain !== 'none' ? ` (${g.rain === 'heavy' ? 'heavy rain' : g.rain === 'light' ? 'rain' : g.rain})` : ''}`],
      ['Health', w.health + (g.opts.mode === 'train' ? ' (your wagon)' : '')],
      ['Food', `${w.food.toLocaleString('en-US')} pounds`],
      g.next ? ['Next landmark', `${g.toNext} miles`] : null,
      ['Miles traveled', `${g.miles.toLocaleString('en-US')} miles`],
    ].filter(Boolean);
    return h('div', { class: 'ot-status' }, lines.map(([k, val]) => h('div', null, h('span', { class: 'k' }, `${k}:`), ` ${val}`)));
  }
  function otChoices(g, options, onPick, picks, mine) {
    return h('div', { class: 'ot-choices' }, options.map((o, i) => {
      const who = picks ? Object.entries(picks).filter(([, k]) => k === o.key).map(([p]) => p) : [];
      return h('button', { class: `ot-choice ${mine === o.key ? 'mine' : ''}`, disabled: !!o.disabled || !g.order.includes(me), onclick: () => onPick(o.key) },
        h('span', null, `${i + 1}. ${o.label}`),
        o.disabled ? h('span', { class: 'ot-why' }, ` — ${o.disabled}`) : null,
        who.length ? h('span', { class: 'ot-votes' }, who.map((p) => h('span', { class: 'ot-voter', style: { background: player(p).color } }, nameOf(p)))) : null);
    }));
  }
  function otWaiting(g) {
    const names = g.waiting.filter((p) => p !== me).map(nameOf);
    if (!names.length) return null;
    return h('div', { class: 'ot-wait' }, `Waiting for ${names.join(', ')}…`);
  }

  function otSetup(g) {
    const s = g.mySetup || {};
    const family = g.opts.mode === 'family';
    const picks = (k) => Object.fromEntries(Object.entries(g.setup).filter(([, v]) => v && v[k]).map(([p, v]) => [p, v[k]]));
    const occ = Object.entries(g.occupations).map(([k, o]) => ({ key: k, label: `Be ${o.name} ($${o.money})` }));
    const months = OT_MONTHS.map(([k, n]) => ({ key: k, label: n }));
    return h('div', { class: 'ot-text' },
      h('p', null, 'Many kinds of people made the trip to Oregon.'),
      h('p', null, family ? 'Your family must decide: you will be…' : 'What will you be? (Each wagon picks for itself.)'),
      otChoices(g, occ, (k) => act({ type: 'setup', occ: k }), family ? picks('occ') : (s.occ ? { [me]: s.occ } : {}), s.occ),
      h('button', { class: 'ot-link', onclick: () => { otAdvice = otAdvice === 'occ' ? null : 'occ'; render(); } }, 'What is the difference?'),
      otAdvice === 'occ' ? h('p', { class: 'ot-advice' }, 'Traveling to Oregon isn’t easy! The more money you have, the better supplies you can buy. But a farmer gets three times the points for reaching Oregon, a carpenter twice as many, and a banker none extra. (Farmers and carpenters also tend to be good at fixing things.)') : null,
      h('p', { style: { marginTop: '14px' } }, 'It is 1848. Your jumping-off place for Oregon is Independence, Missouri. Which month will you leave?'),
      otChoices(g, months, (k) => act({ type: 'setup', month: k }), picks('month'), s.month),
      h('button', { class: 'ot-link', onclick: () => { otAdvice = otAdvice === 'month' ? null : 'month'; render(); } }, 'Ask for advice'),
      otAdvice === 'month' ? h('p', { class: 'ot-advice' }, 'Leave too early and there won’t be enough grass for your oxen, and the rivers will be high with spring rain. Leave too late and you may be caught in the snow in the mountains before you reach Oregon. Most wagons left in April or May.') : null,
      otWaiting(g));
  }

  function otStore(g) {
    const w = otWagon(g);
    const left = w.money - w.cartCost;
    const rows = OT_ITEMS.map(([k, label, step, unit]) => {
      const q = w.cart[k];
      const price = g.prices[k] * (k === 'oxen' ? 2 : k === 'ammo' ? 20 : 1);
      const shown = k === 'oxen' ? `${q / 2} yoke` : k === 'ammo' ? `${q} (${q / 20} boxes)` : String(q);
      return h('tr', null,
        h('td', null, label, h('div', { class: 'ot-unit' }, `${money2(price)}${unit ? ` per ${unit}` : ' each'}`)),
        h('td', { class: 'ot-qty' },
          h('button', { class: 'ot-btn', disabled: !q, onclick: () => act({ type: 'cart', item: k, qty: Math.max(0, q - step) }) }, '−'),
          h('span', null, shown),
          h('button', { class: 'ot-btn', onclick: () => act({ type: 'cart', item: k, qty: q + step }) }, '+'),
          k === 'food' ? h('button', { class: 'ot-btn', onclick: () => act({ type: 'cart', item: k, qty: q + 250 }) }, '+250') : null),
        h('td', { class: 'ot-r' }, money2(q * g.prices[k])));
    });
    const family = g.opts.mode === 'family';
    const readyMine = family ? (w.readyBy || {})[me] : w.ready;
    const others = family ? g.order.map((p) => `${nameOf(p)} ${(w.readyBy || {})[p] ? '✓' : '…'}`) : g.wagons.filter((x) => x.owners.length).map((x) => `${otLead(x)} ${x.ready ? '✓' : '…'}`);
    return h('div', { class: 'ot-text' },
      h('p', { class: 'ot-title' }, 'General Store — Independence, Missouri'),
      h('p', null, `${g.dateText}. ${family ? 'Your family has' : 'You have'} ${money2(w.money)} to spend.`),
      h('p', { class: 'ot-advice' }, 'The storekeeper says: “You’ll need oxen to pull your wagon — I recommend at least three yoke. Take 200 pounds of food for each person, two sets of clothing each, plenty of bullets for hunting, and a spare wheel, axle and tongue.”'),
      h('table', { class: 'ot-store' }, h('tbody', null, rows)),
      h('div', { class: 'ot-bill' }, `Total bill: ${money2(w.cartCost)}   ·   Money left: ${money2(left)}`),
      h('div', { class: 'ot-row' },
        h('button', { class: 'ot-btn wide', onclick: () => act({ type: 'suggest' }) }, 'Fill the list for me'),
        h('button', { class: `ot-btn wide ${readyMine ? 'on' : ''}`, onclick: () => act({ type: 'ready', on: !readyMine }) }, readyMine ? '✓ Ready to leave (tap to change)' : 'Ready to leave')),
      h('div', { class: 'ot-wait' }, `Ready: ${others.join(' · ')}`));
  }

  function otPanelView(g) {
    const w = otWagon(g);
    const canAct = g.order.includes(me);
    if (otPanel === 'supplies') {
      return h('div', { class: 'ot-panel' }, g.wagons.map((x) => h('div', { class: 'ot-wagon' },
        h('div', { class: 'ot-title' }, g.opts.mode === 'family' ? 'Your supplies' : `${otLead(x)}’s wagon${x.id === g.myWagon ? ' (yours)' : ''}`),
        h('div', { class: 'ot-grid' },
          h('div', null, `Money: ${money2(x.money)}`), h('div', null, `Oxen: ${x.oxen}`),
          h('div', null, `Sets of clothing: ${x.clothing}`), h('div', null, `Bullets: ${x.ammo}`),
          h('div', null, `Wagon wheels: ${x.wheel}`), h('div', null, `Wagon axles: ${x.axle}`),
          h('div', null, `Wagon tongues: ${x.tongue}`), h('div', null, `Pounds of food: ${x.food}`),
          h('div', null, `Rations: ${x.rations === 'bare' ? 'bare bones' : x.rations}`), h('div', null, `Health: ${x.health}`)),
        h('div', { class: 'ot-people' }, x.people.map((p) => h('span', { class: p.alive ? (p.sick ? 'sick' : '') : 'dead' }, `${p.alive ? '' : '✝ '}${p.name}${p.sick ? ` (${p.sick})` : ''}`))))));
    }
    if (otPanel === 'map') {
      const c = otCanvasFor(280, 160);
      OA.map(c.getContext('2d'), g);
      return h('div', { class: 'ot-panel' }, c, h('div', { class: 'ot-advice' }, `Traveled ${g.miles} of about 2,000 miles. Orange: the way you came.`));
    }
    if (otPanel === 'talk') {
      const lines = g.talk || [];
      if (!lines.length) return h('div', { class: 'ot-panel' }, 'There’s nobody around to talk to.');
      const i = otTalk % lines.length;
      return h('div', { class: 'ot-panel' }, h('p', null, lines[i]),
        lines.length > 1 ? h('button', { class: 'ot-btn', onclick: () => { otTalk += 1; render(); } }, 'Talk to someone else') : null);
    }
    if (otPanel === 'buy' && g.price) {
      const sets = { oxen: [2], food: [50, 200], clothing: [1, 5], ammo: [20, 100], wheel: [1], axle: [1], tongue: [1] };
      return h('div', { class: 'ot-panel' },
        h('div', { class: 'ot-title' }, `${g.atName} — prices are ${g.price === 1 ? 'the same as Independence' : `${Math.round((g.price - 1) * 100)}% higher than Independence`}`),
        h('div', null, `You have ${money2(w.money)}.`),
        h('div', { class: 'ot-buy' }, OT_ITEMS.map(([k, label]) => h('div', null, h('span', null, label),
          sets[k].map((q) => h('button', { class: 'ot-btn', disabled: !canAct, onclick: () => act({ type: 'buy', item: k, qty: q }) }, `+${k === 'oxen' ? '1 yoke' : q} (${money2(g.prices[k] * q * g.price)})`))))));
    }
    if (otPanel === 'trade') {
      const o = w.offer;
      const txt = (x) => `${x.qty} ${({ oxen: x.qty === 1 ? 'ox' : 'oxen', food: 'pounds of food', clothing: x.qty === 1 ? 'set of clothing' : 'sets of clothing', ammo: 'bullets', wheel: x.qty === 1 ? 'wagon wheel' : 'wagon wheels', axle: x.qty === 1 ? 'wagon axle' : 'wagon axles', tongue: x.qty === 1 ? 'wagon tongue' : 'wagon tongues' })[x.item]}`;
      return h('div', { class: 'ot-panel' },
        o && !o.done ? h('div', null, h('p', null, `A traveler would like ${txt(o.want)}. In exchange, they will give you ${txt(o.give)}.`), h('p', null, `You have ${w[o.want.item]}. Are you willing to trade?`),
          h('div', { class: 'ot-row' }, h('button', { class: 'ot-btn', disabled: !canAct, onclick: () => act({ type: 'tradeAnswer', yes: true }) }, 'Yes'), h('button', { class: 'ot-btn', disabled: !canAct, onclick: () => act({ type: 'tradeAnswer', yes: false }) }, 'No')))
          : o ? h('p', null, o.done === 'yes' ? 'It’s a deal! Nobody else wants to trade today.' : 'Nobody else wants to trade today.')
            : h('button', { class: 'ot-btn wide', disabled: !canAct, onclick: () => act({ type: 'trade' }) }, 'Look for someone to trade with'));
    }
    if (otPanel === 'rations') {
      return h('div', { class: 'ot-panel' }, h('p', null, 'How much will your family eat each day?'),
        otChoices(g, [{ key: 'filling', label: 'Filling — meals are large and generous (3 lb a person)' }, { key: 'meager', label: 'Meager — meals are small, but adequate (2 lb)' }, { key: 'bare', label: 'Bare bones — meals are very small; everyone stays hungry (1 lb)' }], (k) => act({ type: 'rations', level: k }), null, w.rations));
    }
    if (otPanel === 'give') {
      const others = g.wagons.filter((x) => x.id !== w.id && x.people.some((p) => p.alive));
      if (!others.length) return h('div', { class: 'ot-panel' }, 'There are no other wagons to share with.');
      if (!others.some((x) => x.id === otGive.to)) otGive.to = others[0].id;
      const sel = h('select', { onchange: (e) => { otGive.to = e.target.value; } }, others.map((x) => h('option', { value: x.id }, `${otLead(x)}’s wagon (food ${x.food}, oxen ${x.oxen})`)));
      sel.value = otGive.to;
      const qs = { food: [25, 100], oxen: [1], clothing: [1], ammo: [20], wheel: [1], axle: [1], tongue: [1], money: [5, 20] };
      return h('div', { class: 'ot-panel' }, h('p', null, 'Share supplies with another wagon:'), sel,
        h('div', { class: 'ot-buy' }, Object.entries(qs).map(([k, list]) => h('div', null, h('span', null, k === 'ammo' ? 'Bullets' : k === 'money' ? 'Money' : k[0].toUpperCase() + k.slice(1)),
          list.map((q) => h('button', { class: 'ot-btn', disabled: !canAct || (w[k] || 0) < q, onclick: () => act({ type: 'give', to: otGive.to, item: k, qty: q }) }, `Give ${k === 'money' ? `$${q}` : q}`))))));
    }
    return null;
  }

  function otTools(g) {
    const train = g.opts.mode === 'train';
    const tools = [['supplies', 'Check supplies'], ['map', 'Look at map'], g.at && g.talk && g.talk.length ? ['talk', 'Talk to people'] : null,
      g.price ? ['buy', 'Buy supplies'] : null, ['trade', 'Attempt to trade'], train ? ['rations', 'Change your rations'] : null, train ? ['give', 'Share with a wagon'] : null].filter(Boolean);
    return h('div', null, h('div', { class: 'ot-tools' }, tools.map(([k, label]) => h('button', { class: `ot-btn ${otPanel === k ? 'on' : ''}`, onclick: () => { otPanel = otPanel === k ? null : k; render(); } }, label))), otPanelView(g));
  }

  function otHunt(g) {
    if (!otHuntCanvas) {
      otHuntCanvas = otCanvasFor(280, 192);
      otHuntCanvas.classList.add('ot-hunt');
      const shoot = (ev) => {
        const G = game;
        if (!G || G.phase !== 'hunt' || !G.hunt || !G.order.includes(me)) return;
        ev.preventDefault();
        const r = otHuntCanvas.getBoundingClientRect();
        const x = ((ev.clientX - r.left) / r.width) * 280;
        const y = ((ev.clientY - r.top) / r.height) * 192;
        const t = Date.now() + otOffset - G.hunt.startAt;
        if (t < 0 || G.hunt.done[me]) return;
        if (otWagon(G).ammo <= 0) { toast('You’re out of bullets!'); return; }
        let target = null;
        for (const a of G.hunt.animals) {
          if (a.dead) continue;
          const ax = otAnimalX(a, t);
          if (ax == null) continue;
          const A = OA.ANIMALS[a.kind];
          if (Math.abs(x - ax) <= A.w + 5 && y >= a.y - A.rows.length * 2 - 6 && y <= a.y + 5) { target = a; break; }
        }
        otLocalShots.push({ by: me, x, y, at: Date.now() + otOffset, hit: target ? target.id : null });
        otSound(target ? 'hit' : 'shot');
        act({ type: 'shoot', x: Math.round(x), y: Math.round(y), animal: target ? target.id : undefined });
      };
      otHuntCanvas.addEventListener('pointerdown', shoot);
    }
    const H = g.hunt;
    const w = otWagon(g);
    const mine = H.kills[me] || 0;
    const team = Object.values(H.kills).reduce((s, x) => s + x, 0);
    const secs = Math.max(0, Math.ceil((H.endAt - (Date.now() + otOffset)) / 1000));
    return h('div', null, otHuntCanvas,
      h('div', { class: 'ot-status' },
        h('div', null, h('span', { class: 'k' }, 'Bullets:'), ` ${w.ammo}`),
        h('div', null, h('span', { class: 'k' }, 'You shot:'), ` ${mine} pounds`),
        g.order.length > 1 ? h('div', null, h('span', { class: 'k' }, 'Everyone:'), ` ${team} pounds`) : null,
        h('div', null, h('span', { class: 'k' }, 'Time left:'), ` about ${secs} seconds`)),
      h('p', { class: 'ot-advice' }, 'Tap or click an animal to shoot. Each shot uses one bullet. Each hunter can carry about 100 pounds of meat back to the wagon.'),
      H.done[me] ? h('div', { class: 'ot-wait' }, 'You’re back at the wagon. Waiting for the other hunters…')
        : h('button', { class: 'ot-btn wide', onclick: () => act({ type: 'huntDone' }) }, 'Done hunting'));
  }

  function otScore(g) {
    if (!g.won) return h('div', { class: 'ot-text' }, h('p', { class: 'ot-title' }, 'Your journey has ended.'), h('p', null, g.result));
    return h('div', { class: 'ot-text' },
      h('p', { class: 'ot-title' }, 'Congratulations! You have made it to Oregon!'),
      h('p', null, g.result),
      h('table', { class: 'ot-store' }, h('tbody', null,
        g.score.map((s) => { const w = otWagon(g, s.id); return h('tr', null, h('td', null, g.opts.mode === 'family' ? 'Your family' : `${otLead(w)}’s wagon`), h('td', null, s.alive ? `${s.alive} alive, health ${s.health}${s.mult > 1 ? `, ${s.mult}× bonus (${g.occupations[w.occ].short.toLowerCase()})` : ''}` : 'nobody made it'), h('td', { class: 'ot-r' }, String(s.points))); }),
        h('tr', null, h('td', null, h('b', null, 'Team score')), h('td', null), h('td', { class: 'ot-r' }, h('b', null, g.total.toLocaleString('en-US')))))));
  }

  function renderOregon() {
    const g = game;
    otOffset = g.now - stateAt;
    if (!otCanvas) otCanvas = otCanvasFor(280, 120);
    otStartLoop();
    // Little beeps for news, a tune on arrival in Oregon
    const sig = `${g.phase}|${g.msgCount}|${g.msg ? g.msg.text : ''}`;
    if (sig !== otLastMsgs) {
      if (g.phase === 'event' && g.msg) otSound(g.msg.tomb ? 'die' : g.msg.arrive === 'willamette' ? 'tune' : 'msg');
      otLastMsgs = sig;
    }
    if (g.phase !== 'menu' && g.phase !== 'river' && g.phase !== 'fork' && otPanel !== 'supplies' && otPanel !== 'map') otPanel = null;
    if (g.phase !== 'hunt') otLocalShots = [];
    const watching = !g.order.includes(me);
    let body;
    if (g.phase === 'setup') body = otSetup(g);
    else if (g.phase === 'store') body = otStore(g);
    else if (g.phase === 'hunt' && g.hunt) body = otHunt(g);
    else if (g.phase === 'finished') body = otScore(g);
    else if (g.phase === 'travel') {
      body = h('div', null, otStatus(g),
        g.delay > 0 ? h('div', { class: 'ot-wait' }, `Held up by ${g.delayWhy || 'trouble'}…`) : null,
        h('button', { class: 'ot-btn wide ot-space', disabled: watching, onclick: () => act({ type: 'stop' }) }, 'Press SPACE BAR or tap here to size up the situation'),
        otTools(g));
    } else if (g.phase === 'event' && g.msg) {
      const m = g.msg;
      body = h('div', { class: 'ot-text' },
        m.arrive ? h('p', { class: 'ot-title' }, m.place || g.atName || '') : null,
        m.arrive ? h('p', null, g.dateText) : null,
        m.tomb ? h('p', { class: 'ot-title' }, `Here lies ${m.tomb}`) : null,
        h('p', { class: 'ot-msg' }, m.text),
        h('button', { class: 'ot-btn wide ot-space', disabled: watching, onclick: () => act({ type: 'continue', n: g.msgCount }) }, g.msgCount > 1 ? `Press SPACE BAR to continue (${g.msgCount - 1} more)` : 'Press SPACE BAR to continue'));
    } else if (g.phase === 'river' && g.river) {
      const R = g.river;
      const train = g.opts.mode === 'train';
      const w = otWagon(g);
      body = h('div', { class: 'ot-text' },
        h('p', { class: 'ot-title' }, g.atName), h('p', null, g.dateText),
        h('p', null, `You must cross the river in order to continue. The river at this point is currently ${R.width} feet across, and ${R.depth} feet deep in the middle.`),
        h('p', { class: 'ot-advice' }, 'Fording is usually safe in water 2½ feet deep or less. Floating the wagon works in deeper water, but it can tip over.' + (R.ferry ? ` A ferry costs $${R.ferry} and is the safest way, but you may have to wait.` : '') + (R.guide ? ' A local guide knows the safe places to cross.' : '')),
        train ? h('div', null,
          h('p', null, 'How will your wagon cross? (If most wagons choose to wait, the whole train waits a day.)'),
          otChoices(g, R.options, (k) => act({ type: 'cross', key: k }), null, R.picks[w.id]),
          h('div', { class: 'ot-wait' }, g.wagons.filter((x) => x.owners.length && x.people.some((p) => p.alive)).map((x) => `${otLead(x)} ${R.picks[x.id] ? '✓' : '…'}`).join(' · ')))
          : h('div', null, h('p', null, 'What would you like to do?'), otChoices(g, g.vote.options, (k) => act({ type: 'vote', key: k }), g.vote.picks, g.vote.mine), otWaiting(g)),
        otTools(g));
    } else if (g.vote) {
      body = h('div', null,
        g.at ? h('div', { class: 'ot-text' }, h('p', { class: 'ot-title' }, g.atName)) : null,
        otStatus(g),
        h('div', { class: 'ot-text' }, h('p', null, g.vote.prompt + (g.order.length > 1 ? ' (Everyone votes.)' : '')),
          otChoices(g, g.vote.options, (k) => act({ type: 'vote', key: k }), g.order.length > 1 ? g.vote.picks : null, g.vote.mine), otWaiting(g)),
        otTools(g));
    } else body = h('div', { class: 'ot-text' }, h('p', null, '…'));

    const crew = g.wagons.map((w) => h('div', { class: 'ot-crew' }, h('b', null, g.opts.mode === 'family' ? 'Your party' : `${otLead(w)}’s wagon`), ` · ${w.health}`,
      h('div', { class: 'ot-people' }, w.people.map((p) => h('span', { class: p.alive ? (p.sick ? 'sick' : '') : 'dead' }, `${p.alive ? '' : '✝ '}${p.name}`)))));
    return h('div', { class: 'oh' },
      h('div', { class: 'ot' },
        h('div', { class: 'ot-screen' }, g.phase === 'hunt' ? null : otCanvas, body),
        h('div', { class: 'ot-side' },
          h('div', { class: 'ot-pills' }, h('span', { class: 'info-pill' }, g.opts.mode === 'family' ? '👪 One wagon' : '🐂 Wagon train'), h('span', { class: 'info-pill' }, `Pace: ${g.pace}`)),
          crew,
          h('div', { class: 'wp-log' }, g.log.map((l) => h('div', null, l))),
          watching ? h('div', { class: 'wait-note' }, 'You’re watching this journey.') : null,
          h('div', null, hostBar()))));
  }

  // ---------- Risk ----------
  let rkSel = null; // selected territory (attack from / fortify from)
  let rkTarget = null; // attack target / fortify destination
  let rkStep = 1; // how many armies one tap places: 1, 5 or 'all'
  let rkCardSel = [];
  let rkDice = 3;
  let rkMoveN = null;
  let rkKey = '';
  let rkView = store.get('fgn_rk_view') === 'list' ? 'list' : 'map';
  let rkZoom = false;
  const RK_NEUTRAL = '#8d8d8d';
  const RK_CARD = { infantry: '🪖', cavalry: '🐎', artillery: '💣', wild: '⭐' };
  const RK_PHASE = { pick: 'picking a territory', setupPlace: 'placing armies', reinforce: 'reinforcing', attack: 'attacking', occupy: 'moving in', fortify: 'fortifying' };
  function rkHull(pts) {
    const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = []; for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
    const upper = []; for (const q of [...p].reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
    return lower.slice(0, -1).concat(upper.slice(0, -1));
  }
  // A lighter or darker version of a continent's color for each of its territories
  // (k is a shade level 0–3, picked so that neighbors look different)
  const RK_LEVELS = [-0.26, -0.06, 0.14, 0.32];
  function rkShade(hex, k) {
    const v = parseInt(hex.slice(1), 16);
    let r = (v >> 16) & 255; let gg = (v >> 8) & 255; let b = v & 255;
    const f = RK_LEVELS[k % RK_LEVELS.length];
    const mix = (c) => Math.round(f >= 0 ? c + (255 - c) * f : c * (1 + f));
    r = mix(r); gg = mix(gg); b = mix(b);
    return `rgb(${r},${gg},${b})`;
  }
  function renderRisk() {
    const g = game;
    const M = g.map;
    const T = M.territories;
    const key = `${g.current}|${g.phase}|${g.round}`;
    if (key !== rkKey) { rkKey = key; rkSel = null; rkTarget = null; rkCardSel = []; rkMoveN = null; }
    const mineT = (t) => g.owner[t] === me;
    const colorOf = (p) => (p === 'neutral' ? RK_NEUTRAL : p ? player(p).color : '#3b3f4a');
    const who = (p) => (p === 'neutral' ? 'Neutral' : p === me ? 'You' : nameOf(p));
    const tn = (t) => T[t].name;
    const my = g.myTurn;
    const reach = (from) => {
      const seen = new Set([from]); const q = [from];
      while (q.length) { const r = q.shift(); for (const n of M.neighbors[r]) if (!seen.has(n) && mineT(n)) { seen.add(n); q.push(n); } }
      seen.delete(from); return seen;
    };
    // Which territories light up
    let lit = new Set();
    if (my) {
      if (g.phase === 'pick') T.forEach((_, t) => { if (g.owner[t] === null) lit.add(t); });
      else if ((g.phase === 'setupPlace' || g.phase === 'reinforce') && !g.mustTrade) T.forEach((_, t) => { if (mineT(t)) lit.add(t); });
      else if (g.phase === 'attack') {
        if (rkSel !== null) M.neighbors[rkSel].forEach((n) => { if (!mineT(n)) lit.add(n); });
        else T.forEach((_, t) => { if (mineT(t) && g.armies[t] >= 2 && M.neighbors[t].some((n) => !mineT(n))) lit.add(t); });
      } else if (g.phase === 'fortify') {
        if (rkSel !== null) lit = reach(rkSel);
        else T.forEach((_, t) => { if (mineT(t) && g.armies[t] >= 2 && reach(t).size) lit.add(t); });
      }
    }
    const tap = (t) => {
      if (!my) return;
      if (g.phase === 'pick') { if (g.owner[t] === null) act({ type: 'pick', t }); return; }
      if (g.phase === 'setupPlace' || g.phase === 'reinforce') {
        if (!mineT(t) || g.mustTrade) return;
        const n = rkStep === 'all' ? g.myPool : Math.min(rkStep, g.myPool);
        act({ type: 'place', t, n });
        return;
      }
      if (g.phase === 'attack') {
        if (rkSel !== null && t !== rkSel && M.neighbors[rkSel].includes(t) && !mineT(t)) { rkTarget = t; rkDice = 3; }
        else if (mineT(t) && g.armies[t] >= 2 && t !== rkSel) { rkSel = t; rkTarget = null; }
        else { rkSel = null; rkTarget = null; }
        render(); return;
      }
      if (g.phase === 'fortify') {
        if (rkSel !== null && t !== rkSel && reach(rkSel).has(t)) { rkTarget = t; rkMoveN = g.armies[rkSel] - 1; }
        else if (mineT(t) && g.armies[t] >= 2 && t !== rkSel) { rkSel = t; rkTarget = null; }
        else { rkSel = null; rkTarget = null; }
        render();
      }
    };

    // ---- The map ----
    // The Classic World map drawn from real coastlines (public/risk-geo.js)
    function rkWorldMap(geo) {
      const svgEl = S('svg', { viewBox: '0 0 1000 620', width: 1000, height: 620, preserveAspectRatio: 'xMidYMid meet', class: 'rk-map rk-world' });
      svgEl.appendChild(S('rect', { x: 0, y: 0, width: 1000, height: 620, class: 'rk-ocean' }));
      const at = (t) => geo.labels[T[t].name] || [T[t].x, T[t].y];
      // Sea routes (drawn under the land, so they only show over water)
      const links = S('g', { class: 'rk-links' });
      for (const [a, b, kind] of M.edges) {
        const [ax, ay] = at(a); const [bx, by] = at(b);
        if (kind === 'wrap') {
          const [l, r] = ax < bx ? [[ax, ay], [bx, by]] : [[bx, by], [ax, ay]];
          links.appendChild(S('path', { d: `M${l[0]},${l[1]} Q${l[0] - 10},${l[1] - 60} 0,${l[1] - 50}`, class: 'rk-link' }));
          links.appendChild(S('path', { d: `M${r[0]},${r[1]} Q${r[0] + 10},${r[1] - 60} 1000,${r[1] - 50}`, class: 'rk-link' }));
        } else links.appendChild(S('line', { x1: ax, y1: ay, x2: bx, y2: by, class: 'rk-link' }));
      }
      svgEl.appendChild(links);
      const pts = (poly) => poly.map((p) => p.join(',')).join(' ');
      const segPath = (segs) => segs.map(([a, b]) => `M${a[0]},${a[1]}L${b[0]},${b[1]}`).join('');
      // Land that belongs to nobody, and inset boxes (Alaska, Hawaii)
      for (const d of geo.decor) svgEl.appendChild(S('polygon', { points: pts(d), class: 'rk-decor' }));
      for (const [fx, fy, fw, fh] of geo.frames) svgEl.appendChild(S('rect', { x: fx, y: fy, width: fw, height: fh, rx: 6, class: 'rk-frame' }));
      // Territories drawn as state-like polygons are trimmed to the coastline
      let clipped = null;
      if (geo.clipNames.length) {
        const cid = `rkclip-${M.id}`;
        const defs = S('defs');
        const cp = S('clipPath', { id: cid });
        for (const l of geo.land) cp.appendChild(S('polygon', { points: pts(l) }));
        defs.appendChild(cp);
        svgEl.appendChild(defs);
        clipped = S('g', { 'clip-path': `url(#${cid})` });
        svgEl.appendChild(clipped);
      }
      // Shade levels: each territory gets one its neighbors in the same continent don't have
      const level = {};
      M.continents.forEach((c) => c.members.forEach((t, k) => {
        const used = new Set(M.neighbors[t].filter((n) => n in level && T[n].c === T[t].c).map((n) => level[n]));
        let l = k % 4;
        for (let tries = 0; tries < 4 && used.has(l); tries++) l = (l + 1) % 4;
        level[t] = l;
      }));
      M.continents.forEach((c) => c.members.forEach((t) => {
        const name = T[t].name;
        const fill = rkShade(c.color, level[t]);
        const cls = ['rk-terr', lit.has(t) ? 'lit' : '', rkSel === t ? 'sel' : '', rkTarget === t ? 'target' : ''].join(' ');
        const gEl = S('g', { class: cls, onclick: () => tap(t) });
        for (const poly of geo.shapes[name] || []) gEl.appendChild(S('polygon', { points: pts(poly), fill, stroke: fill }));
        gEl.appendChild(S('path', { d: segPath(geo.outlines[name] || []), class: 'rk-border' }));
        (clipped && geo.clipNames.includes(name) ? clipped : svgEl).appendChild(gEl);
      }));
      if (clipped) for (const l of geo.land) svgEl.appendChild(S('polygon', { points: pts(l), class: 'rk-coast' }));
      for (const lake of geo.lakes) svgEl.appendChild(S('polygon', { points: pts(lake), class: 'rk-lake' }));
      // Crossings over a lake (Duel Island) go on top of the water
      if (M.id === 'duel') for (const [a, b, kind] of M.edges) if (kind === 'sea') { const [ax, ay] = at(a); const [bx, by] = at(b); svgEl.appendChild(S('line', { x1: ax, y1: ay, x2: bx, y2: by, class: 'rk-link over' })); }
      // Highlights on top of the borders
      T.forEach((tt, t) => {
        if (!(lit.has(t) || rkSel === t || rkTarget === t)) return;
        const hl = S('path', { d: segPath(geo.outlines[tt.name] || []), class: `rk-hl ${rkTarget === t ? 'target' : rkSel === t ? 'sel' : 'lit'}` });
        if (clipped && geo.clipNames.includes(tt.name)) hl.setAttribute('clip-path', `url(#rkclip-${M.id})`);
        svgEl.appendChild(hl);
      });
      // Continent names (on the Classic World map; the others have a legend under the map)
      if (M.id === 'classic') M.continents.forEach((c) => {
        const ps = c.members.map(at);
        const x = ps.reduce((s2, p) => s2 + p[0], 0) / ps.length;
        const y = Math.max(...ps.map((p) => p[1])) + 34;
        const owner = c.members.every((t) => g.owner[t] && g.owner[t] === g.owner[c.members[0]]) ? g.owner[c.members[0]] : null;
        svgEl.appendChild(S('text', { class: 'rk-cont-label', x, y: Math.min(y, 610) }, `${c.name} +${c.bonus}${owner ? ` · ${who(owner)}` : ''}`));
      });
      if (lb) { const [ax, ay] = at(lb.from); const [bx, by] = at(lb.to); svgEl.appendChild(S('line', { x1: ax, y1: ay, x2: bx, y2: by, class: 'rk-battle' })); }
      if (rkSel !== null && rkTarget !== null) { const [ax, ay] = at(rkSel); const [bx, by] = at(rkTarget); svgEl.appendChild(S('line', { x1: ax, y1: ay, x2: bx, y2: by, class: g.phase === 'fortify' ? 'rk-fort' : 'rk-aim' })); }
      // Armies and names
      T.forEach((tt, t) => {
        const [x, y] = at(t);
        const gEl = S('g', { class: 'rk-badge', transform: `translate(${x},${y})`, onclick: () => tap(t) });
        gEl.appendChild(S('text', { class: 'rk-wname', y: -15 }, tt.name));
        gEl.appendChild(S('circle', { r: 11.5, fill: colorOf(g.owner[t]) }));
        gEl.appendChild(S('text', { class: 'rk-wn', y: 4.5 }, g.owner[t] ? String(g.armies[t]) : ''));
        if (caps.includes(t)) gEl.appendChild(S('text', { class: 'rk-cap', x: 11, y: -6 }, '🏰'));
        svgEl.appendChild(gEl);
      });
      return svgEl;
    }
    const NS = 'http://www.w3.org/2000/svg';
    const S = (tag, attrs, ...kids) => {
      const el = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs || {})) if (v != null) { if (k === 'onclick') el.addEventListener('click', v); else el.setAttribute(k, v); }
      for (const c of kids.flat()) if (c != null) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      return el;
    };
    const caps = g.capitals ? Object.values(g.capitals) : [];
    const lb = g.lastBattle;
    let svg = null;
    try {
      const geo = window.RiskGeo && window.RiskGeo.ids.includes(M.id) ? window.RiskGeo.build(M.id) : null;
      if (geo) svg = rkWorldMap(geo);
    } catch (e) { reportError(e, 'risk map'); svg = null; }
    if (!svg) {
      svg = S('svg', { viewBox: '0 0 1000 620', class: `rk-map theme-${M.theme}` });
      svg.appendChild(S('rect', { x: 0, y: 0, width: 1000, height: 620, class: 'rk-sea' }));
      const contLayer = S('g', { class: 'rk-conts' });
      M.continents.forEach((c) => {
        const pts = rkHull(c.members.map((t) => [T[t].x, T[t].y]));
        contLayer.appendChild(S('polygon', { points: pts.map((p) => p.join(',')).join(' '), class: 'rk-cont', fill: c.color, stroke: c.color }));
      });
      svg.appendChild(contLayer);
      M.continents.forEach((c) => {
        const xs = c.members.map((t) => T[t].x); const ys = c.members.map((t) => T[t].y);
        const owner = c.members.every((t) => g.owner[t] && g.owner[t] === g.owner[c.members[0]]) ? g.owner[c.members[0]] : null;
        svg.appendChild(S('text', { class: 'rk-cont-name', x: (Math.min(...xs) + Math.max(...xs)) / 2, y: Math.min(...ys) - 30 }, `${c.name} +${c.bonus}${owner ? ` (${who(owner)})` : ''}`));
      });
      for (const [a, b, kind] of M.edges) {
        if (kind === 'wrap') {
          const [l, r] = T[a].x < T[b].x ? [a, b] : [b, a];
          svg.appendChild(S('line', { x1: T[l].x, y1: T[l].y, x2: 0, y2: T[l].y - 10, class: 'rk-edge sea' }));
          svg.appendChild(S('line', { x1: T[r].x, y1: T[r].y, x2: 1000, y2: T[r].y - 10, class: 'rk-edge sea' }));
          continue;
        }
        svg.appendChild(S('line', { x1: T[a].x, y1: T[a].y, x2: T[b].x, y2: T[b].y, class: `rk-edge ${kind === 'sea' ? 'sea' : ''}` }));
      }
      if (lb) svg.appendChild(S('line', { x1: T[lb.from].x, y1: T[lb.from].y, x2: T[lb.to].x, y2: T[lb.to].y, class: 'rk-battle' }));
      if (rkSel !== null && rkTarget !== null) svg.appendChild(S('line', { x1: T[rkSel].x, y1: T[rkSel].y, x2: T[rkTarget].x, y2: T[rkTarget].y, class: g.phase === 'fortify' ? 'rk-fort' : 'rk-aim' }));
      T.forEach((tt, t) => {
        const cls = ['rk-t', lit.has(t) ? 'lit' : '', rkSel === t ? 'sel' : '', rkTarget === t ? 'target' : ''].join(' ');
        const gEl = S('g', { class: cls, transform: `translate(${tt.x},${tt.y})`, onclick: () => tap(t) });
        gEl.appendChild(S('circle', { r: 19, fill: colorOf(g.owner[t]) }));
        gEl.appendChild(S('text', { class: 'rk-n', y: 6 }, g.owner[t] ? String(g.armies[t]) : ''));
        gEl.appendChild(S('text', { class: 'rk-name', y: 34 }, tt.name));
        if (caps.includes(t)) gEl.appendChild(S('text', { class: 'rk-cap', x: 15, y: -12 }, '🏰'));
        svg.appendChild(gEl);
      });

    }
    const legend = M.id !== 'classic' ? h('div', { class: 'rk-legend' }, M.continents.map((c) => {
      const owner = c.members.every((t) => g.owner[t] && g.owner[t] === g.owner[c.members[0]]) ? g.owner[c.members[0]] : null;
      return h('span', { class: 'rk-leg' }, h('span', { class: 'rk-leg-chip', style: { background: c.color } }), `${c.name} +${c.bonus}`, owner ? h('b', null, ` · ${who(owner)}`) : null);
    })) : null;
    const mapEl = h('div', null, h('div', { class: `rk-mapwrap ${rkZoom ? 'zoom' : ''}` }, svg), legend);

    // ---- List view ----
    const listEl = h('div', { class: 'rk-list' }, M.continents.map((c) => h('div', { class: 'rk-group' },
      h('div', { class: 'rk-group-head', style: { borderColor: c.color } }, `${c.name}`, h('span', { class: 'wait-note' }, ` +${c.bonus} for all ${c.members.length}`)),
      c.members.map((t) => h('button', { class: `rk-row ${lit.has(t) ? 'lit' : ''} ${rkSel === t ? 'sel' : ''} ${rkTarget === t ? 'target' : ''}`, onclick: () => tap(t) },
        h('span', { class: 'rk-chip', style: { background: colorOf(g.owner[t]) } }, g.owner[t] ? String(g.armies[t]) : '–'),
        h('span', { class: 'rk-row-name' }, tn(t), caps.includes(t) ? ' 🏰' : ''),
        h('span', { class: 'rk-row-owner' }, g.owner[t] ? who(g.owner[t]) : 'empty'),
        rkSel === t || (rkSel === null && my && g.phase === 'attack' && lit.has(t)) ? null : null)))));

    const viewBar = h('div', { class: 'rk-viewbar' },
      h('button', { class: `btn small ${rkView === 'map' ? 'primary' : ''}`, onclick: () => { rkView = 'map'; store.set('fgn_rk_view', 'map'); render(); } }, '🗺️ Map'),
      h('button', { class: `btn small ${rkView === 'list' ? 'primary' : ''}`, onclick: () => { rkView = 'list'; store.set('fgn_rk_view', 'list'); render(); } }, '📋 List'),
      rkView === 'map' ? h('button', { class: 'btn small', onclick: () => { rkZoom = !rkZoom; render(); } }, rkZoom ? '🔍 Fit' : '🔍 Zoom in') : null);

    // ---- Action panel ----
    const panel = [];
    const diceRow = (b) => h('div', { class: 'rk-dice' },
      h('span', null, who(b.attacker)), b.a.map((d) => h('span', { class: 'rk-die att' }, String(d))),
      h('span', null, ' vs '), b.d.map((d) => h('span', { class: 'rk-die def' }, String(d))), h('span', null, who(b.defender)),
      h('div', { class: 'rk-dice-res' }, `${tn(b.from)} → ${tn(b.to)}: ${b.rolls > 1 ? `${b.rolls} rolls, ` : ''}attacker lost ${b.al}, defender lost ${b.dl}${b.won ? ' — conquered! 🎉' : ''}`));
    if (g.finished) {
      // nothing
    } else if (!my) {
      panel.push(h('div', { class: 'table-msg' }, g.current ? `${nameOf(g.current)} is ${RK_PHASE[g.phase] || 'playing'}…` : ''));
      if (g.phase === 'setupPlace' && g.myPool) panel.push(h('div', { class: 'wait-note' }, `You have ${g.myPool} armies to place when it’s your turn.`));
    } else if (g.phase === 'pick') {
      panel.push(h('div', { class: 'rk-step' }, 'Your pick! Tap an empty (gray) territory to claim it.'));
    } else if (g.phase === 'setupPlace' || g.phase === 'reinforce') {
      if (g.phase === 'reinforce' && g.reinforce && !g.mustTrade) panel.push(h('div', { class: 'wait-note' }, `This turn: ${g.reinforce.base} for your territories${g.reinforce.bonuses.length ? ` + ${g.reinforce.bonuses.join(', ')} bonus` : ''}.`));
      if (g.mustTrade) panel.push(h('div', { class: 'rk-warn' }, 'You have 5 or more cards — trade in a set first.'));
      else panel.push(h('div', { class: 'rk-step' }, h('b', null, `Place ${g.myPool} ${g.myPool === 1 ? 'army' : 'armies'}`), ' — tap your territories.'),
        h('div', { class: 'rk-steps' }, h('span', { class: 'wait-note' }, 'Each tap places:'), [1, 5, 'all'].map((s) => h('button', { class: `btn small ${rkStep === s ? 'primary' : ''}`, onclick: () => { rkStep = s; render(); } }, s === 'all' ? 'All' : `+${s}`))));
    } else if (g.phase === 'attack') {
      if (rkSel !== null && rkTarget !== null) {
        const maxD = Math.min(3, g.armies[rkSel] - 1);
        const d = Math.min(rkDice, maxD);
        panel.push(h('div', { class: 'rk-battlebox' },
          h('div', { class: 'rk-vs' }, h('span', null, `${tn(rkSel)} (${g.armies[rkSel]})`), ' ⚔️ ', h('span', null, `${tn(rkTarget)} (${g.armies[rkTarget]})`)),
          h('div', { class: 'rk-steps' }, h('span', { class: 'wait-note' }, 'Dice:'), [1, 2, 3].filter((x) => x <= maxD).map((x) => h('button', { class: `btn small ${d === x ? 'primary' : ''}`, onclick: () => { rkDice = x; render(); } }, `🎲×${x}`))),
          h('div', { class: 'rk-steps' },
            h('button', { class: 'btn primary', onclick: () => act({ type: 'attack', from: rkSel, to: rkTarget, dice: d }) }, '🎲 Roll'),
            h('button', { class: 'btn danger', title: 'Keep rolling until you win or have 1 army left', onclick: () => act({ type: 'attack', from: rkSel, to: rkTarget, blitz: true, keep: 1 }) }, '⚡ Blitz'),
            h('button', { class: 'btn small', onclick: () => { rkTarget = null; render(); } }, 'Cancel'))));
      } else panel.push(h('div', { class: 'rk-step' }, rkSel !== null ? `Attacking from ${tn(rkSel)} — tap a glowing enemy territory next to it.` : 'Tap one of your glowing territories to attack from (it needs 2+ armies).'));
      panel.push(h('button', { class: 'btn', onclick: () => act({ type: 'endAttack' }) }, 'Done attacking ➜ Fortify'));
    } else if (g.phase === 'occupy') {
      const o = g.occupy;
      if (rkMoveN === null || rkMoveN < o.min || rkMoveN > o.max) rkMoveN = o.max;
      panel.push(h('div', { class: 'rk-battlebox' },
        h('div', null, h('b', null, `You took ${tn(o.to)}! `), `Move how many armies in from ${tn(o.from)}?`),
        h('div', { class: 'rk-steps' },
          h('input', { type: 'range', min: o.min, max: o.max, value: rkMoveN, class: 'hz-slider', oninput: (e) => { rkMoveN = Number(e.target.value); const b = document.getElementById('rkMoveBtn'); if (b) b.textContent = `Move ${rkMoveN}`; } }),
          h('button', { id: 'rkMoveBtn', class: 'btn primary', onclick: () => act({ type: 'move', n: rkMoveN }) }, `Move ${rkMoveN}`)),
        h('div', { class: 'rk-steps' }, h('button', { class: 'btn small', onclick: () => act({ type: 'move', n: o.min }) }, `Just ${o.min}`), h('button', { class: 'btn small', onclick: () => act({ type: 'move', n: o.max }) }, `All ${o.max}`))));
    } else if (g.phase === 'fortify') {
      if (rkSel !== null && rkTarget !== null) {
        const max = g.armies[rkSel] - 1;
        if (rkMoveN === null || rkMoveN > max || rkMoveN < 1) rkMoveN = max;
        panel.push(h('div', { class: 'rk-battlebox' },
          h('div', null, `Move armies from ${tn(rkSel)} to ${tn(rkTarget)}:`),
          h('div', { class: 'rk-steps' },
            max > 1 ? h('input', { type: 'range', min: 1, max, value: rkMoveN, class: 'hz-slider', oninput: (e) => { rkMoveN = Number(e.target.value); const b = document.getElementById('rkFortBtn'); if (b) b.textContent = `Move ${rkMoveN} & end turn`; } }) : null,
            h('button', { id: 'rkFortBtn', class: 'btn primary', onclick: () => act({ type: 'fortify', from: rkSel, to: rkTarget, n: rkMoveN }) }, `Move ${rkMoveN} & end turn`))));
      } else panel.push(h('div', { class: 'rk-step' }, rkSel !== null ? `Moving from ${tn(rkSel)} — tap where to (glowing territories connect through yours).` : 'Optional: move armies once — tap a territory to move from. Or end your turn.'));
      panel.push(h('button', { class: 'btn', onclick: () => act({ type: 'endTurn' }) }, 'End turn'));
    }
    if (lb && !g.finished && (g.phase === 'attack' || g.phase === 'occupy' || !my)) panel.push(diceRow(lb));

    // ---- Cards ----
    let cardsEl = null;
    if (g.order.includes(me) && !g.finished) {
      const canTrade = my && g.phase === 'reinforce';
      const sel = rkCardSel.filter((id) => g.myCards.some((c) => c.id === id));
      const chosen = g.myCards.filter((c) => sel.includes(c.id));
      const kinds = chosen.map((c) => c.kind);
      const valid = chosen.length === 3 && (kinds.includes('wild') || new Set(kinds).size === 1 || new Set(kinds).size === 3);
      cardsEl = h('div', { class: 'rk-cards' },
        h('div', { class: 'cs-head' }, `Your cards (${g.myCards.length}) · next set: ${g.nextTrade} armies`),
        g.myCards.length ? h('div', { class: 'rk-cardrow' }, g.myCards.map((c) => h('button', { class: `rk-card ${sel.includes(c.id) ? 'on' : ''}`, disabled: !canTrade, onclick: () => { rkCardSel = sel.includes(c.id) ? sel.filter((x) => x !== c.id) : [...sel, c.id].slice(-3); render(); } },
          h('span', { class: 'rk-card-icon' }, RK_CARD[c.kind]), h('span', null, c.t !== null ? T[c.t].name : 'Wild')))) : h('div', { class: 'wait-note' }, 'Conquer a territory on your turn to earn a card.'),
        canTrade && g.myCards.length >= 3 ? h('button', { class: 'btn primary', disabled: !valid, onclick: () => { rkCardSel = []; act({ type: 'trade', cards: sel }); } }, valid ? `🃏 Trade for ${g.nextTrade}` : 'Pick a set: 3 alike, 1 of each, or with a ⭐') : null);
    }

    // ---- Players ----
    const holders = g.neutral ? [...g.order, 'neutral'] : g.order;
    const playersEl = h('div', { class: 'rk-players' }, holders.map((p) => {
      const st = g.stats[p];
      const isOut = g.out.includes(p);
      return h('div', { class: `rk-pl ${g.current === p ? 'turn' : ''} ${isOut ? 'out' : ''}` },
        h('span', { class: 'dot', style: { background: colorOf(p) } }), h('b', null, who(p)),
        h('span', { class: 'wait-note' }, isOut ? ' — knocked out' : ` ${st.territories} 🗺️ · ${st.armies} armies${p !== 'neutral' ? ` · ${st.cards} 🃏` : ''}${st.continents.length ? ` · ${st.continents.map((i) => M.continents[i].name).join(', ')}` : ''}${g.capitals && g.capitals[p] !== undefined ? ` · 🏰 ${tn(g.capitals[p])}` : ''}`));
    }));

    const goalText = { classic: 'Conquer the world', missions: 'Secret missions', capitals: 'Capitals', turns: `${g.opts.rounds}-round game` }[g.opts.goal];
    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, `🗺️ ${M.name}`),
      h('div', { class: 'info-pill' }, goalText),
      g.phase !== 'pick' && g.phase !== 'setupPlace' ? h('div', { class: 'info-pill' }, g.opts.goal === 'turns' ? `Round ${Math.min(g.round, g.opts.rounds)} of ${g.opts.rounds}` : `Round ${g.round}`) : h('div', { class: 'info-pill' }, 'Setup'),
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } }, hostBar()));
    const mission = g.myMission ? h('div', { class: 'rk-mission' }, '🎯 Your secret mission: ', h('b', null, g.myMission)) : null;
    const side = h('div', { class: 'rk-side' }, h('div', { class: 'rk-panel' }, panel), cardsEl, mission);
    const side2 = h('div', { class: 'rk-side rk-side2' }, playersEl, h('div', { class: 'wp-log' }, g.log.map((l) => h('div', null, l))));
    let result = null;
    if (g.finished) {
      const names = (g.winners || []).map(nameOf);
      result = h('div', { class: 'wp-result won' }, h('h2', null, g.aborted ? 'Game ended' : `🏆 ${g.winners.length === 1 && g.winners[0] === me ? 'You win!' : `${names.join(' & ')} win${names.length > 1 ? '' : 's'}!`}`),
        h('p', null, g.result || ''),
        g.missions ? h('div', { class: 'wait-note' }, Object.entries(g.missions).map(([p, m]) => h('div', null, `${who(p)}: ${m}`))) : null,
        room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name}…`));
    }
    const left = h('div', { class: 'rk-left' }, viewBar, rkView === 'map' ? mapEl : listEl);
    return h('div', { class: 'oh' }, info, corrBar(g), result, h('div', { class: 'rk' }, left, side, side2));
  }

  let mcSeen = 0;
  let mcAnim = null; // { board, path, i, active, timer }
  // Sowing by hand: { key, from, left, board, next, path, phase: 'sow' | 'collect' | 'sent', result }
  let mcHand = null;
  let mcPreview = null; // pit being previewed (when the preview option is on)
  let mcNote = null; // a short hint after a wrong tap
  let mcQuick = store.get('fgn_mc_quick') === '1'; // sow automatically instead of by hand
  let mcSkip = false; // don't replay my own hand-sown move
  // The same rules as the server (games/mancala.js), for sowing by hand and the preview
  function mcSow(board, side, pit) {
    const b = [...board];
    let seeds = b[pit];
    b[pit] = 0;
    const skip = side === 0 ? 13 : 6;
    let i = pit;
    const path = [];
    while (seeds > 0) { i = (i + 1) % 14; if (i === skip) continue; b[i] += 1; path.push(i); seeds -= 1; }
    const myStore = side === 0 ? 6 : 13;
    const mine = (k) => (side === 0 ? k <= 5 : k >= 7 && k <= 12);
    const extra = i === myStore;
    let capture = null;
    if (!extra && mine(i) && b[i] === 1 && b[12 - i] > 0) capture = { pit: i, from: 12 - i, seeds: b[12 - i] + 1 };
    return { last: i, path, extra, capture };
  }
  function mcSetQuick(v) { mcQuick = v; store.set('fgn_mc_quick', v ? '1' : '0'); }
  const mcNext = (i, side) => { let k = (i + 1) % 14; if (k === (side === 0 ? 13 : 6)) k = (k + 1) % 14; return k; };
  function mcSeeds(n, key, big) {
    // Seeds scattered in the pit (the same spots every time for the same pit)
    const shown = Math.min(n, big ? 36 : 18);
    const out = [];
    let x = (key * 9301 + 49297) % 233280;
    const rnd = () => { x = (x * 9301 + 49297) % 233280; return x / 233280; };
    for (let k = 0; k < shown; k++) {
      const ang = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * (big ? 34 : 30);
      out.push(h('span', { class: 'mc-seed', style: { left: `calc(50% + ${Math.cos(ang) * r * (big ? 0.6 : 1)}%)`, top: `calc(50% + ${Math.sin(ang) * r}%)`, background: MC_COLORS[(key * 7 + k) % MC_COLORS.length] } }));
    }
    return out;
  }
  function renderMancala() {
    const g = game;
    const lm = g.lastMove;
    const side0 = g.mySide >= 0 ? g.mySide : 0;
    const key = lm ? lm.no : 0;
    if (mcHand && (mcHand.key !== key || !g.myTurn) && mcHand.phase !== 'sent') mcHand = null;
    if (mcHand && mcHand.phase === 'sent' && mcHand.key !== key) mcHand = null;
    if (!g.myTurn) mcPreview = null;
    // Animate the newest move: seeds drop one pit at a time (not my own hand-sown move)
    if (lm && lm.no !== mcSeen && mcSkip && lm.by === me) { mcSeen = lm.no; mcSkip = false; }
    if (lm && lm.no !== mcSeen) {
      mcSeen = lm.no;
      if (mcAnim && mcAnim.timer) clearInterval(mcAnim.timer);
      const start = [...lm.before];
      start[lm.pit] = 0;
      const step = Math.max(70, Math.min(170, 1100 / Math.max(1, lm.path.length)));
      mcAnim = { board: start, path: lm.path, i: 0, active: null };
      mcAnim.timer = setInterval(() => {
        if (!mcAnim) return;
        if (mcAnim.i >= mcAnim.path.length) {
          clearInterval(mcAnim.timer);
          if (lm.capture) mcSound('capture', true);
          else if (lm.extra && lm.by === me) mcSound('free');
          mcAnim = null; render(); return;
        }
        const at = mcAnim.path[mcAnim.i++];
        mcSound(at === 6 || at === 13 ? 'store' : 'seed', true);
        mcAnim.board[at] += 1;
        mcAnim.active = at;
        render();
      }, step);
    }
    const board = mcHand ? mcHand.board : mcAnim ? mcAnim.board : g.board;
    const animating = !!mcAnim;
    const hand = mcHand;
    // --- Sowing by hand ---
    const sendSow = () => { mcHand.phase = 'sent'; mcSkip = true; if (mcHand.result.extra) setTimeout(() => mcSound('free'), 150); act({ type: 'sow', pit: mcHand.from }); };
    const finishSow = () => {
      const res = mcHand.result;
      if (res.capture) { mcHand.phase = 'collect'; render(); return; }
      sendSow();
      render();
    };
    const drop = () => {
      const hd = mcHand;
      mcSound(hd.next === (side0 === 0 ? 6 : 13) ? 'store' : 'seed');
      hd.board[hd.next] += 1;
      hd.path.push(hd.next);
      hd.left -= 1;
      if (hd.left === 0) finishSow();
      else { hd.next = mcNext(hd.next, side0); render(); }
    };
    const collect = () => {
      const c = mcHand.result.capture;
      const st = side0 === 0 ? 6 : 13;
      mcHand.board[st] += mcHand.board[c.pit] + mcHand.board[c.from];
      mcHand.board[c.pit] = 0;
      mcHand.board[c.from] = 0;
      mcHand.collected = true;
      mcSound('capture');
      render();
      setTimeout(() => { if (mcHand && mcHand.phase === 'collect') sendSow(); }, 450);
    };
    const finishForMe = () => {
      if (!mcHand) return;
      if (mcHand.phase === 'sow') {
        while (mcHand.left > 0) { mcHand.board[mcHand.next] += 1; mcHand.path.push(mcHand.next); mcHand.left -= 1; if (mcHand.left) mcHand.next = mcNext(mcHand.next, side0); }
      }
      if (mcHand.result.capture && !mcHand.collected) { mcHand.phase = 'collect'; collect(); return; }
      sendSow();
      render();
    };
    const pickUp = (i) => {
      mcPreview = null;
      if (mcQuick) { act({ type: 'sow', pit: i }); return; }
      const b = [...g.board];
      const n = b[i];
      b[i] = 0;
      mcHand = { key, from: i, left: n, board: b, next: mcNext(i, side0), path: [], phase: 'sow', result: mcSow(g.board, side0, i) };
      render();
    };
    const tapPit = (i) => {
      mcNote = null;
      if (hand && hand.phase === 'sow') {
        if (i === hand.next) drop();
        else { mcNote = 'Drop the next seed in the glowing pit.'; render(); }
        return;
      }
      if (hand && hand.phase === 'collect') {
        const c = hand.result.capture;
        if (!hand.collected && (i === c.pit || i === c.from)) collect();
        return;
      }
      if (!(g.myTurn && !animating && g.legal.includes(i))) return;
      // With the preview on, the first tap on a phone shows where the seeds would go
      if (g.opts.preview === 'on' && mcPreview !== i && window.matchMedia('(hover: none)').matches) { mcPreview = i; render(); return; }
      pickUp(i);
    };
    const preview = !hand && g.opts.preview === 'on' && mcPreview !== null && g.myTurn && !animating && g.legal.includes(mcPreview) ? mcSow(g.board, side0, mcPreview) : null;
    const side = g.mySide >= 0 ? g.mySide : 0;
    const other = 1 - side;
    const pits = (sd) => (sd === 0 ? [0, 1, 2, 3, 4, 5] : [7, 8, 9, 10, 11, 12]);
    const store = (sd) => (sd === 0 ? 6 : 13);
    const pidOf = (sd) => g.order[sd];
    const canPlay = g.myTurn && !animating && !hand;

    const pitEl = (i) => {
      const playable = canPlay && g.legal.includes(i);
      const nextHere = hand && hand.phase === 'sow' && hand.next === i;
      const toCollect = hand && hand.phase === 'collect' && !hand.collected && (hand.result.capture.pit === i || hand.result.capture.from === i);
      const capt = !hand && !animating && lm && lm.capture && (lm.capture.pit === i || lm.capture.from === i);
      const land = preview && preview.last === i;
      const prevFrom = preview && mcPreview === i;
      const tappable = playable || nextHere || toCollect || (hand && hand.phase === 'sow');
      return h(tappable ? 'button' : 'div', {
          class: `mc-pit ${playable ? 'ok' : ''} ${nextHere ? 'next' : ''} ${toCollect ? 'collect' : ''} ${land ? 'land' : ''} ${prevFrom ? 'previewing' : ''} ${hand && hand.from === i ? 'from' : ''} ${mcAnim && mcAnim.active === i ? 'hit' : ''} ${!hand && !animating && lm && lm.pit === i ? 'from' : ''} ${capt ? 'capt' : ''}`,
          onclick: tappable ? () => tapPit(i) : undefined,
          onmouseenter: playable && g.opts.preview === 'on' ? () => { if (mcPreview !== i) { mcPreview = i; render(); } } : undefined,
          onmouseleave: playable && g.opts.preview === 'on' ? () => { if (mcPreview === i) { mcPreview = null; render(); } } : undefined,
          'aria-label': `Pit with ${board[i]} seeds`,
        },
        h('div', { class: 'mc-seeds' }, mcSeeds(board[i], i, false)),
        h('span', { class: 'mc-count' }, String(board[i])));
    };
    const storeEl = (sd) => h(hand && hand.phase === 'sow' && hand.next === store(sd) ? 'button' : 'div', {
        class: `mc-store ${mcAnim && mcAnim.active === store(sd) ? 'hit' : ''} ${hand && hand.phase === 'sow' && hand.next === store(sd) ? 'next' : ''} ${hand && hand.phase === 'collect' && sd === side0 ? 'collect-to' : ''} ${preview && preview.last === store(sd) ? 'land' : ''}`,
        onclick: hand && hand.phase === 'sow' && hand.next === store(sd) ? () => drop() : undefined },
      h('div', { class: 'mc-seeds' }, mcSeeds(board[store(sd)], store(sd) + 50, true)),
      h('span', { class: 'mc-count big' }, String(board[store(sd)])),
      h('span', { class: 'mc-store-name' }, pidOf(sd) === me ? 'Your store' : `${nameOf(pidOf(sd))}’s store`));

    const topRow = [...pits(other)].reverse();
    const bottomRow = pits(side);
    const boardEl = h('div', { class: 'mc-board' },
      storeEl(other),
      h('div', { class: 'mc-rows' },
        h('div', { class: 'mc-row' }, topRow.map(pitEl)),
        h('div', { class: 'mc-row' }, bottomRow.map(pitEl))),
      storeEl(side));

    const labelTop = h('div', { class: `mc-label ${g.current === pidOf(other) ? 'turn' : ''}` }, h('span', { class: 'dot', style: { background: player(pidOf(other)).color } }), pidOf(other) === me ? 'You' : nameOf(pidOf(other)),
      h('span', { class: 'mc-h' }, ' — top row, sows ←'), h('span', { class: 'mc-v' }, ' — right side, sows ↑'));
    const labelBottom = h('div', { class: `mc-label ${g.current === pidOf(side) ? 'turn' : ''}` }, h('span', { class: 'dot', style: { background: player(pidOf(side)).color } }), g.mySide >= 0 ? 'You' : nameOf(pidOf(side)),
      h('span', { class: 'mc-h' }, ' — bottom row, sows →'), h('span', { class: 'mc-v' }, ' — left side, sows ↓'));

    let msg;
    if (g.finished) msg = null;
    else if (hand && hand.phase === 'sow') msg = `🤚 ${hand.left} seed${hand.left === 1 ? '' : 's'} in your hand — tap the glowing ${hand.next === (side0 === 0 ? 6 : 13) ? 'store' : 'pit'} to drop one.`;
    else if (hand && hand.phase === 'collect') msg = hand.collected ? `💥 Captured ${hand.result.capture.seeds} seeds!` : `💥 Capture! Tap the glowing seeds to sweep all ${hand.result.capture.seeds} into your store.`;
    else if (hand && hand.phase === 'sent') msg = hand.result.extra ? '🎉 Last seed in your store — go again!' : '…';
    else if (animating) msg = 'Sowing…';
    else if (g.myTurn) msg = lm && lm.extra && lm.by === me ? '🎉 Another turn! Pick a pit.' : 'Your turn — tap one of your pits.';
    else msg = lm && lm.extra && lm.by === g.current ? `${nameOf(g.current)} gets another turn…` : `${nameOf(g.current)}'s turn`;
    const event = !animating && lm && lm.capture ? h('div', { class: 'mc-event' }, `💥 ${lm.by === me ? 'You' : nameOf(lm.by)} captured ${lm.capture.seeds} seeds!`) : null;

    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, `${g.opts.seeds} seeds per pit`),
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } }, hostBar()));
    let previewMsg = null;
    if (preview) {
      const st = side0 === 0 ? 6 : 13;
      previewMsg = preview.extra ? `Preview: the last seed lands in your store — free turn!` : preview.capture ? `Preview: you’d capture ${preview.capture.seeds} seeds!` : preview.last === (side0 === 0 ? 13 : 6) ? '' : `Preview: the last seed lands ${preview.last === st ? 'in your store' : (side0 === 0 ? preview.last <= 5 : preview.last >= 7) ? 'on your side' : 'on the other side'}.`;
      if (window.matchMedia('(hover: none)').matches) previewMsg += ' Tap the pit again to pick it up.';
    }
    const handBar = hand && hand.phase !== 'sent' ? h('div', { class: 'mc-handbar' },
      hand.phase === 'sow' && !hand.path.length ? h('button', { class: 'btn small', onclick: () => { mcHand = null; render(); } }, '↩️ Put them back') : null,
      h('button', { class: 'btn small', onclick: finishForMe }, '⏩ Finish for me')) : null;
    const quickToggle = g.mySide >= 0 && !g.finished ? h('label', { class: 'mc-quick' },
      h('input', { type: 'checkbox', checked: mcQuick, onchange: (e) => mcSetQuick(e.target.checked) }), ' Quick sow (drop the seeds for me)') : null;
    const table = h('div', { class: 'table mc-table' }, h('div', { class: 'mc-labels' }, labelTop), boardEl, labelBottom, event,
      msg ? h('div', { class: 'table-msg', style: { fontSize: '1.1rem' } }, msg) : null,
      mcNote ? h('div', { class: 'mc-note' }, mcNote) : null,
      previewMsg ? h('div', { class: 'mc-preview' }, previewMsg) : null,
      handBar, quickToggle);
    const wrap = h('div', { class: 'oh' }, info, table);
    if (g.finished && !animating) {
      const names = (g.winners || []).map(nameOf);
      const title = g.aborted ? 'Game ended' : names.length > 1 ? 'It’s a tie!' : g.winners[0] === me ? 'You win! 🎉' : `${names[0]} wins!`;
      wrap.appendChild(h('div', { class: 'overlay' }, h('div', { class: 'modal' },
        h('div', { class: 'winner-box' }, h('div', { class: 'trophy' }, '🏆'), h('h2', null, title)),
        h('p', { class: 'tb-final' }, `${nameOf(g.order[0])} ${g.board[6]} — ${g.board[13]} ${nameOf(g.order[1])}`),
        h('div', { class: 'modal-actions' }, room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name}…`)))));
    }
    return wrap;
  }

  // ---------- Mexican Train ----------
  const DOM_COLORS = ['#616161', '#0288d1', '#2e7d32', '#d32f2f', '#8e24aa', '#ef6c00', '#00897b', '#d81b60', '#6d4c41', '#3949ab', '#9e9d24', '#0097a7', '#e64a19'];
  let mtSel = null;
  let mtKey = '';
  // Where the dots go on each half of a double-12 domino (fractions of the square).
  const COL3 = [0.2, 0.5, 0.8];
  const COL4 = [0.16, 0.39, 0.61, 0.84];
  const PIP_POS = {
    0: [], 1: [[0.5, 0.5]], 2: [[0.25, 0.25], [0.75, 0.75]], 3: [[0.25, 0.25], [0.5, 0.5], [0.75, 0.75]],
    4: [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]],
    5: [[0.25, 0.25], [0.75, 0.25], [0.5, 0.5], [0.25, 0.75], [0.75, 0.75]],
    6: COL3.flatMap((y) => [[0.27, y], [0.73, y]]),
    7: [...COL3.flatMap((y) => [[0.27, y], [0.73, y]]), [0.5, 0.5]],
    8: [...COL3.flatMap((y) => [[0.2, y], [0.8, y]]), [0.5, 0.35], [0.5, 0.65]],
    9: COL3.flatMap((y) => COL3.map((x) => [x, y])),
    10: [...COL4.flatMap((y) => [[0.2, y], [0.8, y]]), [0.5, 0.35], [0.5, 0.65]],
    11: [...COL4.flatMap((y) => [[0.2, y], [0.8, y]]), [0.5, 0.25], [0.5, 0.5], [0.5, 0.75]],
    12: COL4.flatMap((y) => COL3.map((x) => [x, y])),
  };
  function domEl(a, b, { cls = '', onclick, title, pips = false } = {}) {
    const half = (v) => (pips
      ? h('span', { class: 'dom-half pips', title: String(v) }, PIP_POS[v].map(([x, y]) => h('span', { class: 'pip-dot', style: { left: `${x * 100}%`, top: `${y * 100}%`, background: DOM_COLORS[v] } })))
      : h('span', { class: 'dom-half', style: { color: DOM_COLORS[v] } }, String(v)));
    return h(onclick ? 'button' : 'span', { class: `dom ${a === b ? 'double' : ''} ${cls}`, onclick, title, type: onclick ? 'button' : undefined },
      half(a), h('span', { class: 'dom-bar' }), half(b));
  }

  // Board view: a station in the middle with every train running out from it like spokes.
  let mtViewMem = null;
  function mtView() {
    if (mtViewMem) return mtViewMem;
    try { mtViewMem = localStorage.getItem('fgn_mt_view'); } catch (e) { /* ignore */ }
    if (!mtViewMem) mtViewMem = window.innerWidth < 640 ? 'list' : 'board';
    return mtViewMem;
  }
  function svgDomino(a, b, S, extra = '') {
    const pip = (v, ox) => PIP_POS[v].map(([x, y]) => `<circle cx="${ox + x * S}" cy="${-S / 2 + y * S}" r="${S * (v >= 10 ? 0.075 : 0.09)}" fill="${DOM_COLORS[v]}"/>`).join('');
    return `<g ${extra}><rect x="${-S}" y="${-S / 2}" width="${2 * S}" height="${S}" rx="${S * 0.18}" class="mtb-tile ${a === b ? 'double' : ''}"/>`
      + `<line x1="0" y1="${-S / 2 + 3}" x2="0" y2="${S / 2 - 3}" class="mtb-bar"/>${pip(a, -S)}${pip(b, 0)}</g>`;
  }
  function mtBoard(g, trains, targets, trainLabel) {
    const W = 500; // half-width of the drawing
    const R = 100; // station radius
    const S = 29; // half a tile
    const GAP = 3;
    const MAX = Math.floor((W - R - 10 - 26 - 40) / (2 * S + GAP)); // tiles shown per spoke (the newest ones)
    const n = trains.length;
    const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    let lanes = '';
    let tiles = '';
    let marks = '';
    trains.forEach((t, i) => {
      const ang = -90 + (i * 360) / n;
      const rad = (ang * Math.PI) / 180;
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      const at = (d) => [ux * d, uy * d];
      const can = targets.has(t.key);
      const p = t.owner ? player(t.owner) : null;
      const color = t.key === 'mexican' ? '#e64a19' : p ? p.color : '#888';
      // tap area / highlight lane along the spoke
      lanes += `<g data-train="${esc(t.key)}" class="mtb-lane ${can ? 'target' : ''}" transform="rotate(${ang})"><rect x="${R - 4}" y="${-S - 6}" width="${W - R - 6}" height="${2 * S + 12}" rx="${S}"/></g>`;
      const shown = t.tiles.slice(-MAX);
      const hidden = t.tiles.length - shown.length;
      let d = R + 10 + (hidden ? 26 : 0);
      if (hidden) { const [hx, hy] = at(R + 20); marks += `<g class="mtb-more"><circle cx="${hx}" cy="${hy}" r="13"/><text x="${hx}" y="${hy + 4}">+${hidden}</text></g>`; }
      shown.forEach((tile, k) => {
        const [cx, cy] = at(d + S);
        const isLast = g.lastPlay && g.lastPlay.train === t.key && k === shown.length - 1;
        tiles += svgDomino(tile[0], tile[1], S, `transform="translate(${cx} ${cy}) rotate(${ang})" class="${isLast ? 'mtb-last' : ''}"`);
        d += 2 * S + GAP;
      });
      // the open end: the number to match
      const pend = g.pending && g.pending.train === t.key;
      const [ex, ey] = at(d + 18);
      marks += `<g class="mtb-end ${pend ? 'pending' : ''} ${can ? 'target' : ''}" data-train="${esc(t.key)}"><circle cx="${ex}" cy="${ey}" r="17" style="stroke:${DOM_COLORS[t.end]}"/><text x="${ex}" y="${ey + 6}">${t.end}</text></g>`;
      // seat marker at the station's edge: number, and the train marker when open
      const [sx, sy] = at(R - 16);
      const label = t.key === 'mexican' ? 'M' : String(i + 1);
      marks += `<g class="mtb-seat"><circle cx="${sx}" cy="${sy}" r="12" style="fill:${color}"/><text x="${sx}" y="${sy + 4}">${label}</text></g>`;
      if (t.open && t.key !== 'mexican') { const [ox, oy] = at(R + 2); marks += `<text class="mtb-open" x="${ox}" y="${oy + 6}">🚂</text>`; }
    });
    // the station
    const oct = Array.from({ length: 8 }, (_, k) => { const a = ((k * 45 + 22.5) * Math.PI) / 180; return `${Math.cos(a) * R},${Math.sin(a) * R}`; }).join(' ');
    const svg = `<svg viewBox="${-W} ${-W} ${2 * W} ${2 * W}" class="mtb-svg" role="img" aria-label="Mexican Train board">
      <circle r="${W - 4}" class="mtb-felt"/>
      ${lanes}
      <polygon points="${oct}" class="mtb-hub"/>
      <circle r="${R - 28}" class="mtb-hub-inner"/>
      ${svgDomino(g.engine, g.engine, 34, 'class="mtb-engine"')}
      ${tiles}${marks}
    </svg>`;
    const box = h('div', { class: 'mtb-wrap' });
    box.innerHTML = svg;
    box.addEventListener('click', (e) => {
      const el = e.target.closest('[data-train]');
      if (!el) return;
      const key = el.getAttribute('data-train');
      if (targets.has(key)) act({ type: 'play', tile: mtSel, train: key });
    });
    // Legend: who owns each spoke
    const legend = h('div', { class: 'mtb-legend' }, trains.map((t, i) => {
      const p = t.owner ? player(t.owner) : null;
      const pend = g.pending && g.pending.train === t.key;
      return h('div', { class: `mtb-key ${targets.has(t.key) ? 'target' : ''} ${t.owner && g.current === t.owner ? 'turn' : ''}`,
          onclick: targets.has(t.key) ? () => act({ type: 'play', tile: mtSel, train: t.key }) : undefined },
        h('span', { class: 'mtb-num', style: { background: t.key === 'mexican' ? '#e64a19' : p ? p.color : '#888' } }, t.key === 'mexican' ? 'M' : String(i + 1)),
        h('span', { class: 'mt-name' }, trainLabel(t)),
        t.open && t.key !== 'mexican' ? h('span', { class: 'mt-marker' }, '🚂 open') : null,
        t.owner && t.owner !== me ? h('span', { class: 'mt-count' }, `${g.handCounts[t.owner]} tiles`) : null,
        h('span', { class: `mt-end small ${pend ? 'pending' : ''}`, style: { borderColor: DOM_COLORS[t.end] } }, pend ? `cover ${t.end}!` : String(t.end)),
        targets.has(t.key) ? h('span', { class: 'mt-tap' }, '👆 play here') : null);
    }));
    return h('div', { class: 'mtb' }, box, legend);
  }

  function renderMexicanTrain() {
    const g = game;
    const playing = g.order.includes(me);
    const key = `${g.round}:${g.current}:${(g.myTiles || []).length}:${g.pending ? g.pending.value : ''}`;
    if (key !== mtKey) { mtSel = null; mtKey = key; }
    const movesByTile = {};
    for (const m of g.moves || []) (movesByTile[m.tile] = movesByTile[m.tile] || []).push(m.train);
    const targets = mtSel ? new Set(movesByTile[mtSel] || []) : new Set();
    const tid = (t) => `${Math.min(t[0], t[1])}-${Math.max(t[0], t[1])}`;

    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, 'Round', h('b', null, `${g.round}/${g.opts.rounds}`)),
      h('div', { class: 'info-pill mt-engine-pill' }, 'Engine', domEl(g.engine, g.engine, { cls: 'small' })),
      h('div', { class: 'info-pill' }, 'Boneyard', h('b', null, String(g.boneyard))),
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } },
        h('button', { class: 'btn', onclick: () => { try { localStorage.setItem('fgn_mt_view', mtView() === 'board' ? 'list' : 'board'); } catch (e) { /* ignore */ } mtViewMem = mtView() === 'board' ? 'list' : 'board'; render(); } }, mtView() === 'board' ? '📋 List view' : '🗺️ Board view'),
        h('button', { class: 'btn', onclick: () => { showScores = true; render(); } }, '📋 Scores'),
        hostBar()));

    // Trains: mine first, then the others in turn order, then the Mexican Train.
    const start = Math.max(0, g.order.indexOf(me));
    const rank = (t) => (t.key === 'mexican' ? 1000 : t.owner ? (g.order.indexOf(t.owner) - start + g.order.length) % g.order.length : 500);
    const trains = [...g.trains].sort((a, b) => rank(a) - rank(b));
    const trainLabel = (t) => (t.key === 'mexican' ? '🌶️ Mexican Train' : t.gone ? `${t.gone}'s train (left)` : t.owner === me ? 'Your train' : `${player(t.owner).name}'s train`);
    const boardView = mtView() === 'board';
    const trainRows = boardView ? mtBoard(g, trains, targets, trainLabel) : h('div', { class: 'mt-trains' }, trains.map((t) => {
      const isMex = t.key === 'mexican';
      const p = t.owner ? player(t.owner) : null;
      const label = isMex ? '🌶️ Mexican Train' : t.gone ? `${t.gone}'s train (left)` : t.owner === me ? 'Your train' : `${p.name}'s train`;
      const canTarget = targets.has(t.key);
      const shown = t.tiles.slice(-6);
      const hidden = t.tiles.length - shown.length;
      const last = g.lastPlay && g.lastPlay.train === t.key;
      const pend = g.pending && g.pending.train === t.key;
      return h('div', {
          class: `mt-train ${canTarget ? 'target' : ''} ${t.owner === me ? 'mine' : ''} ${t.owner && g.current === t.owner ? 'turn' : ''}`,
          onclick: canTarget ? () => act({ type: 'play', tile: mtSel, train: t.key }) : undefined,
        },
        h('div', { class: 'mt-label' },
          p ? h('span', { class: 'dot', style: { background: p.color } }) : null,
          h('span', { class: 'mt-name' }, label),
          t.open && !isMex ? h('span', { class: 'mt-marker', title: 'Open — anyone can play here' }, '🚂 open') : null,
          t.owner && t.owner !== me ? h('span', { class: 'mt-count' }, `${g.handCounts[t.owner]} tiles`) : null,
          canTarget ? h('span', { class: 'mt-tap' }, '👆 Tap to play here') : null),
        h('div', { class: 'mt-line' },
          h('span', { class: 'mt-start' }, domEl(g.engine, g.engine, { cls: 'small engine' })),
          hidden ? h('span', { class: 'mt-more' }, `+${hidden}`) : null,
          shown.map((d, i) => domEl(d[0], d[1], { cls: `small ${last && i === shown.length - 1 ? 'last' : ''}` })),
          h('span', { class: `mt-end ${pend ? 'pending' : ''}`, style: { borderColor: DOM_COLORS[t.end] } }, pend ? `cover ${t.end}!` : String(t.end))));
    }));

    let msg;
    if (g.phase !== 'playing') msg = null;
    else if (g.pending) msg = g.myTurn ? `Cover the ${g.pending.value}-${g.pending.value} double!` : `${nameOf(g.current)} must cover the ${g.pending.value}-${g.pending.value} double…`;
    else if (g.myTurn) msg = g.moves.length ? (mtSel ? 'Now tap a glowing train.' : 'Your turn — tap a glowing tile.') : g.canDraw ? 'No tile fits — draw one.' : 'Nothing fits — pass.';
    else msg = `${nameOf(g.current)}'s turn`;
    const msgEl = msg ? h('div', { class: 'table-msg', style: { fontSize: '1.05rem' } }, msg) : null;
    const logBox = g.log.length ? h('div', { class: 'pres-log' }, g.log.slice(-3).map((l) => h('div', null, l))) : null;

    let panel = null;
    if (playing && g.myTurn && (g.canDraw || g.canPass)) {
      panel = h('div', { class: 'bid-panel pres-actions' },
        h('div', { class: 'bid-buttons' },
          g.canDraw ? h('button', { class: 'btn primary', onclick: () => act({ type: 'draw' }) }, `Draw a tile (${g.boneyard} left)`) : null,
          g.canPass ? h('button', { class: 'btn primary', onclick: () => act({ type: 'pass' }) }, 'Pass') : null),
        g.canPass ? h('div', { class: 'bid-note' }, 'When you pass, your train opens 🚂 so anyone can play on it.') : null);
    }

    let handZone;
    if (playing && g.myTiles) {
      const mine = g.myTiles;
      const myPips = mine.reduce((s, t) => s + t[0] + t[1], 0);
      handZone = h('div', { class: 'hand-zone' },
        h('div', { class: 'my-stats' },
          h('span', null, `${mine.length} tiles · ${myPips} dots`),
          h('span', null, `Score: ${g.scores[me]}`)),
        h('div', { class: `mt-hand ${g.myTurn ? 'active' : ''}` }, mine.map((t) => {
          const id = tid(t);
          const fits = !!movesByTile[id];
          const onclick = g.myTurn && fits ? () => {
            const ts = movesByTile[id];
            if (ts.length === 1) { act({ type: 'play', tile: id, train: ts[0] }); return; }
            mtSel = mtSel === id ? null : id;
            render();
          } : undefined;
          const cls = `${g.myTurn ? (fits ? 'ok' : 'no') : ''} ${mtSel === id ? 'picked' : ''} ${g.drawn === id ? 'received' : ''}`;
          return domEl(t[0], t[1], { cls, onclick, pips: true });
        })));
    } else handZone = h('div', { class: 'spectator-note' }, "You're watching this game.");

    const table = h('div', { class: 'table mt-table' }, trainRows, msgEl, logBox, panel, handZone);
    const wrap = h('div', { class: 'oh' }, info, table);
    if (g.phase === 'roundEnd') wrap.appendChild(mtRoundModal(false));
    if (g.finished) {
      if (g.aborted) wrap.appendChild(h('div', { class: 'overlay' }, h('div', { class: 'modal' }, h('h2', null, 'Game ended'),
        h('p', null, 'Too many players left, so the game had to stop.'),
        h('div', { class: 'modal-actions' }, room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : null))));
      else wrap.appendChild(mtRoundModal(true));
    } else if (showScores) wrap.appendChild(mtScores());
    return wrap;
  }

  function mtRoundModal(final) {
    const g = game;
    const last = g.history[g.history.length - 1];
    let title;
    if (final) {
      const names = g.winners.map(nameOf);
      title = g.winners.length > 1 ? `Tie! ${names.join(' & ')} win` : g.winners[0] === me ? 'You win! 🎉' : `${names[0]} wins!`;
    } else title = `Round ${last.round} results`;
    const sorted = [...g.order].sort((a, b) => last.pts[a] - last.pts[b]);
    return h('div', { class: 'overlay' }, h('div', { class: 'modal' },
      final ? h('div', { class: 'winner-box' }, h('div', { class: 'trophy' }, '🏆'), h('h2', null, title), h('p', { class: 'wait-note' }, 'Lowest score wins.')) : h('h2', null, title),
      h('p', { class: 'wait-note' }, last.out ? `${nameOf(last.out)} played their last tile!` : 'Nobody could play — the round was blocked.'),
      h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'simple' },
        h('thead', null, h('tr', null, ['Player', 'Tiles left', 'This round', 'Total'].map((x) => h('th', null, x)))),
        h('tbody', null, sorted.map((id) => h('tr', null,
          h('td', null, nameOf(id), last.out === id ? ' 🏁' : ''),
          h('td', null, h('div', { class: 'mt-left' }, (g.revealed && g.revealed[id] ? g.revealed[id] : []).map((d) => domEl(d[0], d[1], { cls: 'tiny' })))),
          h('td', { class: last.pts[id] === 0 ? 'made-cell' : 'miss-cell' }, `+${last.pts[id]}`),
          h('td', null, h('b', null, String(g.scores[id])))))))),
      h('div', { class: 'modal-actions' },
        final
          ? (room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name}…`))
          : [
            h('span', { class: 'wait-note', style: { marginRight: 'auto' } }, `Next round: the ${g.engine - 1}-${g.engine - 1} engine. Anyone can deal.`),
            h('button', { class: 'btn', onclick: () => { showScores = true; render(); } }, 'Full scoreboard'),
            endGameBtn(),
            h('button', { class: 'btn primary', onclick: () => act({ type: 'next' }) }, 'Next round ▶')])));
  }

  function mtScores() {
    const g = game;
    const rows = g.history.map((hh) => h('tr', null,
      h('td', null, `${hh.round} (${hh.engine}-${hh.engine})`),
      g.order.map((id) => h('td', { class: hh.pts[id] === 0 ? 'made-cell' : '' }, hh.pts[id] === undefined ? '—' : `+${hh.pts[id]} = ${hh.totals[id]}${hh.out === id ? ' 🏁' : ''}`))));
    return h('div', { class: 'overlay', onclick: (e) => { if (e.target === e.currentTarget) { showScores = false; render(); } } },
      h('div', { class: 'modal' },
        h('h2', null, '📋 Scoreboard'),
        h('p', { class: 'wait-note' }, `Lowest total after ${g.opts.rounds} rounds wins. 🏁 = played their last tile.`),
        h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'simple' },
          h('thead', null, h('tr', null, h('th', null, 'Round'), g.order.map((id) => h('th', { style: { color: player(id).color } }, nameOf(id))))),
          h('tbody', null, rows.length ? rows : h('tr', null, h('td', { colspan: g.order.length + 1 }, 'No rounds finished yet.'))),
          h('tfoot', null, h('tr', null, h('td', null, 'Total'), g.order.map((id) => h('td', null, String(g.scores[id]))))))),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn primary', onclick: () => { showScores = false; render(); } }, 'Close'))));
  }

  // ---------- President ----------
  let presSel = new Set();
  let presKey = '';
  const PLACE = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th'];
  const TITLE_EMOJI = { President: '👑', 'Vice-President': '🎩', Citizen: '🙂', 'Vice-Scum': '🧹', Scum: '🪣' };

  function renderPresident() {
    const g = game;
    const playing = g.order.includes(me);
    const key = `${g.hand}:${g.phase}:${g.current}:${(g.myCards || []).length}`;
    if (key !== presKey) { presSel = new Set(); presKey = key; }
    const titleTag = (id) => (g.titles && g.titles[id] ? h('span', { class: 'tag' }, `${TITLE_EMOJI[g.titles[id]]} ${g.titles[id]}`) : null);
    const placeOf = (id) => g.places.indexOf(id);

    const pileText = g.pile ? `${g.pile.count === 1 ? 'Single' : g.pile.count === 2 ? 'Pair' : g.pile.count === 3 ? 'Three of a kind' : 'Four of a kind'}` : 'Empty pile';
    const info = h('div', { class: 'oh-info' },
      h('div', { class: 'info-pill' }, 'Hand', h('b', null, String(g.hand))),
      h('div', { class: 'info-pill' }, pileText),
      h('div', { class: 'info-pill' }, 'Play to', h('b', null, String(g.opts.target))),
      h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '8px' } },
        h('button', { class: 'btn', onclick: () => { showScores = true; render(); } }, '📋 Scores'),
        hostBar()));

    const start = Math.max(0, g.order.indexOf(me));
    const around = g.order.map((_, k) => g.order[(start + k) % g.order.length]).filter((id) => id !== me);
    const seats = h('div', { class: 'seats' }, around.map((id) => {
      const p = player(id);
      const pl = placeOf(id);
      let status = `${g.handCounts[id]} card${g.handCounts[id] === 1 ? '' : 's'} · ${g.scores[id]} pts`;
      if (pl >= 0) status = `Out — ${PLACE[pl]} · ${g.scores[id]} pts`;
      else if (g.phase === 'swapping' && g.swapsWaiting.includes(id)) status = 'Choosing cards to give back…';
      else if (g.passed[id]) status += ' · passed';
      return h('div', { class: `seat ${g.current === id ? 'turn' : ''} ${g.passed[id] || pl >= 0 ? 'faded' : ''}` },
        h('div', { class: 'seat-name' }, h('span', { class: 'dot', style: { background: p.color } }), p.name, titleTag(id),
          !p.connected ? h('span', { class: 'tag' }, 'away') : null),
        h('div', { class: 'seat-stats' }, status),
        h('div', { class: 'mini-backs' }, Array.from({ length: Math.min(g.handCounts[id], 13) }, () => h('span', { class: 'mini-back' }))));
    }));

    let msg = null;
    if (g.phase === 'swapping') {
      if (g.mySwap) msg = `Pick ${g.mySwap.count} card${g.mySwap.count === 1 ? '' : 's'} to give back to ${nameOf(g.mySwap.to)}.`;
      else msg = `Waiting for ${g.swapsWaiting.map(nameOf).join(' and ')} to give cards back…`;
    } else if (g.phase === 'trickEnd') msg = `Everyone passed — ${nameOf(g.lastPlayer)} ${g.lastPlayer === me ? 'clear' : 'clears'} the pile.`;
    else if (g.phase === 'playing' && !g.pile) msg = g.myTurn ? 'Your lead — play any single, pair, three or four of a kind.' : `${nameOf(g.current)} to lead…`;
    else if (g.phase === 'playing') {
      const need = g.pile.count === 1 ? 'a higher single' : `${g.pile.count} of a kind, higher`;
      msg = g.myTurn ? `Your turn — play ${need}, or pass.` : `${nameOf(g.current)}'s turn`;
    }

    const plays = g.trickPlays || [];
    const pileArea = h('div', { class: 'trick-area pres-pile' },
      plays.slice(-4).map((t, i, arr) => h('div', { class: `played pres-play ${i === arr.length - 1 ? 'winner' : 'under'}` },
        h('div', { class: 'pres-cards' }, t.cards.map((c) => cardEl(c))),
        h('span', { class: 'by', style: { color: player(t.pid).color } }, nameOf(t.pid)))),
      plays.length === 0 && msg ? h('div', { class: 'table-msg' }, msg) : null);
    const pileMsg = plays.length && msg ? h('div', { class: 'table-msg', style: { fontSize: g.phase === 'trickEnd' ? '1.2rem' : '1rem' } }, msg) : null;
    const logBox = g.log.length ? h('div', { class: 'pres-log' }, g.log.slice(-3).map((l) => h('div', null, l))) : null;

    // What the current selection would do.
    const mine = g.myCards || [];
    const picked = mine.filter((c) => presSel.has(cid(c)));
    let playErr = null;
    if (g.phase === 'playing' && g.myTurn) {
      if (!picked.length) playErr = 'Tap cards to pick them';
      else if (!picked.every((c) => c.r === picked[0].r)) playErr = 'Pick cards of the same number';
      else if (g.pile && picked.length !== g.pile.count) playErr = `Pick ${g.pile.count}`;
      else if (g.pile && picked[0].r <= g.pile.rank) playErr = 'Too low';
    }

    let panel = null;
    if (playing && g.phase === 'swapping' && g.mySwap) {
      panel = h('div', { class: 'bid-panel' },
        h('h3', null, `${g.titles[me] === 'President' ? '👑 You’re President!' : '🎩 You’re Vice-President!'} Give ${g.mySwap.count} card${g.mySwap.count === 1 ? '' : 's'} back to ${nameOf(g.mySwap.to)} (${presSel.size}/${g.mySwap.count})`),
        h('div', { class: 'bid-buttons' },
          h('button', { class: 'btn primary', disabled: presSel.size !== g.mySwap.count, onclick: () => act({ type: 'give', cards: [...presSel] }) }, `Give ${g.mySwap.count === 1 ? 'this card' : 'these cards'} ▶`)),
        h('div', { class: 'bid-note' }, 'Cards marked NEW are the ones you just got. Tip: give back your lowest cards.'));
    } else if (playing && g.phase === 'playing' && g.myTurn) {
      panel = h('div', { class: 'bid-panel pres-actions' },
        h('div', { class: 'bid-buttons' },
          h('button', { class: 'btn primary', disabled: !!playErr, onclick: () => act({ type: 'play', cards: [...presSel] }) },
            playErr || `Play ${picked.length === 1 ? 'card' : `${picked.length} cards`} ▶`),
          g.canPass ? h('button', { class: 'btn', onclick: () => act({ type: 'pass' }) }, 'Pass') : null),
        g.canPass ? h('div', { class: 'bid-note' }, 'If you pass, you sit out until the pile is cleared.') : null);
    }

    let handZone;
    if (playing && g.myCards) {
      const myPlace = placeOf(me);
      const giving = g.phase === 'swapping' && g.mySwap;
      const active = (g.phase === 'playing' && g.myTurn) || giving;
      const got = new Set(g.received || []);
      const limit = giving ? g.mySwap.count : 4;
      handZone = h('div', { class: 'hand-zone' },
        h('div', { class: 'my-stats' },
          h('span', null, myPlace >= 0 ? `You’re out — ${PLACE[myPlace]}!` : `${mine.length} cards`),
          h('span', null, `Score: ${g.scores[me]}`),
          titleTag(me),
          got.size ? h('span', { class: 'tag' }, 'NEW = cards you got this hand') : null),
        mine.length ? h('div', { class: `hand ${active ? 'active' : ''}` }, mine.map((c) => {
          const id = cid(c);
          let cls = '';
          let onclick;
          if (active) {
            cls = presSel.has(id) ? 'ok picked' : 'ok';
            onclick = () => {
              if (presSel.has(id)) presSel.delete(id);
              else {
                // While playing, tapping a different number starts a new pick.
                if (!giving && [...presSel].some((x) => parseInt(x, 10) !== c.r)) presSel = new Set();
                if (presSel.size < limit) presSel.add(id);
              }
              render();
            };
          }
          if (got.has(id)) cls += ' received';
          return cardEl(c, { cls, onclick });
        })) : null);
    } else {
      handZone = h('div', { class: 'spectator-note' }, "You're watching this game.");
    }

    const table = h('div', { class: 'table' }, seats, pileArea, pileMsg, logBox, panel, handZone);
    const wrap = h('div', { class: 'oh' }, info, table);
    if (g.phase === 'roundEnd') wrap.appendChild(presHandModal(false));
    if (g.finished) {
      if (g.aborted) wrap.appendChild(h('div', { class: 'overlay' }, h('div', { class: 'modal' }, h('h2', null, 'Game ended'),
        h('p', null, 'Too many players left, so the game had to stop.'),
        h('div', { class: 'modal-actions' }, room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : null))));
      else wrap.appendChild(presHandModal(true));
    } else if (showScores) wrap.appendChild(presScores());
    return wrap;
  }

  function presTitles(places) {
    const n = places.length;
    return places.map((id, i) => (i === 0 ? 'President' : i === n - 1 ? 'Scum' : n >= 4 && i === 1 ? 'Vice-President' : n >= 4 && i === n - 2 ? 'Vice-Scum' : 'Citizen'));
  }

  function presHandModal(final) {
    const g = game;
    const last = g.history[g.history.length - 1];
    let title;
    if (final) {
      const names = g.winners.map(nameOf);
      title = g.winners.length > 1 ? `Tie! ${names.join(' & ')} win` : g.winners[0] === me ? 'You win! 🎉' : `${names[0]} wins!`;
    } else title = `Hand ${last.hand} results`;
    const titles = presTitles(last.places);
    return h('div', { class: 'overlay' }, h('div', { class: 'modal' },
      final ? h('div', { class: 'winner-box' }, h('div', { class: 'trophy' }, '🏆'), h('h2', null, title)) : h('h2', null, title),
      h('table', { class: 'simple' },
        h('thead', null, h('tr', null, ['Place', 'Player', 'New title', 'This hand', 'Total'].map((x) => h('th', null, x)))),
        h('tbody', null, last.places.map((id, i) => h('tr', null,
          h('td', null, PLACE[i]),
          h('td', null, nameOf(id)),
          h('td', null, `${TITLE_EMOJI[titles[i]]} ${titles[i]}`),
          h('td', { class: last.pts[id] > 0 ? 'made-cell' : 'miss-cell' }, `+${last.pts[id]}`),
          h('td', null, h('b', null, String(g.scores[id] ?? ''))))))),
      h('div', { class: 'modal-actions' },
        final
          ? (room.hostId === me ? h('button', { class: 'btn primary', onclick: () => send('endGame') }, 'Back to lobby') : h('span', { class: 'wait-note' }, `Waiting for ${player(room.hostId).name}…`))
          : [
            h('span', { class: 'wait-note', style: { marginRight: 'auto' } }, 'Next hand: the Scum gives the President their best cards. Anyone can deal.'),
            h('button', { class: 'btn', onclick: () => { showScores = true; render(); } }, 'Full scoreboard'),
            endGameBtn(),
            h('button', { class: 'btn primary', onclick: () => act({ type: 'next' }) }, 'Deal next hand ▶')])));
  }

  function presScores() {
    const g = game;
    const running = Object.fromEntries(g.order.map((id) => [id, 0]));
    const rows = g.history.map((hh) => {
      for (const id of g.order) running[id] += hh.pts[id] || 0;
      return h('tr', null, h('td', null, String(hh.hand)),
        g.order.map((id) => { const pl = hh.places.indexOf(id); return h('td', { class: pl === 0 ? 'made-cell' : '' }, pl < 0 ? '—' : `${PLACE[pl]} +${hh.pts[id]} = ${running[id]}`); }));
    });
    return h('div', { class: 'overlay', onclick: (e) => { if (e.target === e.currentTarget) { showScores = false; render(); } } },
      h('div', { class: 'modal' },
        h('h2', null, '📋 Scoreboard'),
        h('p', { class: 'wait-note' }, `First to ${g.opts.target} points wins.`),
        h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'simple' },
          h('thead', null, h('tr', null, h('th', null, 'Hand'), g.order.map((id) => h('th', { style: { color: player(id).color } }, nameOf(id))))),
          h('tbody', null, rows.length ? rows : h('tr', null, h('td', { colspan: g.order.length + 1 }, 'No hands finished yet.'))),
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

  const spBid = { key: null, pick: null };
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
      // Tap a number, then confirm it — so a slip of the finger doesn't lock in the wrong bid
      const partnerBid = g.bids[g.partner];
      const handKey = `${g.dealer}|${g.score.join()}|${g.bags.join()}`;
      if (spBid.key !== handKey) { spBid.key = handKey; spBid.pick = null; }
      const pick = spBid.pick;
      const choose = (b) => { spBid.pick = b; render(); };
      const teamTotal = pick != null && pick > 0 && partnerBid > 0 ? pick + partnerBid : null;
      bidPanel = h('div', { class: 'bid-panel' },
        h('h3', null, 'How many tricks will you take?'),
        h('div', { class: 'bid-buttons' },
          g.opts.nil !== 'none' ? h('button', { class: `btn danger ${pick === 0 ? 'picked' : ''}`, title: '+100 if you take no tricks, −100 if you take any', onclick: () => choose(0) }, 'Nil') : null,
          Array.from({ length: 13 }, (_, i) => i + 1).map((b) => h('button', { class: `btn ${pick === b ? 'picked' : 'primary'}`, onclick: () => choose(b) }, String(b)))),
        pick != null ? h('button', { class: 'btn primary big sp-confirm', onclick: () => { spBid.pick = null; act({ type: 'bid', bid: pick }); } }, pick === 0 ? '✔ Confirm bid: Nil' : `✔ Confirm bid: ${pick}`) : h('div', { class: 'bid-note' }, 'Tap a number, then confirm.'),
        h('div', { class: 'bid-note' }, (partnerBid === null ? "Your partner hasn't bid yet." : `Your partner bid ${partnerBid === 0 ? (g.blind[g.partner] ? 'blind nil' : 'nil') : partnerBid}.`)
          + (teamTotal != null ? ` Team bid: ${teamTotal}${g.opts.ten200 === 'on' && teamTotal >= 10 ? ' — 10 for 200!' : ''}` : '')));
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
        h('td', { class: r.contract && r.made < r.contract ? 'miss-cell' : 'made-cell' }, r.contract ? `${r.contractPts > 0 ? '+' : ''}${r.contractPts}${r.ten200 ? ' (10 for 200)' : ''}` : '—'),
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
            endGameBtn(),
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
    active: false, stream: null, muted: false, speaking: false, ptt: false, roomDlg: false,
    peers: new Map(), // id -> { pc, audio, pending: [] }
    remoteState: new Map(),
    meter: null,
  };
  window.__fgnVoice = voice; // for tests and troubleshooting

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
    const r = voiceRole();
    const roomBtn = $('voiceRoomBtn');
    roomBtn.hidden = !voice.active;
    roomBtn.textContent = r.group ? `🏠 ${r.group}` : '🏠';
    roomBtn.classList.toggle('on', !!r.group);
    $('pttBtn').hidden = !(voice.active && r.quiet);
    if (!r.quiet && voice.ptt) setPtt(false);
    applyVoiceRoles();
    renderVoiceRoomDlg();
  }

  // ---- "Same room": one room speaker per group of devices sitting together ----
  const VOICE_ROOMS = ['Brock’s Living Room', 'Mammy’s Room', 'Walls'];
  function voiceRole() {
    const groups = (room && room.voiceGroups) || {};
    const group = groups[me] || null;
    const speaker = group ? (room.voiceSpeakers || {})[group] || null : null;
    return { group, speaker, quiet: !!(voice.active && group && speaker && speaker !== me), groups };
  }
  // Who plays whose sound, and whether my mic sends
  function applyVoiceRoles() {
    const r = voiceRole();
    const sameRoom = (id) => r.group && r.groups[id] === r.group;
    // The room speaker pauses its mic while someone in its room is holding "Hold to talk"
    const otherPtt = r.group && !r.quiet && [...voice.remoteState.entries()].some(([id, st]) => st.ptt && sameRoom(id));
    const micOn = !voice.muted && (r.quiet ? voice.ptt : !otherPtt);
    if (voice.stream) voice.stream.getAudioTracks().forEach((t) => { t.enabled = micOn; });
    for (const [id, p] of voice.peers) p.audio.muted = r.quiet || !!sameRoom(id);
  }
  function setPtt(on) {
    if (voice.ptt === on) return;
    voice.ptt = on;
    $('pttBtn').classList.toggle('on', on);
    $('pttBtn').textContent = on ? '🎤 Talking… (let go to stop)' : '🎤 Hold to talk';
    applyVoiceRoles();
    socket.emit('voice:state', { muted: voice.muted, speaking: on, ptt: on });
    voice.speaking = on;
    if (room) renderPlayers();
  }
  function renderVoiceRoomDlg() {
    const host = $('voiceRoomDlg');
    if (!voice.roomDlg || !voice.active || !room) { host.replaceChildren(); return; }
    const r = voiceRole();
    const byGroup = {};
    for (const [id, gname] of Object.entries(r.groups)) (byGroup[gname] = byGroup[gname] || []).push(id);
    const close = () => { voice.roomDlg = false; renderVoiceRoomDlg(); };
    const input = h('input', { type: 'text', maxlength: '24', placeholder: 'e.g. Kitchen' });
    const speakerName = r.speaker ? `${player(r.speaker).name}${r.speaker === me ? ' (this device)' : ''}` : 'nobody yet';
    host.replaceChildren(h('div', { class: 'overlay', onclick: (e) => { if (e.target === e.currentTarget) close(); } },
      h('div', { class: 'modal vr-modal' },
        h('h2', null, '🏠 Same room'),
        h('p', null, 'Sitting in the same room as other players? Group your devices so one of them — the ', h('b', null, 'room speaker'), ' — talks for the whole room. That stops echo and squealing.'),
        r.group ? h('div', { class: 'vr-status' },
          h('div', null, 'You’re in ', h('b', null, r.group), ' with ', (byGroup[r.group] || []).filter((id) => id !== me).map((id) => player(id).name).join(', ') || 'nobody else yet', '.'),
          h('div', null, '🔊 Room speaker: ', h('b', null, speakerName)),
          r.quiet ? h('div', { class: 'wait-note' }, 'This device stays quiet (no mic, no sound) — you’ll hear everyone through the room speaker. To talk from here, hold the 🎤 Hold to talk button.') : h('div', { class: 'wait-note' }, 'This device plays the family who aren’t here and listens for everyone in the room. Put it in the middle of the table.'),
          (() => {
            // Anyone in the room can hand the room speaker job to another device here
            const others = (byGroup[r.group] || []).filter((id) => id !== r.speaker && room.voice.includes(id));
            if (!others.length) return null;
            return h('div', { class: 'vr-speakers' },
              h('div', { class: 'picker-label' }, 'Choose the room speaker'),
              others.map((id) => h('button', { class: 'btn vr-join', onclick: () => socket.emit('voice:speaker', { id }) }, `🔊 ${id === me ? 'This device' : `${player(id).name}’s device`}`)));
          })(),
          h('div', { class: 'modal-actions', style: { justifyContent: 'flex-start' } },
            h('button', { class: 'btn', onclick: () => socket.emit('voice:group', { name: '' }) }, 'I’m not in the same room as anyone'))) : null,
        (() => {
          // The family's usual rooms are always listed, plus any room someone else has started
          const names = [...VOICE_ROOMS, ...Object.keys(byGroup).filter((gname) => !VOICE_ROOMS.includes(gname))].filter((gname) => gname !== r.group);
          return names.length ? h('div', { class: 'vr-groups' },
            h('div', { class: 'picker-label' }, r.group ? 'Switch rooms' : 'Which room are you in?'),
            names.map((gname) => { const ids = byGroup[gname] || []; return h('button', { class: 'btn big vr-join', onclick: () => socket.emit('voice:group', { name: gname }) }, `🏠 ${gname} `, h('span', { class: 'wait-note' }, ids.length ? `(${ids.map((id) => player(id).name).join(', ')})` : '')); })) : null;
        })(),
        h('div', { class: 'vr-new' },
          h('div', { class: 'picker-label' }, 'Somewhere else? Type a room name'),
          h('div', { style: { display: 'flex', gap: '8px' } }, input, h('button', { class: 'btn primary', onclick: () => { const v = input.value.trim(); if (v) socket.emit('voice:group', { name: v }); } }, 'Join'))),
        h('p', { class: 'wait-note vr-tip' }, '💡 Everyone in one room? You don’t need voice chat at all — it’s for talking with family who aren’t there.'),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn', onclick: close }, 'Close')))));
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
    voice.ptt = false;
    voice.roomDlg = false;
    stopMeter();
    renderVoiceButtons();
    if (room) renderPlayers();
  }

  function toggleMute() {
    voice.muted = !voice.muted;
    applyVoiceRoles();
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
      applyVoiceRoles();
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

  socket.on('voice:state', ({ id, muted, speaking, ptt }) => {
    voice.remoteState.set(id, { muted, speaking, ptt });
    applyVoiceRoles();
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
        const r = voiceRole();
        const loud = !voice.muted && peak > 14 && (!r.quiet || voice.ptt);
        let speaking = voice.speaking;
        if (loud) { speaking = true; quietSince = now; } else if (now - quietSince > 400) speaking = false;
        if (speaking !== voice.speaking) {
          voice.speaking = speaking;
          socket.emit('voice:state', { muted: voice.muted, speaking, ptt: voice.ptt });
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
  $('voiceRoomBtn').addEventListener('click', () => { voice.roomDlg = true; renderVoiceRoomDlg(); });
  {
    const b = $('pttBtn');
    const down = (e) => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch { /* ignore */ } setPtt(true); };
    const up = () => setPtt(false);
    b.addEventListener('pointerdown', down);
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, up);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('blur', up);
  }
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
      ? `Leave this game for now?\n\nYour seat is saved. To come back, choose it under "Continue a saved game" or use room code ${room.code}.`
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
  setBtn($('leaveBtn'), '🚪', 'Leave');

  // Larger text was removed; forget the old setting on devices that had it on.
  try { localStorage.removeItem('fgn_big'); } catch { /* ignore */ }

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
