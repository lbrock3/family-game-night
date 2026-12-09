// The Oregon Trail pictures, drawn in the style of an Apple II's high-resolution screen:
// chunky pixels, a black sky and the machine's six colors. Every picture here is drawn
// from scratch in code for Family Game Night.
(function (root) {
  const C = { K: '#000000', W: '#ffffff', G: '#3fc42a', V: '#c64ff2', O: '#f27a24', B: '#2a9df4' };
  const W = 280;

  function px(ctx, x, y, w, h, c) { ctx.fillStyle = C[c] || c; ctx.fillRect(Math.round(x), Math.round(y), w, h); }
  // A sprite is a list of rows; each letter is a color, '.' is see-through
  function sprite(ctx, rows, x, y, flip, scale = 1, recolor) {
    const w = rows[0].length;
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      for (let c = 0; c < w; c++) {
        let ch = row[c];
        if (ch === '.' || ch === ' ') continue;
        if (recolor && recolor[ch]) ch = recolor[ch];
        px(ctx, x + (flip ? w - 1 - c : c) * scale, y + r * scale, scale, scale, ch);
      }
    }
  }
  // Apple II mixed colors were made of alternating pixels
  function dither(ctx, x, y, w, h, a, b, step = 1) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const c = (i + j) % 2 === 0 ? a : b;
      if (c) px(ctx, x + i * step, y + j * step, step, step, c);
    }
  }

  // ---------- sprites ----------
  const WAGON = [
    '....................WWWWWWWWWWWWWW.....',
    '..................WWWWWWWWWWWWWWWWWW...',
    '.................WWWWWWWWWWWWWWWWWWWW..',
    '.................WWWWWWWWWWWWWWWWWWWW..',
    '.................WWWWWWWWWWWWWWWWWWWW..',
    '.................WWWWWWWWWWWWWWWWWWWW..',
    '.................WWWWWWWWWWWWWWWWWWWW..',
    '..OO.............OOOOOOOOOOOOOOOOOOOO..',
    '.OOOOOOOOOOO.....OOOOOOOOOOOOOOOOOOOO..',
    'OOOOOOOOOOOOOWWWWOOOOOOOOOOOOOOOOOOOO..',
    '.OOOOOOOOOOO.....OOOOOOOOOOOOOOOOOOOO..',
  ];
  const LEGS = [['..O.O...O.O.', '..O.O...O.O.', '..O.O...O.O.'], ['.O...O.O...O', '.O...O.O...O', 'O.....O.....']];
  const WHEEL = [['.WWW.', 'W.W.W', 'WWWWW', 'W.W.W', '.WWW.'], ['.WWW.', 'WW.WW', 'W.W.W', 'WW.WW', '.WWW.']];
  function wagon(ctx, x, y, frame, opts = {}) {
    const k = opts.scale || 1;
    sprite(ctx, WAGON, x, y, false, k, opts.color ? { W: opts.color } : null);
    if (!opts.raft) {
      sprite(ctx, LEGS[frame % 2], x, y + 11 * k, false, k);
      sprite(ctx, WHEEL[frame % 2], x + 19 * k, y + 10 * k, false, k);
      sprite(ctx, WHEEL[frame % 2], x + 32 * k, y + 10 * k, false, k);
    } else {
      px(ctx, x + 14 * k, y + 11 * k, 26 * k, 2 * k, 'O');
    }
  }

  const ANIMALS = {
    bison: { w: 22, rows: [
      '.....OOOOOOO..........',
      '...OOOOOOOOOOOOO......',
      '..OOOOOOOOOOOOOOOOOO..',
      '.OOOOOOOOOOOOOOOOOOOOW',
      'OOOOOOOOOOOOOOOOOOOOOW',
      'OOOOOOOOOOOOOOOOOOOOO.',
      '.OOOOOOOOOOOOOOOOOOOO.',
      '..OOOOOOOOOOOOOOOOOO..',
      '..OO.OO......OO.OO....',
      '..OO.OO......OO.OO....',
      '..O...O......O...O....'] },
    deer: { w: 15, rows: [
      '............W.W',
      '............WWW',
      '...........OOOO',
      '...........OOO.',
      'W.OOOOOOOOOOO..',
      '.OOOOOOOOOOOO..',
      '.OOOOOOOOOOO...',
      '..O.O....O.O...',
      '..O.O....O.O...',
      '..O..O..O..O...'] },
    elk: { w: 18, rows: [
      '..............W.W.',
      '.............W.WW.',
      '..............WW..',
      '.............OOOOO',
      '.............OOOO.',
      'W..OOOOOOOOOOOOO..',
      '.OOOOOOOOOOOOOOO..',
      '.OOOOOOOOOOOOOO...',
      '..OO.O.....O.OO...',
      '..O..O.....O..O...',
      '..O...O...O...O...'] },
    bear: { w: 17, rows: [
      '.....VVVVVV......',
      '...VVVVVVVVVVV.VV',
      '..VVVVVVVVVVVVVVV',
      '.VVVVVVVVVVVVVVVW',
      '.VVVVVVVVVVVVVV..',
      '..VVV.VV...VV.VV.',
      '..VV..VV...VV..V.'] },
    rabbit: { w: 8, rows: [
      '.....W.W',
      '.....WW.',
      '.WWWWWWW',
      'WWWWWWW.',
      '.W...W..'] },
    squirrel: { w: 7, rows: [
      'OO.....',
      'OOO..OO',
      '.OOOOOO',
      '..O..O.'] },
  };
  const HUNTER = [
    '..W..',
    '.WWW.',
    '..W..',
    'WWWWW',
    '..W..',
    '..W..',
    '.W.W.',
    '.W.W.'];

  // ---------- backgrounds ----------
  function sky(ctx, h) { px(ctx, 0, 0, W, h, 'K'); }
  function ground(ctx, y, h, dry) {
    px(ctx, 0, y, W, h, 'K');
    dither(ctx, 0, y, W / 2, Math.ceil(h / 2), dry ? 'O' : 'G', null, 2);
    px(ctx, 0, y, W, 1, dry ? 'O' : 'G');
  }
  function stars(ctx, h, seed) {
    for (let i = 0; i < 24; i++) px(ctx, (i * 97 + seed * 13) % W, (i * 37) % Math.max(10, h - 8), 1, 1, 'W');
  }
  function hills(ctx, y, color, seed, amp = 10) {
    for (let x = 0; x < W; x += 2) {
      const hgt = Math.round(amp * (0.5 + 0.5 * Math.sin((x + seed * 31) / 23) * Math.cos((x + seed) / 41)));
      px(ctx, x, y - hgt, 2, hgt, color);
    }
  }
  function peaks(ctx, y, color, seed, size = 30, snow = true) {
    for (let i = 0; i < 6; i++) {
      const cx = ((i * 61 + seed * 17) % (W + 40)) - 20;
      const hgt = size * (0.6 + ((i * 7 + seed) % 5) / 8);
      for (let r = 0; r < hgt; r++) {
        const half = Math.round(r * 1.1);
        px(ctx, cx - half, y - hgt + r, half * 2 + 1, 1, snow && r < hgt * 0.25 ? 'W' : color);
      }
    }
  }
  function tree(ctx, x, y, s = 1) {
    for (let r = 0; r < 10 * s; r++) px(ctx, x - Math.floor(r / 2), y - 12 * s + r, Math.floor(r / 2) * 2 + 1, 1, 'G');
    px(ctx, x, y - 2 * s, 1, 3 * s, 'O');
  }
  function water(ctx, y, h, t) {
    px(ctx, 0, y, W, h, 'B');
    for (let j = 0; j < h; j += 4) for (let x = (j * 7 + Math.floor(t / 120)) % 16; x < W; x += 16) px(ctx, x, y + j + 1, 5, 1, 'W');
  }
  function weather(ctx, w, rain, h, t) {
    if (!rain || rain === 'none') return;
    const snow = rain.includes('snow');
    const n = rain.startsWith('heavy') ? 70 : 30;
    for (let i = 0; i < n; i++) {
      const x = (i * 53 + (snow ? t / 40 : t / 8) * (i % 3 + 1)) % W;
      const y = (i * 29 + (snow ? t / 30 : t / 4)) % h;
      if (snow) px(ctx, x, y, 1, 1, 'W'); else px(ctx, x, y, 1, 3, 'B');
    }
  }

  // ---------- landmarks ----------
  const SCENES = {
    town(ctx, base) {
      for (let i = 0; i < 6; i++) {
        const x = 20 + i * 42, hgt = 26 + (i % 3) * 10;
        px(ctx, x, base - hgt, 34, hgt, i % 2 ? 'O' : 'W');
        px(ctx, x - 2, base - hgt - 3, 38, 3, i % 2 ? 'W' : 'O');
        for (let k = 0; k < 2; k++) px(ctx, x + 6 + k * 14, base - hgt + 8, 6, 7, 'K');
        px(ctx, x + 14, base - 12, 6, 12, 'K');
      }
    },
    fort(ctx, base) {
      for (let x = 50; x < 230; x += 4) { px(ctx, x, base - 30, 3, 30, 'O'); px(ctx, x + 1, base - 32, 1, 2, 'O'); }
      px(ctx, 40, base - 50, 30, 50, 'W'); px(ctx, 36, base - 54, 38, 4, 'O');
      px(ctx, 210, base - 50, 30, 50, 'W'); px(ctx, 206, base - 54, 38, 4, 'O');
      for (const x of [48, 58, 218, 228]) px(ctx, x, base - 42, 4, 6, 'K');
      px(ctx, 126, base - 26, 28, 26, 'K'); px(ctx, 139, base - 26, 2, 26, 'O');
      px(ctx, 139, base - 62, 1, 32, 'W'); px(ctx, 140, base - 62, 14, 8, 'B'); dither(ctx, 140, base - 58, 14, 4, 'O', 'W');
    },
    river(ctx, base, t) {
      water(ctx, base - 22, 22, t);
      px(ctx, 0, base - 24, W, 2, 'G');
      hills(ctx, base - 24, 'G', 3, 8);
      for (let x = 10; x < W; x += 46) tree(ctx, x, base - 26);
    },
    chimney(ctx, base) {
      hills(ctx, base, 'O', 7, 6);
      for (let r = 0; r < 24; r++) px(ctx, 140 - (24 - r) * 1.8, base - 24 + r, (24 - r) * 3.6 + 10, 1, 'O');
      px(ctx, 135, base - 92, 10, 70, 'O');
      px(ctx, 137, base - 98, 6, 6, 'O');
      for (let y = base - 92; y < base - 24; y += 6) px(ctx, 135, y, 2, 3, 'W');
    },
    dome(ctx, base) {
      for (let r = 0; r < 40; r++) {
        const half = Math.round(Math.sqrt(1 - ((40 - r) / 40) ** 2) * 90);
        px(ctx, 140 - half, base - 40 + r, half * 2, 1, r < 4 ? 'W' : 'O');
      }
      for (let i = 0; i < 18; i++) px(ctx, 80 + i * 7, base - 18 + (i % 3) * 4, 3, 1, 'W');
    },
    pass(ctx, base) {
      peaks(ctx, base - 10, 'V', 4, 40);
      hills(ctx, base, 'G', 2, 14);
    },
    springs(ctx, base, t) {
      hills(ctx, base - 6, 'G', 9, 10);
      for (const [x, w] of [[40, 50], [130, 70], [220, 40]]) {
        px(ctx, x, base - 8, w, 6, 'B');
        const bub = Math.floor(t / 200) % 6;
        px(ctx, x + w / 2, base - 12 - bub * 3, 2, 2, 'W');
        px(ctx, x + w / 3, base - 10 - ((bub + 3) % 6) * 2, 1, 1, 'W');
      }
    },
    mountains(ctx, base) {
      peaks(ctx, base - 6, 'V', 11, 46);
      for (let x = 6; x < W; x += 18) tree(ctx, x, base, 1 + (x % 3 === 0 ? 0.5 : 0));
    },
    valley(ctx, base) {
      px(ctx, 220, 18, 24, 24, 'O');
      hills(ctx, base - 30, 'V', 5, 18);
      px(ctx, 0, base - 30, W, 30, 'G');
      dither(ctx, 0, base - 30, W / 2, 15, 'G', 'O', 2);
      px(ctx, 0, base - 12, W, 4, 'B');
      for (let x = 12; x < W; x += 34) tree(ctx, x, base - 14, 1.3);
      px(ctx, 60, base - 40, 30, 16, 'W'); px(ctx, 56, base - 44, 38, 4, 'O'); px(ctx, 72, base - 32, 6, 8, 'K');
    },
  };

  // A full picture of a place (280 x 120)
  function place(ctx, scene, t, rain) {
    const H = 120;
    sky(ctx, H);
    const base = 100;
    ground(ctx, base, H - base, scene === 'chimney' || scene === 'dome');
    (SCENES[scene] || SCENES.pass)(ctx, base, t || 0);
    weather(ctx, null, rain, base, t || 0);
  }

  // The wagon rolling along the trail. progress: 0..1 along this stretch
  function travel(ctx, v, t, moving) {
    const H = 120;
    const base = 92;
    sky(ctx, H);
    const mountains = v.mountains;
    if (mountains) peaks(ctx, base - 4, 'V', 3, 34);
    else hills(ctx, base, 'G', 1, 6);
    // The next landmark grows on the horizon as you get close
    const near = v.legMiles ? 1 - v.toNext / v.legMiles : 0;
    if (v.nextScene && near > 0.55) {
      const s = (near - 0.55) / 0.45;
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, W, base); ctx.clip();
      ctx.translate(-Math.round(230 * (1 - s)), 0);
      if (v.nextScene !== 'river' && v.nextScene !== 'valley' && v.nextScene !== 'springs') (SCENES[v.nextScene] || SCENES.pass)(ctx, base, t);
      ctx.restore();
    }
    ground(ctx, base, H - base, false);
    if (v.nextScene === 'river' && near > 0.9) water(ctx, base + 2, 6, t);
    // Grass tufts scroll past
    const shift = moving ? Math.floor(t / 60) % 40 : 0;
    for (let x = -40; x < W + 40; x += 40) px(ctx, x + shift, base + 14, 3, 2, 'G');
    // The wagon(s)
    const frame = moving ? Math.floor(t / 180) % 2 : 0;
    const list = (v.wagons || []).filter((w) => w.people.some((p) => p.alive)).slice(0, 4);
    const n = Math.max(1, list.length);
    const gap = n > 2 ? 48 : 66;
    const x0 = Math.round(140 - ((n - 1) * gap + 78) / 2);
    for (let i = n - 1; i >= 0; i--) {
      wagon(ctx, x0 + i * gap, base - 24 + (i % 2) * 4, (frame + i) % 2, { scale: 2 });
    }
    weather(ctx, null, v.rain, base, t);
  }

  function river(ctx, t, progress, tipped) {
    const H = 120;
    sky(ctx, H);
    hills(ctx, 40, 'G', 8, 6);
    px(ctx, 0, 40, W, 6, 'G');
    water(ctx, 46, 54, t);
    ground(ctx, 100, 20, false);
    const x = 200 - progress * 180;
    if (tipped) {
      ctx.save(); ctx.translate(x + 40, 74); ctx.rotate(0.5); wagon(ctx, -40, -14, 0, { raft: true, scale: 2 }); ctx.restore();
    } else wagon(ctx, x, 52 + Math.round(Math.sin(t / 300) * 1.5), 0, { raft: true, scale: 2 });
  }

  function tomb(ctx) {
    const H = 120;
    sky(ctx, H);
    stars(ctx, 80, 3);
    ground(ctx, 96, 24, false);
    px(ctx, 115, 40, 50, 56, 'W');
    px(ctx, 120, 34, 40, 6, 'W'); px(ctx, 126, 30, 28, 4, 'W');
    px(ctx, 138, 46, 4, 18, 'K'); px(ctx, 131, 52, 18, 4, 'K');
    for (let i = 0; i < 5; i++) px(ctx, 122 + i * 8, 72 + (i % 2) * 6, 5, 1, 'K');
    dither(ctx, 108, 96, 32, 3, 'O', 'G', 2);
  }

  // ---------- hunting ----------
  const FIELD_H = 192;
  function huntField(ctx, plains, t) {
    sky(ctx, 60);
    if (!plains) peaks(ctx, 60, 'V', 6, 30);
    else hills(ctx, 60, 'G', 4, 8);
    px(ctx, 0, 60, W, FIELD_H - 60, 'K');
    dither(ctx, 0, 60, W / 2, (FIELD_H - 60) / 2, 'G', null, 2);
    for (const [x, y] of [[20, 90], [250, 120], [60, 170], [200, 80], [140, 186]]) {
      if (plains) { px(ctx, x, y, 10, 3, 'G'); px(ctx, x + 3, y - 3, 4, 3, 'G'); }
      else tree(ctx, x, y, 1.4);
    }
  }
  function animal(ctx, a, x, t) {
    const A = ANIMALS[a.kind];
    if (!A) return;
    const h = A.rows.length;
    if (a.dead) {
      // lying on its back
      sprite(ctx, [...A.rows].reverse(), Math.round(x - A.w), Math.round(a.y - h * 2 + 4), a.dir < 0, 2);
      return;
    }
    const bob = Math.floor(t / 150) % 2;
    sprite(ctx, A.rows, Math.round(x - A.w), Math.round(a.y - h * 2 + bob), a.dir < 0, 2);
  }
  function hunter(ctx, x, y, color) { sprite(ctx, HUNTER, x - 5, y, false, 2, { W: color || 'W' }); }

  // ---------- the trail map ----------
  const GEO = {
    independence: [-94.42, 39.09], kansas: [-95.68, 39.07], bigblue: [-96.65, 39.82], kearney: [-99.0, 40.65],
    chimney: [-103.35, 41.7], laramie: [-104.56, 42.21], indrock: [-107.13, 42.49], southpass: [-108.92, 42.36],
    greenriver: [-110.1, 42.0], bridger: [-110.39, 41.32], soda: [-111.6, 42.65], fthall: [-112.43, 43.02],
    snake: [-115.33, 42.95], boise: [-116.95, 43.79], bluemtns: [-118.25, 45.45], wallawalla: [-118.95, 46.06],
    dalles: [-121.18, 45.6], willamette: [-122.6, 45.36],
  };
  const P = (id) => { const [lon, lat] = GEO[id]; return [(lon + 125) * 8.6 + 6, (48 - lat) * 15 + 8]; };
  const LINKS = [['independence', 'kansas'], ['kansas', 'bigblue'], ['bigblue', 'kearney'], ['kearney', 'chimney'], ['chimney', 'laramie'], ['laramie', 'indrock'], ['indrock', 'southpass'], ['southpass', 'greenriver'], ['greenriver', 'soda'], ['southpass', 'bridger'], ['bridger', 'soda'], ['soda', 'fthall'], ['fthall', 'snake'], ['snake', 'boise'], ['boise', 'bluemtns'], ['bluemtns', 'wallawalla'], ['wallawalla', 'dalles'], ['bluemtns', 'dalles'], ['dalles', 'willamette']];
  function line(ctx, a, b, color, dotted) {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]));
    for (let i = 0; i <= n; i++) {
      if (dotted && i % 3 === 2) continue;
      px(ctx, a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n, 1, 1, color);
    }
  }
  function map(ctx, v) {
    px(ctx, 0, 0, W, 160, 'K');
    // land and a few mountains
    dither(ctx, 0, 0, W / 2, 80, 'G', null, 2);
    for (const [x, y, s] of [[150, 50, 12], [170, 70, 10], [130, 75, 9], [185, 45, 9], [40, 40, 10], [34, 70, 9], [100, 40, 8]]) for (let r = 0; r < s; r++) px(ctx, x - r, y - s + r, r * 2 + 1, 1, r < 3 ? 'W' : 'V');
    // rivers along the trail
    for (const [a, b] of [['kearney', 'chimney'], ['chimney', 'laramie'], ['fthall', 'snake'], ['snake', 'boise'], ['wallawalla', 'dalles'], ['dalles', 'willamette']]) {
      const pa = P(a), pb = P(b);
      line(ctx, [pa[0], pa[1] + 3], [pb[0], pb[1] + 3], 'B');
    }
    px(ctx, 0, 0, 4, 160, 'B');
    const been = new Set();
    for (let i = 1; i < v.route.length; i++) been.add(`${v.route[i - 1]}|${v.route[i]}`);
    for (const [a, b] of LINKS) line(ctx, P(a), P(b), been.has(`${a}|${b}`) ? 'O' : 'W', !been.has(`${a}|${b}`));
    for (const id of Object.keys(GEO)) { const [x, y] = P(id); px(ctx, x - 1, y - 1, 3, 3, v.route.includes(id) ? 'O' : 'W'); }
    // where we are now
    let here;
    if (v.at) here = P(v.at);
    else if (v.from && v.next) { const a = P(v.from), b = P(v.next); const f = v.legMiles ? 1 - v.toNext / v.legMiles : 0; here = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]; if (v.from === v.next) here = a; }
    if (here) { px(ctx, here[0] - 3, here[1] - 3, 7, 7, 'K'); px(ctx, here[0] - 2, here[1] - 2, 5, 5, 'V'); px(ctx, here[0] - 1, here[1] - 1, 3, 3, 'W'); }
  }
  function mapPoints() { return Object.fromEntries(Object.keys(GEO).map((id) => [id, P(id)])); }

  root.OregonArt = { C, W, FIELD_H, px, sprite, wagon, place, travel, river, tomb, huntField, animal, hunter, map, mapPoints, ANIMALS, SCENES };
})(typeof window !== 'undefined' ? window : globalThis);
