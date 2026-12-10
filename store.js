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
`;

const TTL_SQL = "interval '6 hours'";
const WRITE_DEBOUNCE_MS = 400;
const MAX_ROWS = 5000;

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
    } catch (err) {
      console.error('[store] prune failed:', err.message);
    }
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
    get ready() {
      return ready;
    },
    get enabled() {
      return enabled;
    },
  };
}

module.exports = { createStore };
