'use strict';

const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { Chess } = require('chess.js');
const { createStore } = require('./store');
const { annotateMove } = require('./annotate');

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;
const store = createStore(process.env.DATABASE_URL);

app.disable('x-powered-by');
// The static frontend is hosted on GitHub Pages; allow it to call this API.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && /^https:\/\/behrad1392-1010\.github\.io$/.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});
app.use(express.json({ limit: '16kb' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.get('/healthz', (req, res) =>
  res.json({
    ok: true,
    rooms: rooms.size,
    db: store.ready ? 'up' : store.enabled ? 'down' : 'off',
  })
);
app.get('/r/:code', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

/* ------------------------------------------------------------- public api */
/* ------------------------------------------------------------- tournaments */
function tournamentSnapshot(t) {
  return {
    id: t.id, name: t.name, status: t.status, createdAt: t.createdAt,
    totalPlayers: t.players.length, champion: t.champion || null,
    rounds: t.rounds.map((round, ri) => ({
      title: (t.rounds.length - ri === 1 ? 'فینال' : t.rounds.length - ri === 2 ? 'نیمه‌نهایی' : t.rounds.length - ri === 3 ? 'یک‌چهارم نهایی' : `مرحله ${ri + 1}`),
      matches: round.map(m => ({
        id: m.id, players: m.players, winner: m.winner, status: m.status,
        roomCode: m.roomCode || null, result: m.result || null,
        bye: m.bye || false,
      }))
    }))
  };
}
function propagateTournament(t, roundIndex, matchIndex) {
  const match = t.rounds[roundIndex][matchIndex];
  if (!match || !match.completed) return;
  if (roundIndex === t.rounds.length - 1) {
    t.champion = match.winner;
    t.status = 'finished';
    return;
  }
  const next = t.rounds[roundIndex + 1][Math.floor(matchIndex / 2)];
  const slot = matchIndex % 2;
  next.players[slot] = match.winner;
  next.resolved[slot] = true;
  resolveTournamentMatch(t, roundIndex + 1, Math.floor(matchIndex / 2));
}
function resolveTournamentMatch(t, ri, mi) {
  const m = t.rounds[ri][mi];
  if (!m || m.winner || !m.resolved.every(Boolean)) return;
  const [a, b] = m.players;
  if (!a || !b) {
    m.winner = a || b;
    m.completed = true;
    m.status = 'bye';
    m.bye = true;
    propagateTournament(t, ri, mi);
    return;
  }
  m.status = 'waiting';
  if (m.roomCode) return;
  const p1 = createPlayer(a), p2 = createPlayer(b);
  const room = newRoom(p1, 'w', t.timeKey);
  room.players.b = p2;
  room.tournament = { id: t.id, round: ri, match: mi, allowed: [a, b] };
  room.clock.w = room.timeControl.initial;
  room.clock.b = room.timeControl.initial;
  room.players.w.connected = false;
  rooms.set(room.code, room);
  m.roomCode = room.code;
  store.save(room.code, serializeRoom(room));
}
function createTournament(raw) {
  const name = cleanName(raw.name || 'تورنمنت');
  const players = Array.isArray(raw.players) ? raw.players.map(cleanName) : [];
  if (players.length < 4 || players.length > 10) throw new Error('تعداد بازیکنان باید بین ۴ تا ۱۰ نفر باشد.');
  if (new Set(players.map(x => x.toLocaleLowerCase())).size !== players.length) throw new Error('اسم بازیکنان باید با هم متفاوت باشد.');
  const timeKey = Object.prototype.hasOwnProperty.call(TIME_CONTROLS, raw.timeKey) ? raw.timeKey : '5+0';
  const size = 2 ** Math.ceil(Math.log2(players.length));
  const roundsCount = Math.log2(size);
  const t = { id: crypto.randomBytes(5).toString('hex').toUpperCase(), name, players, timeKey, status: 'playing', createdAt: Date.now(), champion: null,
    rounds: Array.from({length: roundsCount}, (_, ri) => Array.from({length: size / (2 ** (ri + 1))}, (_, mi) => ({ id: `${ri}-${mi}`, players: [null, null], resolved: [false, false], winner: null, completed: false, status: 'pending', roomCode: null, result: null, bye: false }))) };
  const first = t.rounds[0];
  const byeCount = size - players.length;
  let cursor = byeCount;
  for (let i=0;i<first.length;i++) {
    if (i < byeCount) first[i].players = [players[i] || null, null];
    else { first[i].players = [players[cursor++] || null, players[cursor++] || null]; }
    first[i].resolved = [true, true];
  }
  tournaments.set(t.id, t);
  first.forEach((_, i) => resolveTournamentMatch(t, 0, i));
  store.saveTournament(t.id, t);
  return t;
}
/* --- admin auth --- */
const ADMIN_CODE = process.env.ADMIN_CODE || '60059';
const adminTokens = new Set();
function requireAdmin(req, res, next) {
  const token = String(req.headers['x-admin-token'] || '');
  if (!token || !adminTokens.has(token)) return res.status(401).json({ error: 'unauthorized' });
  next();
}
app.post('/api/admin/login', (req, res) => {
  const code = String((req.body && req.body.code) || '');
  if (code !== ADMIN_CODE) return res.status(401).json({ error: 'bad-code' });
  const token = crypto.randomBytes(24).toString('hex');
  adminTokens.add(token);
  res.json({ token });
});
app.post('/api/tournaments', requireAdmin, (req, res) => {
  try { const t = createTournament(req.body || {}); res.status(201).json({ tournament: tournamentSnapshot(t) }); }
  catch (err) { res.status(400).json({ error: err.message || 'bad-tournament' }); }
});
app.delete('/api/tournaments/:id', requireAdmin, (req, res) => {
  const id = String(req.params.id || '').toUpperCase();
  const t = tournaments.get(id);
  if (!t) return res.status(404).json({ error: 'not-found' });
  // close any rooms belonging to this tournament
  for (const [code, room] of rooms) {
    if (room.tournament && room.tournament.id === id) {
      dropRoom(code);
    }
  }
  tournaments.delete(id);
  store.removeTournament(id);
  res.json({ ok: true });
});
app.delete('/api/tournaments', requireAdmin, async (_req, res) => {
  const ids = [...tournaments.keys()];
  for (const id of ids) {
    for (const [code, room] of rooms) {
      if (room.tournament && room.tournament.id === id) dropRoom(code);
    }
    tournaments.delete(id);
    await store.removeTournament(id);
  }
  res.json({ ok: true, removed: ids.length });
});
app.get('/api/tournaments', (_req, res) => {
  const list = [...tournaments.values()].sort((a,b)=>b.createdAt-a.createdAt).slice(0,20).map(tournamentSnapshot);
  res.set('Cache-Control', 'no-store'); res.json({ tournaments: list });
});
app.get('/api/tournaments/:id', (req, res) => {
  const t = tournaments.get(String(req.params.id || '').toUpperCase());
  if (!t) return res.status(404).json({ error: 'not-found' });
  res.set('Cache-Control', 'no-store'); res.json({ tournament: tournamentSnapshot(t) });
});


// rooms that are waiting for a second player right now
app.get('/api/live-games', (req, res) => {
  const list = [];
  for (const room of rooms.values()) {
    if (room.status !== 'playing') continue;
    list.push({
      code: room.code,
      white: room.players.w?.name || 'سفید',
      black: room.players.b?.name || 'سیاه',
      timeKey: room.timeKey,
      clocks: clocksSnapshot(room),
      turn: room.game.turn(),
      moveNumber: room.game.moveNumber(),
      startedAt: room.startedAt,
    });
  }
  list.sort((a, b) => b.startedAt - a.startedAt);
  res.set('Cache-Control', 'no-store');
  res.json({ games: list.slice(0, 30) });
});

app.get('/api/rooms', (req, res) => {
  const now = Date.now();
  const list = [];
  for (const room of rooms.values()) {
    if (room.status !== 'waiting') continue;
    if (now - room.createdAt > WAITING_TTL) continue;
    const hostSide = room.players.w ? 'w' : room.players.b ? 'b' : null;
    if (!hostSide) continue;
    if (room.players[hostSide === 'w' ? 'b' : 'w']) continue;
    const host = room.players[hostSide];
    if (!host || !host.connected) continue;
    list.push({
      code: room.code,
      host: host.name,
      hostSide,
      guestSide: hostSide === 'w' ? 'b' : 'w',
      timeKey: room.timeKey,
      createdAt: room.createdAt,
    });
  }
  list.sort((a, b) => b.createdAt - a.createdAt);
  res.set('Cache-Control', 'no-store');
  res.json({ rooms: list.slice(0, 30) });
});

// finished games, newest first
app.get('/api/games', async (req, res) => {
  const limit = Math.min(30, Math.max(1, parseInt(req.query.limit, 10) || 12));
  const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
  try {
    const data = await store.listGames(limit, offset);
    res.set('Cache-Control', 'no-store');
    res.json(data);
  } catch (err) {
    console.error('[api] games list failed:', err.message);
    res.status(500).json({ error: 'history-unavailable' });
  }
});

app.get('/api/games/:id', async (req, res) => {
  if (!/^(\d+|m\d+)$/.test(req.params.id)) return res.status(400).json({ error: 'bad-id' });
  try {
    const game = await store.getGame(req.params.id);
    if (!game) return res.status(404).json({ error: 'not-found' });
    res.set('Cache-Control', 'no-store');
    res.json({ game });
  } catch (err) {
    console.error('[api] game fetch failed:', err.message);
    res.status(500).json({ error: 'history-unavailable' });
  }
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8 * 1024 });

/* ---------------------------------------------------------------- helpers */

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TIME_CONTROLS = {
  none: { initial: 0, increment: 0 },
  '3+2': { initial: 3 * 60_000, increment: 2_000 },
  '5+0': { initial: 5 * 60_000, increment: 0 },
  '10+0': { initial: 10 * 60_000, increment: 0 },
  '15+10': { initial: 15 * 60_000, increment: 10_000 },
};
const ROOM_TTL = 6 * 60 * 60 * 1000; // hard limit for any room
const WAITING_TTL = 45 * 60 * 1000; // room never started
const IDLE_TTL = 15 * 60 * 1000; // both players gone

// annotation symbols shown next to moves (written by the automatic annotator)
const ANNOTATIONS = new Set(['!!', '!', '?!', '?', '×', '!?', '??', '★']);

const AI_ANNOTATIONS = new Set(['!!', '!', '?', '×', '★']);
const OPENROUTER_URL = process.env.OPENROUTER_URL || 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || 'openrouter/free';

// Non-blocking AI review; the local annotator remains the fallback.
async function annotateMoveWithAI({ fenBefore, fenAfter, move, history }) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) return undefined;
  const prompt = [
    'You are a careful chess move annotator. Judge ONLY the move just played.',
    'Use the supplied FEN positions and game history. Do not invent tactics.',
    'Return exactly one JSON object: {"symbol":"...","reason":"..."}',
    'Allowed symbols: "!!", "!", "?", "×", "★", or null.',
    'Be conservative: if the position does not clearly justify a symbol, return null.',
    'The reason must be a short Persian sentence. Do not use markdown.',
    JSON.stringify({ fenBefore, fenAfter, move, history }),
  ].join('\n');
  try {
    const response = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.APP_PUBLIC_URL || 'https://behrad1392-1010.github.io/chess-atomic/',
        'X-Title': 'Energy Chess',
      },
      body: JSON.stringify({
        model: OPENROUTER_MODEL, temperature: 0.1, max_tokens: 180,
        messages: [
          { role: 'system', content: 'Classify chess moves conservatively and return valid JSON only.' },
          { role: 'user', content: prompt },
        ], response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      console.warn('[ai-annotator] provider response:', response.status, detail.slice(0, 300));
      return undefined;
    }
    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') return undefined;
    const parsed = JSON.parse(content);
    const symbol = parsed.symbol === null ? null : String(parsed.symbol);
    return symbol === null || AI_ANNOTATIONS.has(symbol) ? { symbol } : undefined;
  } catch (err) {
    console.warn('[ai-annotator] unavailable:', err.message);
    return undefined;
  }
}

/** @type {Map<string, Room>} */
const rooms = new Map();
/** @type {Map<WebSocket, Client>} */
const clients = new Map();
const spectators = new Map();
const tournaments = new Map();

function dropRoom(code) {
  if (rooms.delete(code)) store.remove(code);
}

function makeCode() {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
  throw new Error('no code available');
}

function token() {
  return crypto.randomBytes(24).toString('base64url');
}

function cleanName(raw) {
  const name =
    typeof raw === 'string'
      ? raw.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim()
      : '';
  return [...name].slice(0, 24).join('') || 'مهمان';
}

function createPlayer(name) {
  return { name, token: token(), socket: null, connected: false };
}

function newRoom(host, side, timeKey) {
  const room = {
    code: makeCode(),
    game: new Chess(),
    status: 'waiting',
    createdAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    timeKey,
    timeControl: TIME_CONTROLS[timeKey],
    players: { w: null, b: null },
    clock: { w: 0, b: 0, lastTick: 0 },
    pendingDraw: null,
    result: null,
    lastMove: null,
    moves: [],
    idleSince: null,
    historySaved: false,
  };
  room.players[side] = host;
  room.clock.w = room.timeControl.initial;
  room.clock.b = room.timeControl.initial;

  if (room.timeControl.initial === 0) room.clock.lastTick = 0;
  return room;
}

/* ---------------------------------------------------------- persistence */

// Everything needed to rebuild a room after a restart. Socket objects are
// intentionally left out: players simply come back as "disconnected".
function serializeRoom(room) {
  return {
    v: 1,
    code: room.code,
    status: room.status,
    createdAt: room.createdAt,
    startedAt: room.startedAt,
    finishedAt: room.finishedAt,
    timeKey: room.timeKey,
    players: {
      w: room.players.w ? { name: room.players.w.name, token: room.players.w.token } : null,
      b: room.players.b ? { name: room.players.b.name, token: room.players.b.token } : null,
    },
    clock: { w: room.clock.w, b: room.clock.b, lastTick: room.clock.lastTick },
    pendingDraw: room.pendingDraw,
    result: room.result,
    lastMove: room.lastMove,
    moves: room.moves,
    tournament: room.tournament || null,
  };
}

function restorePlayer(raw) {
  if (!raw) return null;
  if (typeof raw !== 'object') return undefined;
  const name = cleanName(raw.name);
  if (typeof raw.token !== 'string' || raw.token.length < 10) return undefined;
  return { name, token: raw.token, socket: null, connected: false };
}

/** @returns {object|null} a live room, or null when the row is unusable/expired */
function hydrateRoom(raw) {
  if (!raw || typeof raw !== 'object' || raw.v !== 1) return null;
  if (typeof raw.code !== 'string' || !/^[A-Z0-9]{6}$/.test(raw.code)) return null;
  if (!Object.prototype.hasOwnProperty.call(TIME_CONTROLS, raw.timeKey)) return null;
  if (!['waiting', 'playing', 'finished'].includes(raw.status)) return null;
  if (!Array.isArray(raw.moves)) return null;

  const game = new Chess();
  try {
    for (const m of raw.moves) {
      if (!m || typeof m.san !== 'string') return null;
      game.move(m.san);
    }
  } catch {
    return null;
  }

  const w = restorePlayer(raw.players && raw.players.w);
  const b = restorePlayer(raw.players && raw.players.b);
  if (w === undefined || b === undefined) return null;
  if (raw.status !== 'waiting' && (!w || !b)) return null;

  const initial = TIME_CONTROLS[raw.timeKey].initial;
  const num = (v, fallback) => (Number.isFinite(v) && v >= 0 ? v : fallback);
  const clock = {
    w: num(raw.clock && raw.clock.w, initial),
    b: num(raw.clock && raw.clock.b, initial),
    lastTick: num(raw.clock && raw.clock.lastTick, 0),
  };

  const room = {
    code: raw.code,
    game,
    status: raw.status,
    createdAt: num(raw.createdAt, Date.now()),
    startedAt: Number.isFinite(raw.startedAt) ? raw.startedAt : null,
    finishedAt: Number.isFinite(raw.finishedAt) ? raw.finishedAt : null,
    timeKey: raw.timeKey,
    timeControl: TIME_CONTROLS[raw.timeKey],
    players: { w, b },
    clock,
    pendingDraw: raw.pendingDraw === 'w' || raw.pendingDraw === 'b' ? raw.pendingDraw : null,
    result: raw.result && typeof raw.result === 'object' ? raw.result : null,
    lastMove: raw.lastMove && typeof raw.lastMove === 'object' ? raw.lastMove : null,
    moves: raw.moves.map((m) => ({
      san: m.san,
      from: m.from,
      to: m.to,
      color: m.color,
      piece: m.piece,
      promotion: m.promotion || null,
      captured: m.captured || null,
      flags: m.flags,
      annotation: ANNOTATIONS.has(m.annotation) ? m.annotation : null,
    })),
    idleSince: null,
    historySaved: false,
    tournament: raw.tournament && typeof raw.tournament.id === 'string' ? raw.tournament : null,
  };

  const now = Date.now();
  if (now - room.createdAt > ROOM_TTL) return null;

  // charge the time that passed while the server was asleep/restarting
  if (room.status === 'playing' && initial && room.clock.lastTick) {
    const turn = game.turn();
    const elapsed = Math.max(0, now - room.clock.lastTick);
    room.clock[turn] = Math.max(0, room.clock[turn] - elapsed);
    room.clock.lastTick = now;
  }
  return room;
}

function seatOf(room, player) {
  if (!player) return null;
  if (room.players.w === player) return 'w';
  if (room.players.b === player) return 'b';
  return null;
}

function remaining(room, side, now = Date.now()) {
  const c = room.clock;
  if (!room.timeControl.initial) return 0;
  let ms = c[side];
  if (room.status === 'playing' && room.game.turn() === side && c.lastTick) {
    ms -= now - c.lastTick;
  }
  return Math.max(0, ms);
}

function clocksSnapshot(room, now = Date.now()) {
  if (!room.timeControl.initial) return null;
  return { w: remaining(room, 'w', now), b: remaining(room, 'b', now), turn: room.game.turn() };
}

function publicState(room, viewer) {
  const now = Date.now();
  const playerInfo = (side) => {
    const p = room.players[side];
    return p
      ? { name: p.name, connected: p.connected, joined: true }
      : { name: null, connected: false, joined: false };
  };
  return {
    code: room.code,
    status: room.status,
    tournament: room.tournament ? { id: room.tournament.id } : null,
    fen: room.game.fen(),
    turn: room.game.turn(),
    inCheck: room.game.isCheck(),
    players: { w: playerInfo('w'), b: playerInfo('b') },
    you: viewer ? seatOf(room, viewer) : null,
    timeKey: room.timeKey,
    timeControl: room.timeControl,
    clocks: clocksSnapshot(room, now),
    pendingDraw: room.pendingDraw,
    result: room.result,
    lastMove: room.lastMove,
    moves: room.moves,
    moveNumber: room.game.moveNumber(),
  };
}

function send(socket, payload) {
  if (socket && socket.readyState === 1) {
    socket.send(JSON.stringify(payload));
  }
}

function broadcast(room) {
  for (const side of ['w', 'b']) {
    const p = room.players[side];
    if (p && p.socket) send(p.socket, { type: 'state', state: publicState(room, p) });
  }
  for (const watcher of spectators.get(room.code) || []) {
    send(watcher, { type: 'state', state: publicState(room, null) });
  }
  store.save(room.code, serializeRoom(room));
}

function broadcastClocks(room) {
  const clocks = clocksSnapshot(room);
  if (!clocks) return;
  for (const side of ['w', 'b']) {
    const p = room.players[side];
    if (p && p.socket) send(p.socket, { type: 'clocks', clocks, status: room.status });
  }
  for (const watcher of spectators.get(room.code) || []) {
    send(watcher, { type: 'clocks', clocks, status: room.status });
  }
}

function fail(code, message) {
  return { type: 'error', code, message };
}

/* ------------------------------------------------------------- game logic */

function finish(room, result) {
  if (room.status === 'finished') return;
  const now = Date.now();
  const frozen = room.timeControl.initial
    ? { w: remaining(room, 'w', now), b: remaining(room, 'b', now) }
    : null;

  room.status = 'finished';
  room.finishedAt = now;
  room.result = {
    result: result.result,
    winner: result.winner || null,
    reason: result.reason,
  };
  room.pendingDraw = null;
  room.clock.lastTick = 0;

  if (frozen) {
    if (result.reason === 'timeout' && result.winner) {
      frozen[result.winner === 'w' ? 'b' : 'w'] = 0;
    }
    room.clock.w = frozen.w;
    room.clock.b = frozen.b;
  }
  broadcast(room);
  store.save(room.code, serializeRoom(room), true);
  saveHistory(room);
  if (room.tournament && result.winner) {
    const t = tournaments.get(room.tournament.id);
    const m = t && t.rounds[room.tournament.round]?.[room.tournament.match];
    if (m && !m.winner) {
      const winnerName = room.players[result.winner]?.name;
      m.winner = winnerName || null; m.completed = true; m.status = 'finished';
      m.result = { winner: winnerName, score: result.result, reason: result.reason };
      propagateTournament(t, room.tournament.round, room.tournament.match);
    } else if (m && !result.winner) {
      // A drawn tournament game does not eliminate either player: open a fresh room for a rematch.
      m.roomCode = null; m.status = 'waiting'; m.result = { score: result.result, reason: result.reason, rematch: true };
      resolveTournamentMatch(t, room.tournament.round, room.tournament.match);
    }
    if (t) store.saveTournament(t.id, t);
  }
}

// the finished game is copied to its own table so it survives room cleanup
function saveHistory(room) {
  if (room.historySaved || !room.result || !room.result.reason) return;
  if (!room.players.w || !room.players.b) return;
  room.historySaved = true;
  void store.addGame({
    code: room.code,
    white: room.players.w.name,
    black: room.players.b.name,
    result: room.result.result,
    winner: room.result.winner || null,
    reason: room.result.reason,
    timeKey: room.timeKey,
    startedAt: room.startedAt,
    finishedAt: room.finishedAt || Date.now(),
    moves: room.moves,
  });
}

function checkGameOver(room) {
  const g = room.game;
  const turn = g.turn();
  const opponent = turn === 'w' ? 'b' : 'w';

  if (g.isCheckmate()) {
    finish(room, { result: turn === 'w' ? '0-1' : '1-0', winner: opponent, reason: 'checkmate' });
    return true;
  }
  if (g.isStalemate()) {
    finish(room, { result: '1/2-1/2', reason: 'stalemate' });
    return true;
  }
  if (g.isInsufficientMaterial()) {
    finish(room, { result: '1/2-1/2', reason: 'insufficient' });
    return true;
  }
  if (g.isThreefoldRepetition()) {
    finish(room, { result: '1/2-1/2', reason: 'repetition' });
    return true;
  }
  if (g.isDraw()) {
    finish(room, { result: '1/2-1/2', reason: 'fifty' });
    return true;
  }
  return false;
}

function applyMove(room, seat, msg) {
  if (room.status !== 'playing') throw new Error('بازی در جریان نیست');
  if (room.game.turn() !== seat) throw new Error('نوبت شما نیست');
  if (room.timeControl.initial) {
    if (remaining(room, seat) <= 0) throw new Error('زمان شما تمام شده است');
  }

  const from = typeof msg.from === 'string' ? msg.from.toLowerCase() : '';
  const to = typeof msg.to === 'string' ? msg.to.toLowerCase() : '';
  const promotion = ['q', 'r', 'b', 'n'].includes(msg.promotion) ? msg.promotion : undefined;
  if (!/^[a-h][1-8]$/.test(from) || !/^[a-h][1-8]$/.test(to)) throw new Error('حرکت نامعتبر');

  const fenBefore = room.game.fen();
  let move;
  try {
    move = room.game.move({ from, to, promotion });
  } catch {
    throw new Error('این حرکت قانونی نیست');
  }
  if (!move) throw new Error('این حرکت قانونی نیست');

  // Let the site judge the move itself: ! and !! for strong moves, ? and ×
  // for mistakes. This runs on a throw-away copy of the position.
  let annotation = null;
  try {
    annotation = annotateMove(new Chess(fenBefore), { from, to, promotion }, move.color);
  } catch {
    annotation = null;
  }

  if (room.timeControl.initial) {
    const now = Date.now();
    room.clock[seat] = Math.max(0, room.clock[seat] - (now - room.clock.lastTick));
    room.clock[seat] += room.timeControl.increment;
    room.clock.lastTick = now;
  }

  room.lastMove = { from: move.from, to: move.to };
  room.pendingDraw = null;
  room.moves.push({
    san: move.san,
    from: move.from,
    to: move.to,
    color: move.color,
    piece: move.piece,
    promotion: move.promotion || null,
    captured: move.captured || null,
    flags: move.flags,
    annotation,
  });

  // Review asynchronously so the AI never delays the accepted chess move.
  const annotatedPly = room.moves.length - 1;
  const fenAfter = room.game.fen();
  const historyForAI = room.game.history();
  void annotateMoveWithAI({
    fenBefore, fenAfter,
    move: { san: move.san, from: move.from, to: move.to, color: move.color, piece: move.piece, captured: move.captured || null, promotion: move.promotion || null },
    history: historyForAI,
  }).then((aiResult) => {
    if (!aiResult || !rooms.has(room.code) || !room.moves[annotatedPly]) return;
    room.moves[annotatedPly].annotation = aiResult.symbol;
    store.save(room.code, serializeRoom(room), true);
    broadcast(room);
  });

  const over = checkGameOver(room);
  if (!over) broadcast(room);
}

/* ------------------------------------------------------------------- ws */

wss.on('connection', (socket, req) => {
  const client = {
    socket,
    room: null,
    player: null,
    seat: null,
    alive: true,
    bucket: 30,
    bucketAt: Date.now(),
  };
  clients.set(socket, client);

  socket.on('pong', () => {
    client.alive = true;
  });

  socket.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    // simple rate limit: 30 messages per 5 seconds
    const now = Date.now();
    if (now - client.bucketAt > 5000) {
      client.bucket = 30;
      client.bucketAt = now;
    }
    client.bucket -= 1;
    if (client.bucket < 0) {
      send(socket, fail('rate', 'کمی آرام‌تر! تعداد درخواست‌ها زیاد است.'));
      return;
    }

    try {
      handleMessage(client, msg);
    } catch (err) {
      send(socket, fail('error', err.message || 'خطای غیرمنتظره'));
    }
  });

  socket.on('close', () => {
    clients.delete(socket);
    const room = client.room;
    const player = client.player;
    if (client.watchRoom) {
      const set = spectators.get(client.watchRoom.code);
      if (set) { set.delete(socket); if (!set.size) spectators.delete(client.watchRoom.code); }
      return;
    }
    if (!room || !player) return;
    // ignore a socket that has already been replaced by a reconnect
    if (player.socket !== socket) return;
    player.socket = null;
    player.connected = false;
    if (room.status !== 'finished') {
      const anyone = ['w', 'b'].some((s) => room.players[s] && room.players[s].connected);
      if (!anyone) room.idleSince = Date.now();
      broadcast(room);
    }
  });

  socket.on('error', () => {});
});

