'use strict';

/**
 * Room persistence for Energy Chess.
 *
 * Rooms are kept in process memory for fast access, but every meaningful
 * change is mirrored into Postgres (Neon). When the server restarts (Render
 * free plan sleeps, deploys, crashes) the rooms are loaded back with their
 * move list, clocks and player tokens, so reconnecting players resume the
 * same game instead of losing it.
 */

const { Pool } = require('pg');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS chess_rooms (
  code       text PRIMARY KEY,
  data       jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chess_rooms_updated_at_idx ON chess_rooms (updated_at);

CREATE TABLE IF NOT EXISTS chess_games (
  id          bigserial PRIMARY KEY,
  code        text NOT NULL,
  white       text NOT NULL,
  black       text NOT NULL,
  result      text NOT NULL,
  winner      text,
  reason      text NOT NULL,
  time_key    text,
  moves       jsonb NOT NULL,
  started_at  timestamptz,
  finished_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS chess_games_room_idx ON chess_games (code, finished_at);
CREATE INDEX IF NOT EXISTS chess_games_finished_idx ON chess_games (finished_at DESC);
CREATE TABLE IF NOT EXISTS chess_tournaments (
  id text PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chess_tournaments_updated_idx ON chess_tournaments (updated_at DESC);
`;

const TTL_SQL = "interval '6 hours'";
const GAMES_TTL_SQL = "interval '180 days'";
const WRITE_DEBOUNCE_MS = 400;
const MAX_ROWS = 5000;
const MAX_MEMORY_GAMES = 200;


function normalizeUrl(raw) {
  try {
    const url = new URL(raw);
    const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
    if (!local && !url.searchParams.has('sslmode')) url.searchParams.set('sslmode', 'require');
    return url.toString();
  } catch {
    return raw;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {string|undefined} databaseUrl
 */
function createStore(databaseUrl) {
  const enabled = Boolean(databaseUrl && databaseUrl.trim());
  /** @type {import('pg').Pool|null} */
  let pool = null;
  let ready = false;
  let failing = 0;

  /** code -> { data, timer } */
  const pending = new Map();

  /** last finished games, used when Postgres is off or unreachable */
  const memGames = [];
  const memKeys = new Set();
  let memSeq = 0;

  async function init() {
    if (!enabled) {
      console.warn('[store] DATABASE_URL is not set — rooms will live in memory only');
      return [];
    }

    pool = new Pool({
      connectionString: normalizeUrl(databaseUrl.trim()),
      max: 4,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 10_000,
      application_name: 'energy-chess',
    });
    pool.on('error', (err) => {
      console.error('[store] idle client error:', err.message);
    });

    let lastError;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await pool.query(SCHEMA);
        ready = true;
        break;
      } catch (err) {
        lastError = err;
        console.error(`[store] init attempt ${attempt} failed:`, err.message);
        if (attempt < 3) await sleep(1500 * attempt);
      }
    }

    if (!ready) {
      console.error('[store] running without persistence:', lastError && lastError.message);
      return [];
    }

    try {
      const { rows } = await pool.query(
        `SELECT code, data FROM chess_rooms
          WHERE updated_at > now() - ${TTL_SQL}
          ORDER BY updated_at DESC
          LIMIT ${MAX_ROWS}`
      );
      console.log(`[store] connected to Postgres, ${rows.length} saved room(s)`);
      return rows;
    } catch (err) {
      console.error('[store] could not load saved rooms:', err.message);
      return [];
    }
  }

  function schedule(code) {
    const entry = pending.get(code);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      pending.delete(code);
      void write(code, entry.data);
    }, WRITE_DEBOUNCE_MS);
    // do not keep the process alive just for a pending write
    if (typeof entry.timer.unref === 'function') entry.timer.unref();
  }

  async function write(code, data) {
    if (!ready || !pool) return;
    const sql = `INSERT INTO chess_rooms (code, data, updated_at)
                 VALUES ($1, $2::jsonb, now())
                 ON CONFLICT (code)
                 DO UPDATE SET data = EXCLUDED.data, updated_at = now()`;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await pool.query(sql, [code, JSON.stringify(data)]);
        if (failing) console.log('[store] writes recovered');
        failing = 0;
        return;
      } catch (err) {
        if (attempt === 2) {
          if (failing++ === 0) console.error('[store] write failed:', err.message);
        } else {
          await sleep(400);
        }
      }
    }
  }

  /**
   * Mirror a room into Postgres. The supplied snapshot is what gets written,
   * so callers should pass a freshly serialized room.
   * @param {string} code
   * @param {object} data
   * @param {boolean} [immediate] write right away (game over, etc.)
   */
  function save(code, data, immediate = false) {
    if (!ready || !pool) return;
    const entry = pending.get(code);
    if (entry && entry.timer) clearTimeout(entry.timer);
    if (immediate) {
      pending.delete(code);
      void write(code, data);
      return;
    }
    pending.set(code, { data, timer: null });
    schedule(code);
  }

  function remove(code) {
    const entry = pending.get(code);
    if (entry && entry.timer) clearTimeout(entry.timer);
    pending.delete(code);
    if (!ready || !pool) return;
    pool
      .query('DELETE FROM chess_rooms WHERE code = $1', [code])
      .catch((err) => console.error('[store] delete failed:', err.message));
  }

  async function prune() {
    if (!ready || !pool) return;
    try {
      const { rowCount } = await pool.query(
        `DELETE FROM chess_rooms WHERE updated_at < now() - ${TTL_SQL}`
      );
      if (rowCount) console.log(`[store] pruned ${rowCount} expired room(s)`);
      const games = await pool.query(
        `DELETE FROM chess_games WHERE finished_at < now() - ${GAMES_TTL_SQL}`
      );
      if (games.rowCount) console.log(`[store] pruned ${games.rowCount} old game(s)`);
    } catch (err) {
      console.error('[store] prune failed:', err.message);
    }
  }

  /**
   * Store a finished game for the history page.
   * @param {object} game
   */
  async function addGame(game) {
    const finishedAt = new Date(game.finishedAt || Date.now());
    const key = `${game.code}:${finishedAt.getTime()}`;

    if (!memKeys.has(key)) {
      memKeys.add(key);
      memGames.unshift({
        id: 'm' + ++memSeq,
        code: game.code,
        white: game.white,
        black: game.black,
        result: game.result,
        winner: game.winner || null,
        reason: game.reason,
        timeKey: game.timeKey || null,
        startedAt: game.startedAt ? new Date(game.startedAt).toISOString() : null,
        finishedAt: finishedAt.toISOString(),
        moves: game.moves || [],
      });
      if (memGames.length > MAX_MEMORY_GAMES) {
        const dropped = memGames.pop();
        memKeys.delete(`${dropped.code}:${new Date(dropped.finishedAt).getTime()}`);
      }
    }

    if (!ready || !pool) return;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const { rows } = await pool.query(
          `INSERT INTO chess_games
             (code, white, black, result, winner, reason, time_key, moves, started_at, finished_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
           ON CONFLICT (code, finished_at) DO NOTHING
           RETURNING id::text AS id`,
          [
            game.code,
            game.white,
            game.black,
            game.result,
            game.winner || null,
            game.reason,
            game.timeKey || null,
            JSON.stringify(game.moves || []),
            game.startedAt ? new Date(game.startedAt) : null,
            finishedAt,
          ]
        );
        if (rows[0]) {
          const entry = memGames.find(
            (g) => g.code === game.code && g.finishedAt === finishedAt.toISOString()
          );
          if (entry) entry.id = rows[0].id;
        }
        return;
      } catch (err) {
        if (attempt === 3) {
          // the game stays in memGames, so it is still visible until restart
          console.error('[store] could not save game to history:', err.message);
        } else {
          await sleep(400 * attempt);
        }
      }
    }
  }

  /** @returns {Promise<{games: object[]}>} */
  async function listGames(limit = 20, offset = 0) {
    const lim = Math.min(50, Math.max(1, Number(limit) || 20));
    const off = Math.max(0, Number(offset) || 0);

    if (ready && pool) {
      try {
        const { rows } = await pool.query(
          `SELECT id::text AS id, code, white, black, result, winner, reason,
                  time_key AS "timeKey", started_at AS "startedAt",
                  finished_at AS "finishedAt", jsonb_array_length(moves) AS "movesCount"
             FROM chess_games
            ORDER BY finished_at DESC, id DESC
            LIMIT $1 OFFSET $2`,
          [lim, off]
        );
        if (off > 0) return { games: rows };

        // include games whose insert failed (transient DB error); they are
        // still in memory and there is no reason to hide them
        const seen = new Set(rows.map((g) => `${g.code}:${new Date(g.finishedAt).getTime()}`));
        const extra = memGames
          .filter((g) => !seen.has(`${g.code}:${new Date(g.finishedAt).getTime()}`))
          .map(({ moves, ...meta }) => ({ ...meta, movesCount: moves.length }));
        if (!extra.length) return { games: rows };

        const merged = [...rows, ...extra]
          .sort((a, b) => new Date(b.finishedAt) - new Date(a.finishedAt))
          .slice(0, lim);
        return { games: merged };
      } catch (err) {
        console.error('[store] history query failed, using memory:', err.message);
      }
    }

    const games = memGames.slice(off, off + lim).map(({ moves, ...meta }) => ({
      ...meta,
      movesCount: moves.length,
    }));
    return { games };
  }

  /** @returns {Promise<object|null>} */
  async function getGame(id) {
    const wanted = String(id || '');
    if (ready && pool && /^\d+$/.test(wanted)) {
      try {
        const { rows } = await pool.query(
          `SELECT id::text AS id, code, white, black, result, winner, reason,
                  time_key AS "timeKey", started_at AS "startedAt",
                  finished_at AS "finishedAt", moves
             FROM chess_games WHERE id = $1`,
          [wanted]
        );
        if (rows[0]) return rows[0];
      } catch (err) {
        console.error('[store] game query failed, using memory:', err.message);
      }
    }
    return memGames.find((g) => g.id === wanted) || null;
  }


  async function saveTournament(id, data) {
    if (!ready || !pool) return;
    try {
      await pool.query(`INSERT INTO chess_tournaments (id, data, updated_at) VALUES ($1, $2::jsonb, now()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [id, JSON.stringify(data)]);
    } catch (err) { console.error('[store] tournament save failed:', err.message); }
  }

  async function listTournaments() {
    if (!ready || !pool) return [];
    try {
      const { rows } = await pool.query(`SELECT data FROM chess_tournaments ORDER BY updated_at DESC LIMIT 20`);
      return rows.map(row => row.data).filter(Boolean);
    } catch (err) { console.error('[store] tournament load failed:', err.message); return []; }
  }

  async function removeTournament(id) {
    if (!ready || !pool) return;
    try {
      await pool.query(`DELETE FROM chess_tournaments WHERE id = $1`, [id]);
    } catch (err) { console.error('[store] tournament delete failed:', err.message); }
  }

  /** Flush every pending write (used on shutdown). */
  async function flush() {
    const entries = [...pending.entries()];
    pending.clear();
    await Promise.allSettled(
      entries.map(([code, entry]) => {
        if (entry.timer) clearTimeout(entry.timer);
        return write(code, entry.data);
      })
    );
  }

  async function close() {
    await flush();
    ready = false;
    if (pool) {
      const closing = pool.end().catch(() => {});
      await Promise.race([closing, sleep(3000)]);
    }
  }

  return {
    init,
    save,
    remove,
    prune,
    flush,
    close,
    addGame,
    listGames,
    getGame,
    saveTournament,
    listTournaments,
    removeTournament,
    get ready() {
      return ready;
    },
    get enabled() {
      return enabled;
    },
  };
}

module.exports = { createStore };
