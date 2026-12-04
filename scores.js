// High score boards: saving finished games and building leaderboards.
//
// Where results are kept:
//   - If the DATABASE_URL environment variable is set (e.g. a free Neon Postgres database),
//     results go in a Postgres table and survive restarts and redeploys.
//   - Otherwise they go in data/scores.json next to this file. That's fine when you run the
//     server on your own computer, but Render's free plan erases local files when it sleeps.
//
// Each saved result looks like:
//   { game: 'yahtzee', kind: 'game' | 'round', at: ISO date,
//     players: [{ name, score, won }], teams?: [[names], [names]] }

const fs = require('fs');
const path = require('path');

const FILE = process.env.SCORES_FILE || path.join(__dirname, 'data', 'scores.json');

// How each game's "best scores" board works. Games not listed only have a wins board.
const BEST = {
  yahtzee: { order: 'high', label: 'Highest scores' },
  ohhell: { order: 'high', label: 'Highest final scores' },
  hearts: { order: 'low', label: 'Lowest winning scores' },
  spades: { order: 'high', label: 'Highest winning team scores', team: true },
  rummy: { order: 'high', label: 'Highest final scores' },
  gin: { order: 'high', label: 'Highest final scores' },
};

// What a "win" is called on each board.
const WIN_LABEL = {
  uno: 'Rounds won',
  rummy: 'Wins',
  gin: 'Wins',
};

class FileStore {
  constructor(file) {
    this.file = file;
    this.rows = [];
    try {
      this.rows = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!Array.isArray(this.rows)) this.rows = [];
    } catch { this.rows = []; }
    this.saving = Promise.resolve();
  }
  get name() { return `file ${this.file}`; }
  async init() {}
  async add(rec) {
    this.rows.push(rec);
    // write one save at a time; write to a temp file then rename so a crash can't corrupt it
    this.saving = this.saving.then(async () => {
      await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      await fs.promises.writeFile(tmp, JSON.stringify(this.rows));
      await fs.promises.rename(tmp, this.file);
    }).catch((e) => console.error('Could not save scores:', e.message));
    return this.saving;
  }
  async forGame(game) { return this.rows.filter((r) => r.game === game); }
}

class PgStore {
  constructor(url, PoolImpl) {
    const { Pool } = PoolImpl || require('pg');
    const local = /localhost|127\.0\.0\.1/.test(url);
    this.pool = new Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 3 });
  }
  get name() { return 'Postgres database'; }
  async init() {
    await this.pool.query(`CREATE TABLE IF NOT EXISTS game_results (
      id SERIAL PRIMARY KEY,
      game TEXT NOT NULL,
      at TIMESTAMPTZ NOT NULL DEFAULT now(),
      data JSONB NOT NULL
    )`);
    await this.pool.query('CREATE INDEX IF NOT EXISTS game_results_game ON game_results (game)');
  }
  async add(rec) {
    await this.pool.query('INSERT INTO game_results (game, at, data) VALUES ($1, $2, $3)', [rec.game, rec.at, JSON.stringify(rec)]);
  }
  async forGame(game) {
    const r = await this.pool.query('SELECT data FROM game_results WHERE game = $1 ORDER BY at', [game]);
    return r.rows.map((x) => (typeof x.data === 'string' ? JSON.parse(x.data) : x.data));
  }
}

function makeStore() {
  if (process.env.DATABASE_URL) return new PgStore(process.env.DATABASE_URL);
  return new FileStore(FILE);
}

const norm = (name) => String(name || '').trim().toLowerCase();