function handleMessage(client, msg) {
  const { socket } = client;

  switch (msg.type) {
    case 'watch': {
      if (client.room || client.watchRoom) throw new Error('ابتدا از بازی فعلی خارج شوید');
      const code = String(msg.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      const room = rooms.get(code);
      if (!room || room.status !== 'playing') throw new Error('این مسابقه دیگر در حال انجام نیست');
      client.room = room;
      client.watchRoom = room;
      if (!spectators.has(code)) spectators.set(code, new Set());
      spectators.get(code).add(socket);
      send(socket, { type: 'watched', code });
      send(socket, { type: 'state', state: publicState(room, null) });
      break;
    }

    case 'create': {
      if (client.room) throw new Error('شما در یک اتاق هستید');
      const timeKey = Object.prototype.hasOwnProperty.call(TIME_CONTROLS, msg.timeKey) ? msg.timeKey : '5+0';
      const side = msg.side === 'w' || msg.side === 'b' ? msg.side : crypto.randomInt(2) ? 'w' : 'b';
      const player = createPlayer(cleanName(msg.name));
      const room = newRoom(player, side, timeKey);
      rooms.set(room.code, room);
      attach(client, room, player, side);
      send(socket, { type: 'created', code: room.code, token: player.token, side });
      broadcast(room);
      break;
    }

    case 'join': {
      if (client.room) throw new Error('شما در یک اتاق هستید');
      const code = String(msg.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      const room = rooms.get(code);
      if (!room) throw new Error('اتاقی با این کد پیدا نشد');
      if (room.status !== 'waiting') throw new Error('این بازی شروع شده است');
      const joiningName = cleanName(msg.name);
      let free;
      let player;
      if (room.tournament) {
        free = ['w', 'b'].find((s) => room.players[s] && !room.players[s].connected && room.players[s].name.toLocaleLowerCase() === joiningName.toLocaleLowerCase());
        if (!free) throw new Error('این اتاق مخصوص بازیکنان همین مسابقه است؛ نام خودت را دقیق وارد کن.');
        if (room.players[free].socket) throw new Error('این بازیکن قبلاً وارد اتاق شده است.');
        player = room.players[free];
        attach(client, room, player, free);
      } else {
        free = ['w', 'b'].find((s) => !room.players[s]);
        if (!free) throw new Error('این اتاق پر است');
        const host = room.players.w || room.players.b;
        if (host && !host.connected) throw new Error('میزبان آنلاین نیست؛ کمی بعد دوباره تلاش کن');
        player = createPlayer(joiningName);
        room.players[free] = player;
        attach(client, room, player, free);
      }
      if (room.players.w?.connected && room.players.b?.connected) startGame(room);
      send(socket, { type: 'joined', code: room.code, token: player.token, side: free });
      broadcast(room);
      break;
    }

    case 'reconnect': {
      const code = String(msg.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      const room = rooms.get(code);
      if (!room) throw new Error('اتاق پیدا نشد یا بسته شده است');
      const found = ['w', 'b'].find((s) => room.players[s] && room.players[s].token === msg.token);
      if (!found) throw new Error('دسترسی به این اتاق ندارید');
      const player = room.players[found];
      if (player.socket && player.socket !== socket) {
        try {
          player.socket.close(4000, 'replaced');
        } catch {}
      }
      attach(client, room, player, found);
      send(socket, { type: 'joined', code: room.code, token: player.token, side: found, reconnected: true });
      broadcast(room);
      break;
    }

    case 'move': {
      const { room, seat } = requireRoom(client);
      applyMove(room, seat, msg);
      break;
    }

    case 'resign': {
      const { room, seat } = requireRoom(client);
      if (room.status !== 'playing') throw new Error('بازی در جریان نیست');
      const winner = seat === 'w' ? 'b' : 'w';
      finish(room, { result: seat === 'w' ? '0-1' : '1-0', winner, reason: 'resign' });
      break;
    }

    case 'draw-offer': {
      const { room, seat } = requireRoom(client);
      if (room.status !== 'playing') throw new Error('بازی در جریان نیست');
      if (room.pendingDraw && room.pendingDraw !== seat) throw new Error('شما یک پیشنهاد باز دارید');
      if (room.pendingDraw === seat) break;
      room.pendingDraw = seat;
      broadcast(room);
      break;
    }

    case 'draw-response': {
      const { room, seat } = requireRoom(client);
      if (room.status !== 'playing' || !room.pendingDraw) throw new Error('پیشنهاد مساوی وجود ندارد');
      if (room.pendingDraw === seat) throw new Error('منتظر پاسخ حریف باشید');
      const accepted = msg.accept === true;
      room.pendingDraw = null;
      if (accepted) finish(room, { result: '1/2-1/2', reason: 'agreement' });
      else broadcast(room);
      break;
    }

    case 'cancel': {
      const { room } = requireRoom(client);
      if (room.status !== 'waiting') throw new Error('بازی شروع شده است');
      dropRoom(room.code);
      client.room = null;
      send(socket, { type: 'cancelled' });
      break;
    }

    case 'leave': {
      if (client.watchRoom) {
        const set = spectators.get(client.watchRoom.code);
        if (set) { set.delete(socket); if (!set.size) spectators.delete(client.watchRoom.code); }
        client.watchRoom = null;
        client.room = null;
        break;
      }
      const room = client.room;
      if (!room) break;
      const player = client.player;
      if (room.status === 'waiting') {
        dropRoom(room.code);
      } else if (room.status === 'playing' && player) {
        // walking out mid-game counts as a resignation
        const winner = client.seat === 'w' ? 'b' : 'w';
        finish(room, { result: client.seat === 'w' ? '0-1' : '1-0', winner, reason: 'resign' });
      } else if (player) {
        if (player.socket === socket) {
          player.socket = null;
          player.connected = false;
        }
        broadcast(room);
      }
      client.room = null;
      client.player = null;
      client.seat = null;
      break;
    }

    case 'ping':
      send(socket, { type: 'pong', at: Date.now() });
      break;

    default:
      break;
  }
}

function attach(client, room, player, seat) {
  client.room = room;
  client.player = player;
  client.seat = seat;
  player.socket = client.socket;
  player.connected = true;
  room.idleSince = null;
}

function startGame(room) {
  room.status = 'playing';
  room.startedAt = Date.now();
  room.clock.lastTick = room.timeControl.initial ? Date.now() : 0;
  room.moves = [];
  room.lastMove = null;
  room.result = null;
  room.pendingDraw = null;
}

function requireRoom(client) {
  if (!client.room || !client.player || !client.seat) throw new Error('ابتدا وارد یک اتاق شوید');
  return { room: client.room, seat: client.seat };
}

/* --------------------------------------------------------------- timers */

// clock ticks
setInterval(() => {
  for (const room of rooms.values()) {
    if (room.status !== 'playing' || !room.timeControl.initial || !room.clock.lastTick) continue;
    const turn = room.game.turn();
    if (remaining(room, turn) <= 0) {
      room.clock[turn] = 0;
      const opponent = turn === 'w' ? 'b' : 'w';
      if (room.game.isInsufficientMaterial()) {
        finish(room, { result: '1/2-1/2', reason: 'timeout-insufficient' });
      } else {
        finish(room, { result: opponent === 'w' ? '1-0' : '0-1', winner: opponent, reason: 'timeout' });
      }
    } else {
      broadcastClocks(room);
    }
  }
}, 1000);

// heartbeat
setInterval(() => {
  for (const [socket, client] of clients) {
    if (!client.alive) {
      try {
        socket.terminate();
      } catch {}
      continue;
    }
    client.alive = false;
    try {
      socket.ping();
    } catch {}
  }
}, 30_000);

// room cleanup
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const anyoneConnected = ['w', 'b'].some((s) => room.players[s] && room.players[s].connected);
    if (anyoneConnected) {
      room.idleSince = null;
      continue;
    }
    if (room.status === 'waiting' && now - room.createdAt > WAITING_TTL) {
      dropRoom(code);
      continue;
    }
    if (room.status === 'playing' && !room.idleSince) {
      room.idleSince = now;
    }
    if (room.status === 'finished' && !room.idleSince) room.idleSince = now;
    if (room.idleSince && now - room.idleSince > IDLE_TTL) {
      dropRoom(code);
      continue;
    }
    if (now - room.createdAt > ROOM_TTL) dropRoom(code);
  }
}, 60_000);

// keep the database tidy even when the process was down for a while
setInterval(() => void store.prune(), 10 * 60_000);

async function boot() {
  let restored = 0;
  try {
    const rows = await store.init();
    const savedTournaments = await store.listTournaments();
    for (const item of savedTournaments) {
      if (item && item.id && Array.isArray(item.rounds)) tournaments.set(item.id, item);
    }
    for (const row of rows) {
      const room = hydrateRoom(row.data);
      if (!room) {
        store.remove(row.code);
        continue;
      }
      if (!rooms.has(room.code)) {
        rooms.set(room.code, room);
        restored++;
        // a game may have ended right before the process died; the unique
        // (code, finished_at) index makes this insert idempotent
        if (room.status === 'finished' && room.result) saveHistory(room);
      }
    }
  } catch (err) {
    console.error('[server] startup restore failed:', err.message);
  }
  if (restored) console.log(`[server] restored ${restored} room(s) from the database`);

  server.listen(PORT, () => {
    console.log(`Energy Chess listening on http://localhost:${PORT}`);
  });
}

boot();

// Render sends SIGTERM before restarting/redeploying the container.
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] ${signal}: saving rooms before exit…`);
  const force = setTimeout(() => process.exit(0), 8000);
  force.unref();
  await store.close();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
