// Saved games. On GoDaddy the app gets a MySQL database (DB_HOST, DB_PORT, DB_NAME,
// DB_USER, DB_PASSWORD are set automatically). Anywhere else - your own computer,
// Render - games are saved to a JSON file instead (data/saved-games.json, or SAVE_DIR).
//
// Every record belongs to a "site" (the web address it was played on), so games
// played on the GoDaddy preview link never mix with games played on brockgame.com.
const fs = require('fs');
const path = require('path');

const KEEP_DAYS = Number(process.env.SAVE_DAYS || 30);
const KEEP_MS = KEEP_DAYS * 24 * 60 * 60 * 1000;

// MySQL 8 signs in with "caching_sha2_password", which needs either an encrypted
// (TLS) connection or the server's public key. Try the safest option first:
//   1. TLS with a verified certificate
//   2. TLS without checking the certificate (still encrypted)
//   3. no TLS, fetching the server's key (works everywhere; only the first sign-in needs it)
// Set DB_SSL=verify to allow only option 1.
const CONNECT_MODES = [
  { name: 'TLS', opts: { ssl: { rejectUnauthorized: true } } },
  { name: 'TLS (certificate not checked)', opts: { ssl: { rejectUnauthorized: false } } },
  { name: 'no TLS', opts: { allowPublicKeyRetrieval: true } },
];

async function openPool() {
  const mysql = require('mysql2/promise');
  const base = {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    connectionLimit: 3,
    maxIdle: 1,
    idleTimeout: 60000,
    enableKeepAlive: true,
    connectTimeout: 10000,
    charset: 'utf8mb4',
  };
  const modes = process.env.DB_SSL === 'verify' ? CONNECT_MODES.slice(0, 1) : CONNECT_MODES;
  let lastErr = null;
  for (const mode of modes) {
    const pool = mysql.createPool({ ...base, ...mode.opts });
    try {
      await pool.query('SELECT 1');
      return { pool, mode: mode.name };
    } catch (e) {
      lastErr = e;
      await pool.end().catch(() => {});
      // Wrong password or database name won't be fixed by another mode.
      if (['ER_ACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR', 'ENOTFOUND', 'ECONNREFUSED'].includes(e.code)) break;
    }
  }
  throw lastErr;
}

function mysqlStore(pool) {
  let ready = null;
  const init = () => {
    if (!ready) {
      ready = pool.query(`CREATE TABLE IF NOT EXISTS fgn_saved_games (
        site VARCHAR(190) NOT NULL,
        code VARCHAR(8) NOT NULL,
        summary TEXT NOT NULL,
        data LONGTEXT NOT NULL,
        updated_at BIGINT NOT NULL,
        PRIMARY KEY (site, code),
        KEY updated_idx (updated_at)
      ) DEFAULT CHARSET=utf8mb4`).catch((e) => { ready = null; throw e; });
    }
    return ready;
  };
  return {
    kind: 'mysql',
    init,
    async put(rec) {
      await init();
      await pool.query(
        `INSERT INTO fgn_saved_games (site, code, summary, data, updated_at) VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE summary = VALUES(summary), data = VALUES(data), updated_at = VALUES(updated_at)`,
        [rec.site, rec.code, JSON.stringify(rec.summary), JSON.stringify(rec.data), rec.updatedAt],
      );
    },
    async get(site, code) {
      await init();
      const [rows] = await pool.query('SELECT summary, data, updated_at FROM fgn_saved_games WHERE site = ? AND code = ?', [site, code]);
      if (!rows.length) return null;
      return { site, code, summary: JSON.parse(rows[0].summary), data: JSON.parse(rows[0].data), updatedAt: Number(rows[0].updated_at) };
    },
    async list(site) {
      await init();
      const [rows] = await pool.query('SELECT code, summary, updated_at FROM fgn_saved_games WHERE site = ? AND updated_at > ? ORDER BY updated_at DESC LIMIT 50', [site, Date.now() - KEEP_MS]);
      return rows.map((r) => ({ code: r.code, summary: JSON.parse(r.summary), updatedAt: Number(r.updated_at) }));
    },
    async remove(site, code) {
      await init();
      await pool.query('DELETE FROM fgn_saved_games WHERE site = ? AND code = ?', [site, code]);
    },
    async prune() {
      await init();
      await pool.query('DELETE FROM fgn_saved_games WHERE updated_at < ?', [Date.now() - KEEP_MS]);
    },
    async close() { await pool.end(); },
  };
}

function fileStore() {
  const dir = process.env.SAVE_DIR || path.join(__dirname, 'data');
  const file = path.join(dir, 'saved-games.json');
  let db = {};
  try { db = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { db = {}; }
  let writing = Promise.resolve();
  const key = (site, code) => `${site}|${code}`;
  const flush = () => {
    const text = JSON.stringify(db);
    writing = writing.then(async () => {
      await fs.promises.mkdir(dir, { recursive: true });
      const tmp = `${file}.tmp`;
      await fs.promises.writeFile(tmp, text);
      await fs.promises.rename(tmp, file); // never leaves a half-written file
    }).catch((e) => console.error('Could not write saved games:', e.message));
    return writing;
  };
  return {
    kind: 'file',
    async put(rec) { db[key(rec.site, rec.code)] = JSON.parse(JSON.stringify(rec)); await flush(); },
    async get(site, code) { const r = db[key(site, code)]; return r ? JSON.parse(JSON.stringify(r)) : null; },
    async list(site) {
      const cutoff = Date.now() - KEEP_MS;
      return Object.values(db)
        .filter((r) => r.site === site && r.updatedAt > cutoff)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 50)
        .map((r) => ({ code: r.code, summary: r.summary, updatedAt: r.updatedAt }));
    },
    async remove(site, code) {
      if (db[key(site, code)]) { delete db[key(site, code)]; await flush(); }
    },
    async prune() {
      const cutoff = Date.now() - KEEP_MS;
      let changed = false;
      for (const [k, r] of Object.entries(db)) if (r.updatedAt < cutoff) { delete db[k]; changed = true; }
      if (changed) await flush();
    },
    async close() { await writing; },
  };
}

// Pick the store once, at start-up. If the database can't be reached, save to a
// file instead so games are still kept (GoDaddy keeps files between deploys).
let active = null;
let description = 'starting';
const ready = (async () => {
  if (process.env.DB_HOST) {
    try {
      const { pool, mode } = await openPool();
      const db = mysqlStore(pool);
      await db.init();
      active = db;
      description = `mysql, ${mode}`;
      return;
    } catch (e) {
      console.error(`Saved games: could not use the MySQL database (${e.code || 'error'}: ${String(e.message).slice(0, 160)}). Saving to a file instead.`);
    }
  }
  active = fileStore();
  description = 'file';
})();

const use = (fn) => async (...args) => { await ready; return active[fn](...args); };
module.exports = {
  ready,
  describe: () => description,
  get kind() { return active ? active.kind : 'starting'; },
  put: use('put'),
  get: use('get'),
  list: use('list'),
  remove: use('remove'),
  prune: use('prune'),
  close: use('close'),
  KEEP_DAYS,
};