// Build the leaderboards for one game from its saved results.
function buildBoards(game, rows) {
  const byName = new Map();
  const touch = (name) => {
    const k = norm(name);
    if (!byName.has(k)) byName.set(k, { name, wins: 0, played: 0 });
    const e = byName.get(k);
    e.name = name; // keep the most recent spelling
    return e;
  };
  for (const r of rows) {
    for (const p of r.players) {
      const e = touch(p.name);
      e.played += 1;
      if (p.won) e.wins += 1;
    }
  }
  const wins = [...byName.values()]
    .filter((e) => e.wins > 0 || e.played > 0)
    .sort((a, b) => b.wins - a.wins || a.played - b.played || a.name.localeCompare(b.name))
    .slice(0, 15);

  let best = null;
  const cfg = BEST[game];
  if (cfg) {
    let entries = [];
    for (const r of rows) {
      if (r.kind !== 'game') continue;
      if (cfg.team && r.teams) {
        r.teams.forEach((names, t) => {
          const won = r.players.some((p) => p.team === t && p.won);
          if (!won) return;
          const score = r.players.find((p) => p.team === t).score;
          entries.push({ name: names.join(' & '), score, at: r.at });
        });
      } else if (game === 'hearts') {
        // lowest score among winners only (low is good in Hearts)
        r.players.filter((p) => p.won).forEach((p) => entries.push({ name: p.name, score: p.score, at: r.at }));
      } else {
        r.players.forEach((p) => entries.push({ name: p.name, score: p.score, at: r.at }));
      }
    }
    entries = entries.filter((e) => Number.isFinite(e.score));
    entries.sort((a, b) => (cfg.order === 'high' ? b.score - a.score : a.score - b.score) || String(a.at).localeCompare(String(b.at)));
    best = { label: cfg.label, order: cfg.order, entries: entries.slice(0, 10) };
  }

  const recent = rows.filter((r) => r.kind === 'game' || game === 'uno').slice(-5).reverse().map((r) => ({
    at: r.at,
    kind: r.kind,
    winners: r.players.filter((p) => p.won).map((p) => p.name),
    players: r.players.map((p) => p.name),
  }));

  return {
    game,
    winLabel: WIN_LABEL[game] || 'Wins',
    totalGames: rows.filter((r) => r.kind === 'game').length,
    totalRounds: rows.filter((r) => r.kind === 'round').length,
    wins,
    best,
    recent,
  };
}

// Where does `score` rank on the best-scores board? (1 = best). null if the game has no such board.
function rankOf(game, rows, score) {
  const board = buildBoards(game, rows).best;
  if (!board) return null;
  const all = board.entries.map((e) => e.score);
  const better = all.filter((s) => (board.order === 'high' ? s > score : s < score)).length;
  return better + 1;
}

// ---- turning a finished game into result records ----
// Returns new records for anything that finished since last time (tracked with keys on the game state).
function collectResults(game, names) {
  const out = [];
  const nameOf = (id) => names[id] || 'Player';
  const done = game._saved || (game._saved = []);
  const add = (key, rec) => {
    if (done.includes(key)) return;
    done.push(key);
    out.push({ ...rec, game: game.type, at: new Date().toISOString() });
  };
  const finishedOk = game.finished && !game.aborted;

  switch (game.type) {
    case 'yahtzee': {
      if (!finishedOk) break;
      const { totals } = require('./games/yahtzee');
      const t = Object.fromEntries(game.order.map((id) => [id, totals(game.scores[id], game.yBonus[id]).total]));
      const best = Math.max(...Object.values(t));
      add('final', { kind: 'game', players: game.order.map((id) => ({ name: nameOf(id), score: t[id], won: t[id] === best })) });
      break;
    }
    case 'ohhell': {
      if (!finishedOk) break;
      const best = Math.max(...game.order.map((id) => game.scores[id]));
      add('final', { kind: 'game', players: game.order.map((id) => ({ name: nameOf(id), score: game.scores[id], won: game.scores[id] === best })) });
      break;
    }
    case 'hearts': {
      if (!finishedOk) break;
      add('final', { kind: 'game', players: game.order.map((id) => ({ name: nameOf(id), score: game.scores[id], won: game.winners.includes(id) })) });
      break;
    }
    case 'spades': {
      if (!finishedOk) break;
      const players = [];
      game.teams.forEach((ids, t) => ids.forEach((id) => players.push({ name: nameOf(id), score: game.score[t], won: t === game.winningTeam, team: t })));
      add('final', { kind: 'game', players, teams: game.teams.map((ids) => ids.map(nameOf)) });
      break;
    }
    case 'wahoo': {
      if (!finishedOk) break;
      add('final', { kind: 'game', players: game.order.map((id) => ({ name: nameOf(id), score: game.marbles[id].filter((m) => m.zone === 'home').length, won: game.winners.includes(id) })) });
      break;
    }
    case 'uno': {
      for (const h of game.history) {
        add(`r${h.round}`, { kind: 'round', players: game.order.map((id) => ({ name: nameOf(id), score: null, won: id === h.winner })) });
      }
      break;
    }
    case 'rummy':
    case 'gin': {
      if (game.opts.length === 'tally') {
        for (const h of game.history) {
          if (!h.winner) continue;
          add(`h${h.hand}`, { kind: 'round', players: game.order.map((id) => ({ name: nameOf(id), score: null, won: id === h.winner })) });
        }
      } else if (finishedOk) {
        add('final', { kind: 'game', players: game.order.map((id) => ({ name: nameOf(id), score: game.scores[id], won: game.winners.includes(id) })) });
      }
      break;
    }
    default:
      break;
  }
  return out;
}

module.exports = { makeStore, FileStore, PgStore, buildBoards, rankOf, collectResults, BEST };
