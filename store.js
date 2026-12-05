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

function mysqlStore() {
  const mysql = require('mysql2/promise');
  const pool = mysql.createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    connectionLimit: 3,
    maxIdle: 1,
    idleTimeout: 60000,
    enableKeepAlive: true,
    charset: 'utf8mb4',
  });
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
    async put(rec) { db[key(rec.site, rec.code)] = rec; await flush(); },
    async get(site, code) { return db[key(site, code)] || null; },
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

module.exports = process.env.DB_HOST ? mysqlStore() : fileStore();
module.exports.KEEP_DAYS = KEEP_DAYS;
