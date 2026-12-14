import { Chess } from './vendor/chess.js';

/* ------------------------------------------------------------ constants */

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const SESSION_KEY = 'ec.session';
const NAME_KEY = 'ec.name';
const SOUND_KEY = 'ec.sound';
const API_BASE = (window.ENERGY_CHESS_API || 'https://energy-chess.onrender.com').replace(/\/$/, '');
const apiUrl = (path) => `${API_BASE}${path}`;

const TC_LABEL = {
  '3+2': '۳ دقیقه + ۲ ثانیه',
  '5+0': '۵ دقیقه',
  '10+0': '۱۰ دقیقه',
  '15+10': '۱۵ دقیقه + ۱۰ ثانیه',
  none: 'بدون ساعت',
};

const REASON_LABEL = {
  checkmate: 'کیش و مات',
  resign: 'تسلیم',
  timeout: 'اتمام زمان',
  'timeout-insufficient': 'اتمام زمان — مهره کافی برای مات نبود',
  stalemate: 'پات (استالمیت)',
  insufficient: 'مهره کافی برای مات وجود ندارد',
  repetition: 'تکرار سه‌بارهٔ وضعیت',
  fifty: 'قانون پنجاه حرکت',
  agreement: 'توافق دو طرف',
};

const GLYPH = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' };

/* ------------------------------------------------------------------ dom */

const $ = (sel) => document.querySelector(sel);

const ui = {
  home: $('#screen-home'),
  game: $('#screen-game'),
  replay: $('#screen-replay'),
  createForm: $('#createForm'),
  joinForm: $('#joinForm'),
  createName: $('#createName'),
  joinName: $('#joinName'),
  joinCode: $('#joinCode'),
  createBtn: $('#createBtn'),
  joinBtn: $('#joinBtn'),
  brandLink: $('#brandLink'),
  soundBtn: $('#soundBtn'),
  soundBtn2: $('#soundBtn2'),
  liveDot: $('#liveDot'),
  netBanner: $('#netBanner'),
  toast: $('#toast'),

  board: $('#board'),
  boardWrap: $('#boardWrap'),
  squares: $('#squares'),
  pieces: $('#pieces'),
  boardBadge: $('#boardBadge'),

  topStrip: $('#stripTop'),
  bottomStrip: $('#stripBottom'),
  topAvatar: $('#topAvatar'),
  bottomAvatar: $('#bottomAvatar'),
  topName: $('#topName'),
  bottomName: $('#bottomName'),
  topSub: $('#topSub'),
  bottomSub: $('#bottomSub'),
  topCaptured: $('#topCaptured'),
  bottomCaptured: $('#bottomCaptured'),
  topClock: $('#topClock'),
  bottomClock: $('#bottomClock'),

  roomCode: $('#roomCode'),
  roomStateTag: $('#roomStateTag'),
  tcLabel: $('#tcLabel'),
  sideLabel: $('#sideLabel'),
  copyCodeBtn: $('#copyCodeBtn'),
  shareBtn: $('#shareBtn'),
  moveList: $('#moveList'),
  moveCount: $('#moveCount'),

  drawBtn: $('#drawBtn'),
  resignBtn: $('#resignBtn'),
  leaveBtn: $('#leaveBtn'),
  flipBtn: $('#flipBtn'),
  pgnBtn: $('#pgnBtn'),

  activeRooms: $('#activeRooms'),
  liveGames: $('#liveGames'),
  refreshLiveBtn: $('#refreshLiveBtn'),
  recentGames: $('#recentGames'),
  tournamentForm: $('#tournamentForm'),
  tournamentName: $('#tournamentName'),
  tournamentCount: $('#tournamentCount'),
  tournamentPlayers: $('#tournamentPlayers'),
  tournamentTime: $('#tournamentTime'),
  createTournamentBtn: $('#createTournamentBtn'),
  tournamentsList: $('#tournamentsList'),
  refreshTournamentsBtn: $('#refreshTournamentsBtn'),
  adminLoginBox: $('#adminLoginBox'),
  adminCode: $('#adminCode'),
  adminLoginBtn: $('#adminLoginBtn'),
  adminActions: $('#adminActions'),
  clearAllTournamentsBtn: $('#clearAllTournamentsBtn'),
  refreshRoomsBtn: $('#refreshRoomsBtn'),
  refreshGamesBtn: $('#refreshGamesBtn'),

  histSquares: $('#histSquares'),
  histPieces: $('#histPieces'),
  histWhiteName: $('#histWhiteName'),
  histWhiteSub: $('#histWhiteSub'),
  histWhiteAvatar: $('#histWhiteAvatar'),
  histBlackName: $('#histBlackName'),
  histBlackSub: $('#histBlackSub'),
  histBlackAvatar: $('#histBlackAvatar'),
  histResultTag: $('#histResultTag'),
  histScore: $('#histScore'),
  histMeta: $('#histMeta'),
  histTc: $('#histTc'),
  histDate: $('#histDate'),
  histPly: $('#histPly'),
  histMoves: $('#histMoves'),
  histStart: $('#histStart'),
  histPrev: $('#histPrev'),
  histNext: $('#histNext'),
  histEnd: $('#histEnd'),
  histFlip: $('#histFlip'),
  histCopyPgn: $('#histCopyPgn'),
  histBack: $('#histBack'),

  waitOverlay: $('#waitOverlay'),
  waitCode: $('#waitCode'),
  waitCopy: $('#waitCopy'),
  waitCancel: $('#waitCancel'),

  resultOverlay: $('#resultOverlay'),
  resultEmoji: $('#resultEmoji'),
  resultTitle: $('#resultTitle'),
  resultReason: $('#resultReason'),
  resultScore: $('#resultScore'),
  newGameBtn: $('#newGameBtn'),
  copyPgnResult: $('#copyPgnResult'),

  promoOverlay: $('#promoOverlay'),
  promoPieces: $('#promoPieces'),
  promoCancel: $('#promoCancel'),

  drawModal: $('#drawModal'),
  drawModalText: $('#drawModalText'),
  drawAccept: $('#drawAccept'),
  drawDecline: $('#drawDecline'),
};

/* ---------------------------------------------------------------- state */

const S = {
  socket: null,
  connected: false,
  session: loadSession(),
  resume: false,
  inRoom: false,
  watchOnly: false,
  watchCode: null,
  awaitingReconnect: false,
  pendingActions: [],
  retry: 0,
  retryTimer: null,
  adminToken: null,

  room: null,
  side: null,
  flipped: false,
  initFlip: false,
  game: new Chess(),
  renderedFen: '',
  selected: null,
  targets: new Map(),
  optimisticLast: null,

  clock: { base: null, at: 0 },
  sound: localStorage.getItem(SOUND_KEY) !== 'off',
  soundMarker: 0,
  firstState: true,

  promo: null,
  suppressClick: false,
  drag: null,
  spriteReady: false,
  toastTimer: null,
  lastPendingDraw: null,
};

/** @type {Map<string, HTMLElement>} */
let squareEls = new Map();

// history / replay viewer (independent from the live game state)
const H = {
  data: null,
  ply: 0,
  flipped: false,
  squareEls: new Map(),
  renderedFen: '',
  built: false,
  builtFlipped: null,
};

/* -------------------------------------------------------------- storage */

function loadSession() {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    if (s && typeof s.code === 'string' && typeof s.token === 'string') return s;
  } catch {}
  return null;
}

function saveSession(session) {
  try {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify({ ...session, savedAt: Date.now() }));
    else localStorage.removeItem(SESSION_KEY);
  } catch {}
}

/* --------------------------------------------------------------- helpers */

const other = (s) => (s === 'w' ? 'b' : 'w');
const sideFa = (s) => (s === 'w' ? 'سفید' : 'سیاه');

function toFa(n) {
  return String(n).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]);
}

function fmtClock(ms) {
  if (ms == null) return '∞';
  ms = Math.max(0, ms);
  const m = Math.floor(ms / 60000);
  const sec = Math.floor((ms % 60000) / 1000);
  if (ms < 10000) {
    const tenth = Math.floor((ms % 1000) / 100);
    return `${m}:${String(sec).padStart(2, '0')}.${tenth}`;
  }
  return `${m}:${String(sec).padStart(2, '0')}`;
}

function toast(text, isError = false) {
  clearTimeout(S.toastTimer);
  ui.toast.textContent = text;
  ui.toast.classList.toggle('err', isError);
  ui.toast.classList.add('show');
  S.toastTimer = setTimeout(() => ui.toast.classList.remove('show'), 3200);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    return true;
  } catch {
    return false;
  }
}

function shareLink(code) {
  return `${location.origin}${location.pathname}?room=${encodeURIComponent(code)}`;
}

/* ----------------------------------------------------------------- sound */

let audioCtx = null;

function audio() {
  if (!S.sound) return null;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  } catch {
    return null;
  }
}

function tone(freq, dur = 0.08, type = 'sine', gain = 0.05, delay = 0) {
  const ctx = audio();
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g);
  g.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

const playSound = {
  move: () => tone(360, 0.07, 'triangle', 0.07),
  capture: () => {
    tone(190, 0.1, 'square', 0.045);
    tone(120, 0.14, 'triangle', 0.05, 0.02);
  },
  check: () => {
    tone(680, 0.08, 'sine', 0.06);
    tone(920, 0.12, 'sine', 0.05, 0.07);
  },
  start: () => {
    tone(440, 0.12, 'sine', 0.05);
    tone(660, 0.16, 'sine', 0.05, 0.1);
  },
  end: () => {
    tone(520, 0.16, 'sine', 0.06);
    tone(390, 0.18, 'sine', 0.06, 0.13);
    tone(260, 0.3, 'sine', 0.05, 0.27);
  },
};

/* -------------------------------------------------------------- sprite */

async function loadSprite() {
  try {
    const res = await fetch('./pieces.svg');
    if (!res.ok) throw new Error('sprite');
    const text = await res.text();
    const holder = document.createElement('div');
    holder.setAttribute('aria-hidden', 'true');
    holder.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
    holder.innerHTML = text.replace(/<\?xml[^>]*\?>/, '');
    document.body.appendChild(holder);
    S.spriteReady = true;
  } catch {
    S.spriteReady = false;
  }
}

/* --------------------------------------------------------- board drawing */

function displayCoords(square, flipped = S.flipped) {
  const f = FILES.indexOf(square[0]);
  const r = Number(square[1]) - 1;
  const col = flipped ? 7 - f : f;
  const row = flipped ? r : 7 - r;
  return { col, row };
}

function buildSquares(container, flipped = S.flipped) {
  const frag = document.createDocumentFragment();
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const f = flipped ? 7 - col : col;
      const r = flipped ? row : 7 - row;
      const square = FILES[f] + (r + 1);
      const light = (f + r) % 2 === 1;
      const div = document.createElement('div');
      div.className = 'sq ' + (light ? 'light' : 'dark');
      div.dataset.square = square;
      if (row === 7) {
        const c = document.createElement('span');
        c.className = 'coord file';
        c.textContent = FILES[f];
        div.appendChild(c);
      }
      if (col === 0) {
        const c = document.createElement('span');
        c.className = 'coord rank';
        c.textContent = String(r + 1);
        div.appendChild(c);
      }
      frag.appendChild(div);
    }
  }
  container.replaceChildren(frag);
  return new Map([...container.children].map((el) => [el.dataset.square, el]));
}

function renderSquares() {
  squareEls = buildSquares(ui.squares, S.flipped);
}

function createPiece(code) {
  const color = code[0];
  const type = code[1].toLowerCase();
  const el = document.createElement('div');
  el.className = 'piece';
  el.dataset.piece = code;
  if (S.spriteReady) {
    el.innerHTML = `<svg viewBox="0 0 40 40" aria-hidden="true"><use href="#${color}${type}"></use></svg>`;
  } else {
    const span = document.createElement('span');
    span.className = 'glyph ' + (color === 'w' ? 'white' : 'black');
    span.textContent = GLYPH[code[1]];
    el.appendChild(span);
  }
  return el;
}

function placePiece(el, square, flipped = S.flipped) {
  const { col, row } = displayCoords(square, flipped);
  el.style.setProperty('--x', col);
  el.style.setProperty('--y', row);
}

function boardFromFen(fen) {
  const map = new Map();
  const rows = fen.split(' ')[0].split('/');
  for (let i = 0; i < 8; i++) {
    let file = 0;
    for (const ch of rows[i]) {
      if (/\d/.test(ch)) {
        file += Number(ch);
      } else {
        const square = FILES[file] + (8 - i);
        const color = ch === ch.toUpperCase() ? 'w' : 'b';
        map.set(square, color + ch.toUpperCase());
        file += 1;
      }
    }
  }
  return map;
}

// Show only the annotation for the latest move. A new move replaces the
// previous badge instead of leaving marks scattered across the board.
// The move list still keeps every annotation for the move history/replay.
function pieceAnnotations(moves = []) {
  const result = new Map();
  const lastMove = moves[moves.length - 1];
  if (lastMove && lastMove.to && lastMove.annotation) {
    result.set(lastMove.to, lastMove.annotation);
  }
  return result;
}

function syncPieceAnnotations(container, annotations) {
  for (const el of container.children) {
    const mark = annotations && annotations.get(el.dataset.square);
    let badge = el.querySelector('.piece-annotation');
    if (!mark) {
      badge?.remove();
      continue;
    }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'piece-annotation';
      el.appendChild(badge);
    }
    const badgeStyle = {
      '!!': ['brilliant', '!!'],
      '!': ['great', '!'],
      '📖': ['book', '▤'],
      '★': ['best', '★'],
      '👍': ['excellent', '👍'],
      '✓': ['good', '✓'],
      '?!': ['inaccuracy', '?!'],
      '?': ['mistake', '?'],
      '×': ['miss', '×'],
      '??': ['blunder', '??']
    };
    const [kind, icon] = badgeStyle[mark] || ['inaccuracy', mark];
    badge.className = 'piece-annotation ' + kind;
    badge.textContent = icon;
    badge.setAttribute('aria-label', 'ارزیابی حرکت ' + mark);
  }
}

function updatePiecesInto(container, fen, interactive, flipped = S.flipped) {
  const target = boardFromFen(fen);
  const keep = new Map();
  const spare = new Map();

  for (const el of [...container.children]) {
    const code = el.dataset.piece;
    const sq = el.dataset.square;
    if (target.get(sq) === code && !keep.has(sq)) {
      keep.set(sq, el);
    } else {
      if (!spare.has(code)) spare.set(code, []);
      spare.get(code).push(el);
    }
  }

  const used = new Set();
  for (const [sq, code] of target) {
    let el = keep.get(sq);
    let fresh = false;
    if (!el) {
      const pool = spare.get(code);
      if (pool && pool.length) {
        el = pool.shift();
      } else {
        el = createPiece(code);
        fresh = true;
      }
    }
    el.dataset.square = sq;
    el.dataset.piece = code;
    const mine =
      interactive && code[0] === S.side && !!S.room && S.room.status === 'playing' && S.game.turn() === S.side;
    el.classList.toggle('mine', mine);
    if (fresh) {
      placePiece(el, sq, flipped);
      el.style.transition = 'none';
      container.appendChild(el);
      requestAnimationFrame(() => {
        el.style.transition = '';
      });
    } else {
      placePiece(el, sq, flipped);
    }
    used.add(el);
  }

  for (const el of [...container.children]) {
    if (!used.has(el)) el.remove();
  }
}

function updatePieces(fen, interactive) {
  updatePiecesInto(ui.pieces, fen, interactive, S.flipped);
}

function findKingIn(game, color) {
  for (const row of game.board()) {
    for (const p of row) {
      if (p && p.type === 'k' && p.color === color) return p.square;
    }
  }
  return null;
}

function findKing(color) {
  return findKingIn(S.game, color);
}

function paintSquares() {
  for (const el of squareEls.values()) {
    el.classList.remove('last', 'selected', 'hint', 'capture', 'check');
  }

  const last = S.optimisticLast || (S.room && S.room.lastMove);
  if (last) {
    squareEls.get(last.from)?.classList.add('last');
    squareEls.get(last.to)?.classList.add('last');
  }

  if (S.selected) {
    squareEls.get(S.selected)?.classList.add('selected');
    for (const [to, move] of S.targets) {
      const el = squareEls.get(to);
      if (!el) continue;
      el.classList.add('hint');
      if (move.captured || move.flags.includes('e')) el.classList.add('capture');
    }
  }

  if (S.game.isCheck()) {
    const k = findKing(S.game.turn());
    if (k) squareEls.get(k)?.classList.add('check');
  }
}

/* ------------------------------------------------------------- interaction */

function squareFromPoint(clientX, clientY) {
  const rect = ui.board.getBoundingClientRect();
  if (!rect.width) return null;
  const size = rect.width / 8;
  const col = Math.floor((clientX - rect.left) / size);
  const row = Math.floor((clientY - rect.top) / size);
  if (col < 0 || col > 7 || row < 0 || row > 7) return null;
  const f = S.flipped ? 7 - col : col;
  const r = S.flipped ? row : 7 - row;
  return FILES[f] + (r + 1);
}

function canPlay() {
  return !!(S.room && S.room.status === 'playing' && S.side && S.game.turn() === S.side && !S.promo);
}

function selectSquare(square) {
  S.selected = square;
  S.targets.clear();
  for (const move of S.game.moves({ square, verbose: true })) {
    S.targets.set(move.to, move);
  }
  paintSquares();
}

function clearSelection() {
  S.selected = null;
  S.targets.clear();
  paintSquares();
}

function onSquareClick(square) {
  if (!canPlay()) {
    if (S.room && S.room.status === 'playing' && S.game.turn() !== S.side) {
      // not your turn: ignore silently
    }
    return;
  }

  if (S.selected && S.selected !== square && S.targets.has(square)) {
    attemptMove(S.selected, square);
    return;
  }

  const piece = S.game.get(square);
  if (piece && piece.color === S.side) {
    if (S.selected === square) clearSelection();
    else selectSquare(square);
    return;
  }

  clearSelection();
}

function attemptMove(from, to) {
  if (!canPlay()) return;
  const options = S.game.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (!options.length) {
    clearSelection();
    return;
  }
  if (options.some((m) => m.promotion)) {
    openPromotion(from, to);
    return;
  }
  sendMove(from, to);
}

function sendMove(from, to, promotion) {
  if (!S.socket || S.socket.readyState !== 1) {
    toast('اتصال برقرار نیست؛ چند لحظه دیگر تلاش کن.', true);
    return;
  }

  S.optimisticLast = { from, to };
  let move = null;
  try {
    move = S.game.move({ from, to, promotion });
  } catch {
    S.optimisticLast = null;
    return;
  }

  S.selected = null;
  S.targets.clear();
  S.renderedFen = S.game.fen();
  updatePieces(S.renderedFen, false);
  paintSquares();

  const before = S.room ? S.room.moves.length : 0;
  S.soundMarker = before + 1;
  soundForMove(move, S.game.isCheck());

  wsSend({ type: 'move', from, to, promotion });
}

function soundForMove(move, givesCheck) {
  if (move.captured || (move.flags && move.flags.includes('e'))) playSound.capture();
  else if (givesCheck) playSound.check();
  else playSound.move();
}

function openPromotion(from, to) {
  S.promo = { from, to };
  ui.promoPieces.replaceChildren();
  for (const type of ['q', 'r', 'n', 'b']) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.title = { q: 'وزیر', r: 'رخ', n: 'اسب', b: 'فیل' }[type];
    btn.dataset.promotion = type;
    if (S.spriteReady) {
      btn.innerHTML = `<svg viewBox="0 0 40 40" aria-hidden="true"><use href="#${S.side}${type}"></use></svg>`;
    } else {
      btn.textContent = GLYPH[type.toUpperCase()];
    }
    ui.promoPieces.appendChild(btn);
  }
  ui.promoOverlay.hidden = false;
}

function closePromotion() {
  S.promo = null;
  ui.promoOverlay.hidden = true;
}

function pointerDown(e) {
  if (e.button != null && e.button !== 0) return;
  const pieceEl = e.target.closest('.piece');
  if (!pieceEl) return;
  if (!canPlay()) return;
  const square = pieceEl.dataset.square;
  const piece = S.game.get(square);
  if (!piece || piece.color !== S.side) return;

  const rect = ui.board.getBoundingClientRect();
  const size = rect.width / 8;
  const { col, row } = displayCoords(square);
  S.drag = {
    el: pieceEl,
    square,
    startX: e.clientX,
    startY: e.clientY,
    baseX: col * size,
    baseY: row * size,
    size,
    moved: false,
    pointerId: e.pointerId,
  };

  window.addEventListener('pointermove', pointerMove);
  window.addEventListener('pointerup', pointerUp);
  window.addEventListener('pointercancel', pointerUp);
}

function pointerMove(e) {
  const d = S.drag;
  if (!d) return;
  const dx = e.clientX - d.startX;
  const dy = e.clientY - d.startY;
  if (!d.moved && Math.hypot(dx, dy) > 5) {
    d.moved = true;
    d.el.classList.add('dragging');
    selectSquare(d.square);
  }
  if (d.moved) {
    d.el.style.transform = `translate(${d.baseX + dx}px, ${d.baseY + dy}px)`;
  }
}

function pointerUp(e) {
  const d = S.drag;
  S.drag = null;
  window.removeEventListener('pointermove', pointerMove);
  window.removeEventListener('pointerup', pointerUp);
  window.removeEventListener('pointercancel', pointerUp);
  if (!d) return;

  if (d.moved) {
    S.suppressClick = true;
    setTimeout(() => {
      S.suppressClick = false;
    }, 400);
    d.el.classList.remove('dragging');
    d.el.style.transform = '';
    const target = squareFromPoint(e.clientX, e.clientY);
    if (target && target !== d.square) attemptMove(d.square, target);
  }
}

/* --------------------------------------------------------------- rendering */

function applyState(state) {
  if (!S.inRoom) return;

  const prev = S.room;
  S.room = state;
  if (state.you) S.side = state.you;

  if (!S.initFlip && S.side) {
    S.flipped = S.side === 'b';
    S.initFlip = true;
    renderSquares();
  }

  S.game = new Chess(state.fen);
  S.renderedFen = '';
  S.optimisticLast = null;
  S.selected = null;
  S.targets.clear();
  S.awaitingReconnect = false;
  S.clock.base = state.clocks;
  S.clock.at = performance.now();

  renderAll(state, prev);
  syncSound(state, prev);
  S.firstState = false;
}

function renderAll(state, prev) {
  renderBoard(state);
  renderStrips(state);
  renderRoomCard(state);
  renderMoves(state);
  renderControls(state);
  renderOverlays(state, prev);
  renderClocks();
}

function renderBoard(state) {
  const fen = S.game.fen();
  if (fen !== S.renderedFen) {
    S.renderedFen = fen;
    updatePieces(fen, true);
  }
  syncPieceAnnotations(ui.pieces, pieceAnnotations(state.moves || []));
  paintSquares();

  const showCheck = state.status === 'playing' && S.game.isCheck();
  ui.boardBadge.hidden = !showCheck;
  if (showCheck) ui.boardBadge.textContent = 'کیش!';
}

function playerSub(side, state, isMe) {
  const p = state.players[side];
  if (!p || !p.joined) return 'در انتظار حریف…';
  if (state.status === 'finished') return 'پایان بازی';
  if (!p.connected) return 'قطع شد — منتظر بازگشت…';
  if (state.status === 'waiting') return 'در انتظار ورود حریف…';
  if (state.turn === side) return 'در حال فکر کردن…';
  return isMe ? 'نوبت حریف است' : 'منتظر حرکت شما';
}

function renderStrip(prefix, side, state, isMe) {
  const p = state.players[side];
  const avatar = ui[prefix + 'Avatar'];
  const name = ui[prefix + 'Name'];
  const sub = ui[prefix + 'Sub'];
  const cap = ui[prefix + 'Captured'];
  const strip = ui[prefix === 'top' ? 'topStrip' : 'bottomStrip'];

  const joined = !!(p && p.joined);
  avatar.classList.toggle('empty', !joined);
  avatar.classList.toggle('alt', joined && side === 'w');
  avatar.classList.toggle('offline', joined && !p.connected);
  avatar.replaceChildren();

  if (joined) {
    avatar.textContent = (p.name || '?').trim().charAt(0) || '?';
    const dot = document.createElement('span');
    dot.className = 'status-dot' + (p.connected ? '' : ' off');
    avatar.appendChild(dot);
    name.textContent = (p.name || 'مهمان') + (isMe ? ' (شما)' : '');
  } else {
    avatar.textContent = '؟';
    name.textContent = 'در انتظار حریف…';
  }

  sub.textContent = playerSub(side, state, isMe);

  // captured pieces made by this side
  cap.replaceChildren();
  if (state.moves && state.moves.length) {
    const captured = state.moves.filter((m) => m.color === side && m.captured);
    for (const m of captured) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 40 40');
      svg.setAttribute('aria-hidden', 'true');
      svg.innerHTML = `<use href="#${other(side)}${m.captured}"></use>`;
      cap.appendChild(svg);
    }
  }

  const myTurn = state.status === 'playing' && state.turn === side;
  strip.classList.toggle('active', myTurn);
}

function renderStrips(state) {
  const me = S.side || 'w';
  const opp = other(me);
  renderStrip('top', opp, state, false);
  renderStrip('bottom', me, state, true);
}

function renderClocks() {
  const state = S.room;
  if (!state) return;
  const hasClock = !!state.timeControl.initial;
  const playing = state.status === 'playing';
  const base = S.clock.base || state.clocks;
  const elapsed = performance.now() - S.clock.at;

  let w = null;
  let b = null;
  if (hasClock && base) {
    w = base.w - (playing && state.turn === 'w' ? elapsed : 0);
    b = base.b - (playing && state.turn === 'b' ? elapsed : 0);
    w = Math.max(0, w);
    b = Math.max(0, b);
  }

  const me = S.side || 'w';
  const opp = other(me);

  const fill = (prefix, side) => {
    const clock = ui[prefix + 'Clock'];
    const strip = ui[prefix === 'top' ? 'topStrip' : 'bottomStrip'];
    const joined = state.players[side] && state.players[side].joined;
    if (!joined) {
      clock.textContent = '--:--';
      clock.classList.remove('active', 'low');
      strip.classList.remove('active');
      return;
    }
    const value = hasClock ? (side === 'w' ? w : b) : null;
    clock.textContent = hasClock ? fmtClock(value) : '∞';
    const active = playing && state.turn === side;
    clock.classList.toggle('active', active);
    strip.classList.toggle('active', active);
    clock.classList.toggle('low', hasClock && value != null && value < 10000);
  };

  fill('top', opp);
  fill('bottom', me);
}

function renderRoomCard(state) {
  ui.roomCode.textContent = state.code;
  ui.waitCode.textContent = state.code;
  ui.tcLabel.textContent = TC_LABEL[state.timeKey] || TC_LABEL['5+0'];
  ui.sideLabel.textContent = S.side ? `شما ${sideFa(S.side)} هستید` : '—';

  const tag = ui.roomStateTag;
  tag.classList.remove('live', 'done');
  if (state.status === 'waiting') {
    tag.textContent = 'در انتظار حریف';
  } else if (state.status === 'playing') {
    tag.textContent = 'در حال بازی';
    tag.classList.add('live');
  } else {
    tag.textContent = 'پایان';
    tag.classList.add('done');
  }
}

function annClass(ann) {
  if (ann === '!' || ann === '!!' || ann === '★') return 'good';
  if (ann === '?' || ann === '??' || ann === '×') return 'bad';
  return 'mixed';
}

function sanNode(move) {
  const el = document.createElement('span');
  el.className = 'san';
  el.textContent = move ? move.san : '';
  if (move && move.annotation) {
    const ann = document.createElement('span');
    ann.className = 'ann ' + annClass(move.annotation);
    ann.textContent = move.annotation;
    el.appendChild(ann);
  }
  return el;
}

function renderMoves(state) {
  const moves = state.moves || [];
  ui.moveCount.textContent = `${toFa(moves.length)} حرکت`;

  if (!moves.length) {
    ui.moveList.innerHTML = '<div class="moves-empty">هنوز حرکتی انجام نشده</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  for (let i = 0; i < moves.length; i += 2) {
    const row = document.createElement('div');
    row.className = 'move-row';

    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = `${i / 2 + 1}.`;

    const w = sanNode(moves[i]);
    const b = sanNode(moves[i + 1]);

    if (i === moves.length - 1) w.classList.add('latest');
    if (i + 1 === moves.length - 1) b.classList.add('latest');

    row.append(num, w, b);
    frag.appendChild(row);
  }
  ui.moveList.replaceChildren(frag);
  ui.moveList.scrollTop = ui.moveList.scrollHeight;
}

function renderControls(state) {
  const playing = state.status === 'playing';
  const iOffered = state.pendingDraw === S.side;
  const opponentOffered = state.pendingDraw && state.pendingDraw !== S.side;

  ui.drawBtn.disabled = !playing || !S.side || iOffered || opponentOffered;
  ui.drawBtn.textContent = iOffered
    ? 'در انتظار پاسخ…'
    : opponentOffered
      ? 'پیشنهاد مساوی حریف'
      : 'پیشنهاد مساوی';
  ui.resignBtn.disabled = !playing || !S.side;
  ui.pgnBtn.disabled = !state.moves.length;
}

function renderOverlays(state, prev) {
  // waiting room
  ui.waitOverlay.hidden = state.status !== 'waiting';

  // result
  if (state.status === 'finished' && state.result) {
    const r = state.result;
    const draw = r.result === '1/2-1/2';
    const won = !draw && r.winner === S.side;
    ui.resultEmoji.textContent = draw ? '🤝' : won ? '🏆' : '😞';
    ui.resultTitle.textContent = draw ? 'مساوی شد' : won ? 'بردی!' : 'باختی';
    ui.resultReason.textContent = REASON_LABEL[r.reason] || 'پایان بازی';
    ui.resultScore.textContent = r.result.replace('1/2-1/2', '½ - ½');
    ui.resultOverlay.hidden = false;
  } else {
    ui.resultOverlay.hidden = true;
  }

  // draw offer modal
  const offer = state.pendingDraw;
  const showDraw = state.status === 'playing' && offer && offer !== S.side;
  if (showDraw) {
    const name = state.players[offer]?.name || 'حریف';
    ui.drawModalText.textContent = `${name} پیشنهاد مساوی داده است. قبول می‌کنی؟`;
  }
  ui.drawModal.hidden = !showDraw;

  // if my offer just disappeared / was declined
  if (
    S.lastPendingDraw === S.side &&
    !state.pendingDraw &&
    state.status === 'playing' &&
    prev &&
    prev.pendingDraw === S.side
  ) {
    toast('حریف پیشنهاد مساوی را رد کرد.');
  }
  S.lastPendingDraw = state.pendingDraw;

  ui.promoOverlay.hidden = !S.promo;
}

/* ------------------------------------------------------------- sounds sync */

function syncSound(state, prev) {
  if (!prev) {
    S.soundMarker = state.moves.length;
    return;
  }

  if (prev.status === 'waiting' && state.status === 'playing') {
    playSound.start();
  }

  if (state.moves.length > S.soundMarker) {
    const last = state.moves[state.moves.length - 1];
    if (state.result && state.result.reason === 'checkmate') {
      setTimeout(() => playSound.end(), 120);
    } else {
      soundForMove({ captured: last.captured, flags: last.flags }, state.inCheck);
    }
  } else if (state.moves.length < S.soundMarker) {
    // optimistic move was rejected
  }
  S.soundMarker = state.moves.length;

  if (state.status === 'finished' && prev.status !== 'finished' && state.result?.reason !== 'checkmate') {
    setTimeout(() => playSound.end(), 150);
  }
}

/* ---------------------------------------------------------------- screens */

function showGame() {
  ui.home.hidden = true;
  ui.replay.hidden = true;
  ui.game.hidden = false;
}

function goHome(clearSession = false) {
  S.inRoom = false;
  S.watchOnly = false;
  S.watchCode = null;
  S.room = null;
  S.selected = null;
  S.targets.clear();
  S.promo = null;
  S.optimisticLast = null;
  S.game = new Chess();
  S.renderedFen = '';
  S.firstState = true;
  S.awaitingReconnect = false;
  S.initFlip = false;
  S.side = null;
  ui.pieces.replaceChildren();
  ui.game.hidden = true;
  ui.replay.hidden = true;
  ui.home.hidden = false;
  ui.waitOverlay.hidden = true;
  ui.resultOverlay.hidden = true;
  ui.promoOverlay.hidden = true;
  ui.drawModal.hidden = true;
  H.data = null;
  H.renderedFen = '';
  H.built = false;
  if (clearSession) {
    S.session = null;
    S.resume = false;
    saveSession(null);
  }
  try {
    history.replaceState(null, '', location.pathname);
  } catch {}
  loadLobby();
}

/* ------------------------------------------------------------------ lobby */

function mk(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

function fmtWhen(value) {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(d);
  } catch {
    return d.toLocaleString();
  }
}

let roomsInFlight = false;
let gamesInFlight = false;

async function loadActiveRooms() {
  if (roomsInFlight) return;
  roomsInFlight = true;
  try {
    const res = await fetch(apiUrl('/api/rooms'), { cache: 'no-store' });
    if (!res.ok) throw new Error('http ' + res.status);
    const data = await res.json();
    renderActiveRooms(Array.isArray(data.rooms) ? data.rooms : []);
  } catch {
    renderActiveRooms(null);
  } finally {
    roomsInFlight = false;
  }
}

function renderActiveRooms(list) {
  const box = ui.activeRooms;
  if (list === null) {
    box.replaceChildren(mk('div', 'lobby-empty err', 'اتصال به سرور برقرار نیست.'));
    return;
  }
  if (!list.length) {
    box.replaceChildren(mk('div', 'lobby-empty', 'الآن اتاق فعالی نیست؛ خودت یکی بساز!'));
    return;
  }

  const frag = document.createDocumentFragment();
  for (const r of list) {
    const row = mk('div', 'lobby-item');
    const main = mk('div', 'li-main');
    main.append(
      mk('div', 'li-title', `${r.host || 'مهمان'} منتظر حریف است`),
      mk(
        'div',
        'li-sub',
        `${TC_LABEL[r.timeKey] || 'بدون ساعت'} · تو ${sideFa(r.guestSide)} می‌شوی`
      )
    );
    const join = mk('button', 'btn secondary tiny', 'ورود');
    join.type = 'button';
    join.addEventListener('click', () => joinByCode(r.code));
    row.append(main, mk('span', 'li-code', r.code), join);
    frag.appendChild(row);
  }
  box.replaceChildren(frag);
}

let liveGamesInFlight = false;

async function loadLiveGames() {
  if (liveGamesInFlight) return;
  liveGamesInFlight = true;
  try {
    const res = await fetch(apiUrl('/api/live-games'), { cache: 'no-store' });
    if (!res.ok) throw new Error('http ' + res.status);
    const data = await res.json();
    renderLiveGames(Array.isArray(data.games) ? data.games : []);
  } catch {
    ui.liveGames.replaceChildren(mk('div', 'lobby-empty err', 'دریافت مسابقه‌های زنده ممکن نشد.'));
  } finally { liveGamesInFlight = false; }
}

function renderLiveGames(list) {
  if (!list.length) {
    ui.liveGames.replaceChildren(mk('div', 'lobby-empty', 'در حال حاضر مسابقه‌ای در جریان نیست.'));
    return;
  }
  const frag = document.createDocumentFragment();
  for (const g of list) {
    const row = mk('div', 'lobby-item');
    const main = mk('div', 'li-main');
    const clocks = g.clocks ? ` · ${formatClock(g.clocks.w)} – ${formatClock(g.clocks.b)}` : '';
    main.append(
      mk('div', 'li-title', `${g.white}  مقابل  ${g.black}`),
      mk('div', 'li-sub', `${TC_LABEL[g.timeKey] || 'بدون ساعت'} · حرکت ${g.moveNumber || 1}${clocks}`)
    );
    const watch = mk('button', 'btn secondary tiny', 'تماشا');
    watch.type = 'button';
    watch.addEventListener('click', () => watchLiveGame(g.code));
    row.append(main, mk('span', 'li-code', g.code), watch);
    frag.appendChild(row);
  }
  ui.liveGames.replaceChildren(frag);
}

function watchLiveGame(code) {
  if (S.inRoom) { toast('ابتدا از بازی فعلی خارج شو.', true); return; }
  S.watchOnly = true;
  S.watchCode = code;
  S.inRoom = true;
  S.side = null;
  connect();
  if (S.connected) wsSend({ type: 'watch', code });
}

function formatClock(ms) {
  const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

async function loadRecentGames() {
  if (gamesInFlight) return;
  gamesInFlight = true;
  try {
    const res = await fetch(apiUrl('/api/games?limit=10'), { cache: 'no-store' });
    if (!res.ok) throw new Error('http ' + res.status);
    const data = await res.json();
    renderRecentGames(Array.isArray(data.games) ? data.games : []);
  } catch {
    renderRecentGames(null);
  } finally {
    gamesInFlight = false;
  }
}

function renderRecentGames(list) {
  const box = ui.recentGames;
  if (list === null) {
    box.replaceChildren(mk('div', 'lobby-empty err', 'تاریخچه در دسترس نیست.'));
    return;
  }
  if (!list.length) {
    box.replaceChildren(mk('div', 'lobby-empty', 'هنوز بازی تمام‌شده‌ای ثبت نشده. اولین بازی را انجام بده!'));
    return;
  }

  const frag = document.createDocumentFragment();
  for (const g of list) {
    const row = mk('div', 'game-item');
    const main = mk('div', 'gi-main');
    const line = mk('div', 'gi-line');
    line.append(
      mk('span', 'gi-names', `${g.white || 'سفید'} – ${g.black || 'سیاه'}`),
      mk('span', 'gi-score', String(g.result || '*').replace('1/2-1/2', '½ - ½'))
    );
    const bits = [
      REASON_LABEL[g.reason] || 'پایان بازی',
      TC_LABEL[g.timeKey] || (g.timeKey === 'none' ? 'بدون ساعت' : '—'),
      fmtWhen(g.finishedAt),
      `${toFa(g.movesCount || 0)} حرکت`,
    ];
    main.append(line, mk('div', 'gi-sub', bits.join(' · ')));

    const view = mk('button', 'btn ghost tiny', 'مشاهده');
    view.type = 'button';
    view.addEventListener('click', () => openGame(g.id));
    row.append(main, view);
    frag.appendChild(row);
  }
  box.replaceChildren(frag);
}

async function loadTournaments() {
  try {
    const res = await fetch(apiUrl('/api/tournaments'), { cache: 'no-store' });
    if (!res.ok) throw new Error('http ' + res.status);
    const data = await res.json();
    renderTournaments(Array.isArray(data.tournaments) ? data.tournaments : []);
  } catch {
    ui.tournamentsList.replaceChildren(mk('div', 'lobby-empty err', 'دریافت تورنمنت‌ها ممکن نشد.'));
  }
}
function renderTournaments(list) {
  const box = ui.tournamentsList;
  if (!list.length) { box.replaceChildren(mk('div', 'lobby-empty', 'هنوز تورنمنتی ساخته نشده است.')); return; }
  const frag = document.createDocumentFragment();
  for (const t of list) {
    const card = mk('article', 'tournament-card');
    const head = mk('div', 'tournament-card-head');
    const info = mk('div', 'li-main');
    info.append(mk('div', 'li-title', `${t.name} · ${t.totalPlayers} بازیکن`), mk('div', 'li-sub', t.champion ? `قهرمان: ${t.champion}` : 'در حال برگزاری'));
    head.append(info, mk('span', `tournament-status ${t.status === 'finished' ? 'done' : ''}`, t.status === 'finished' ? 'پایان‌یافته' : 'زنده'));
    if (S.adminToken) {
      const del = mk('button', 'btn danger tiny', 'حذف');
      del.type = 'button';
      del.addEventListener('click', async () => {
        if (!confirm(`تورنمنت «${t.name}» حذف شود؟`)) return;
        try {
          const res = await fetch(apiUrl(`/api/tournaments/${t.id}`), { method: 'DELETE', headers: { 'x-admin-token': S.adminToken } });
          if (!res.ok) throw new Error('http ' + res.status);
          toast('تورنمنت حذف شد.');
          await loadTournaments();
        } catch { toast('حذف تورنمنت انجام نشد.', true); }
      });
      head.append(del);
    }
    card.append(head);
    const bracket = mk('div', 'bracket');
    for (let ri = 0; ri < t.rounds.length; ri++) {
      const col = mk('div', 'bracket-round');
      col.append(mk('div', 'bracket-round-title', t.rounds[ri].title));
      for (const m of t.rounds[ri].matches) {
        const match = mk('div', 'bracket-match');
        const p1 = mk('div', `bracket-player ${m.winner && m.winner === m.players[0] ? 'winner' : ''}`, m.players[0] || 'استراحت');
        const p2 = mk('div', `bracket-player ${m.winner && m.winner === m.players[1] ? 'winner' : ''}`, m.players[1] || 'استراحت');
        match.append(p1, p2);
        if (m.roomCode && m.status !== 'finished') {
          const code = mk('div', 'bracket-code', `کد اتاق: ${m.roomCode}`);
          const join = mk('button', 'btn secondary tiny', 'ورود به اتاق مسابقه');
          join.type = 'button'; join.addEventListener('click', () => joinByCode(m.roomCode));
          match.append(code, join);
        } else if (m.status === 'bye') match.append(mk('div', 'bracket-result', 'صعود با قرعه / استراحت'));
        else if (m.winner) match.append(mk('div', 'bracket-result', `برنده: ${m.winner}`));
        else match.append(mk('div', 'bracket-result', m.status === 'pending' ? 'منتظر مرحله قبل' : 'در انتظار ورود بازیکنان'));
        col.append(match);
      }
      bracket.append(col);
    }
    card.append(bracket);
    frag.append(card);
  }
  box.replaceChildren(frag);
}

function loadLobby() {
  void loadActiveRooms();
  void loadRecentGames();
  void loadTournaments();
}

function joinByCode(code) {
  const name = (ui.joinName.value || ui.createName.value || localStorage.getItem(NAME_KEY) || '').trim();
  ui.joinCode.value = code;
  if (!name) {
    ui.joinName.focus();
    ui.joinName.scrollIntoView({ behavior: 'smooth', block: 'center' });
    toast('اول اسمت را بنویس، بعد دکمهٔ ورود را بزن.');
    return;
  }
  localStorage.setItem(NAME_KEY, name);
  ui.joinBtn.disabled = true;
  queueAction({ type: 'join', name, code });
  setTimeout(() => {
    ui.joinBtn.disabled = false;
  }, 2500);
}

/* ----------------------------------------------------------------- replay */

function showReplay() {
  ui.home.hidden = true;
  ui.game.hidden = true;
  ui.replay.hidden = false;
  window.scrollTo(0, 0);
}

function closeReplay() {
  ui.replay.hidden = true;
  ui.home.hidden = false;
  H.data = null;
  H.built = false;
  H.renderedFen = '';
  loadLobby();
}

async function openGame(id) {
  try {
    const res = await fetch(apiUrl(`/api/games/${encodeURIComponent(id)}`), { cache: 'no-store' });
    if (!res.ok) throw new Error('http ' + res.status);
    const data = await res.json();
    const game = data.game;
    if (!game || !Array.isArray(game.moves)) throw new Error('bad payload');
    H.data = game;
    H.ply = game.moves.length;
    H.flipped = false;
    H.built = false;
    H.builtFlipped = null;
    H.renderedFen = '';
    showReplay();
    renderReplay();
  } catch {
    toast('این بازی پیدا نشد یا حذف شده است.', true);
  }
}

function setHistPly(ply) {
  if (!H.data) return;
  H.ply = Math.max(0, Math.min(H.data.moves.length, ply));
  renderReplay();
}

function renderReplay() {
  const d = H.data;
  if (!d) return;

  const draw = d.result === '1/2-1/2';
  const winner = d.winner || null;
  ui.histWhiteName.textContent = d.white || 'سفید';
  ui.histBlackName.textContent = d.black || 'سیاه';
  ui.histWhiteAvatar.textContent = (d.white || 'س').trim().charAt(0) || 'س';
  ui.histBlackAvatar.textContent = (d.black || 'س').trim().charAt(0) || 'س';
  ui.histWhiteSub.textContent = draw ? 'مساوی' : winner === 'w' ? 'برنده' : winner === 'b' ? 'بازنده' : '—';
  ui.histBlackSub.textContent = draw ? 'مساوی' : winner === 'b' ? 'برنده' : winner === 'w' ? 'بازنده' : '—';
  ui.histResultTag.textContent = draw
    ? 'مساوی'
    : winner === 'w'
      ? 'برد سفید'
      : winner === 'b'
        ? 'برد سیاه'
        : 'پایان';
  ui.histScore.textContent = String(d.result || '*').replace('1/2-1/2', '½ - ½');
  ui.histMeta.textContent = REASON_LABEL[d.reason] || 'پایان بازی';
  ui.histTc.textContent = TC_LABEL[d.timeKey] || (d.timeKey === 'none' ? 'بدون ساعت' : '—');
  ui.histDate.textContent = fmtWhen(d.finishedAt);
  ui.histPly.textContent = `${toFa(H.ply)} / ${toFa(d.moves.length)}`;

  if (!H.built || H.builtFlipped !== H.flipped) {
    H.squareEls = buildSquares(ui.histSquares, H.flipped);
    H.built = true;
    H.builtFlipped = H.flipped;
    H.renderedFen = '';
  }

  const game = new Chess();
  for (let i = 0; i < H.ply; i++) {
    try {
      game.move(d.moves[i].san);
    } catch {
      break;
    }
  }

  const fen = game.fen();
  if (fen !== H.renderedFen) {
    H.renderedFen = fen;
    updatePiecesInto(ui.histPieces, fen, false, H.flipped);
  }
  syncPieceAnnotations(ui.histPieces, pieceAnnotations(d.moves.slice(0, H.ply)));

  for (const el of H.squareEls.values()) el.classList.remove('last', 'check');
  const last = H.ply > 0 ? d.moves[H.ply - 1] : null;
  if (last) {
    H.squareEls.get(last.from)?.classList.add('last');
    H.squareEls.get(last.to)?.classList.add('last');
  }
  if (game.isCheck()) {
    const king = findKingIn(game, game.turn());
    if (king) H.squareEls.get(king)?.classList.add('check');
  }

  renderHistMoveList();

  ui.histStart.disabled = H.ply === 0;
  ui.histPrev.disabled = H.ply === 0;
  ui.histNext.disabled = H.ply >= d.moves.length;
  ui.histEnd.disabled = H.ply >= d.moves.length;
}

function renderHistMoveList() {
  const d = H.data;
  if (!d) return;
  const moves = d.moves;
  if (!moves.length) {
    ui.histMoves.innerHTML = '<div class="moves-empty">این بازی حرکتی ندارد</div>';
    return;
  }

  const jump = (i) => {
    const target = moves[i];
    if (!target) return;
    setHistPly(i + 1);
  };

  const frag = document.createDocumentFragment();
  for (let i = 0; i < moves.length; i += 2) {
    const row = mk('div', 'move-row');
    row.append(mk('span', 'num', `${i / 2 + 1}.`));

    const w = sanNode(moves[i]);
    if (i === H.ply - 1) w.classList.add('cur');
    w.addEventListener('click', () => jump(i));

    const b = sanNode(moves[i + 1]);
    if (i + 1 === H.ply - 1) b.classList.add('cur');
    b.addEventListener('click', () => jump(i + 1));

    row.append(w, b);
    frag.appendChild(row);
  }
  ui.histMoves.replaceChildren(frag);
  ui.histMoves.querySelector('.cur')?.scrollIntoView({ block: 'nearest' });
}

/* --------------------------------------------------------------- websocket */

function connect() {
  if (S.socket && (S.socket.readyState === 0 || S.socket.readyState === 1)) return;

  let ws;
  try {
    const wsBase = API_BASE.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:');
    ws = new WebSocket(`${wsBase}/ws`);
  } catch {
    scheduleReconnect();
    return;
  }
  S.socket = ws;

  ws.onopen = () => {
    S.connected = true;
    S.retry = 0;
    ui.netBanner.hidden = true;
    ui.liveDot.hidden = false;

    const queued = S.pendingActions.splice(0);
    for (const msg of queued) ws.send(JSON.stringify(msg));

    if (S.watchOnly && S.watchCode) {
      ws.send(JSON.stringify({ type: 'watch', code: S.watchCode }));
    } else if (!queued.length && S.resume && S.session) {
      S.awaitingReconnect = true;
      ws.send(JSON.stringify({ type: 'reconnect', code: S.session.code, token: S.session.token }));
    }
  };

  ws.onmessage = (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;
    onMessage(msg);
  };

  ws.onclose = (ev) => {
    S.connected = false;
    ui.liveDot.hidden = true;

    // the same seat was opened somewhere else (another tab/device)
    if (ev && ev.code === 4000) {
      // keep the saved session: the seat now belongs to the other tab, and
      // clearing it here would also wipe that tab's ability to resume later.
      S.resume = false;
      ui.netBanner.hidden = true;
      toast('این اتاق جای دیگری باز شده است.');
      if (S.inRoom) goHome();
      return;
    }

    if (S.inRoom || S.resume) ui.netBanner.hidden = false;
    scheduleReconnect();
  };

  ws.onerror = () => {};
}

function scheduleReconnect() {
  clearTimeout(S.retryTimer);
  const delay = Math.min(12000, 400 * Math.pow(1.7, S.retry++));
  S.retryTimer = setTimeout(connect, delay);
}

function wsSend(msg) {
  if (!S.socket || S.socket.readyState !== 1) {
    toast('اتصال برقرار نیست؛ در حال وصل شدن…', true);
    connect();
    return false;
  }
  S.socket.send(JSON.stringify(msg));
  return true;
}

function queueAction(msg) {
  if (S.socket && S.socket.readyState === 1) {
    S.socket.send(JSON.stringify(msg));
  } else {
    S.pendingActions.push(msg);
    connect();
  }
}

function onMessage(msg) {
  switch (msg.type) {
    case 'created':
    case 'joined': {
      S.session = { code: msg.code, token: msg.token, side: msg.side };
      S.resume = true;
      S.side = msg.side;
      S.inRoom = true;
      S.awaitingReconnect = false;
      S.firstState = true;
      saveSession(S.session);
      showGame();
      try {
        history.replaceState(null, '', `${location.pathname}?room=${encodeURIComponent(msg.code)}`);
      } catch {}
      if (msg.reconnected) toast('به بازی برگشتی.');
      break;
    }

    case 'watched':
      S.watchOnly = true;
      S.watchCode = msg.code;
      S.inRoom = true;
      S.side = null;
      showGame();
      toast('در حال تماشای زنده مسابقه');
      break;

    case 'state':
      applyState(msg.state);
      break;

    case 'clocks':
      if (S.room && msg.clocks && S.room.timeControl.initial) {
        S.clock.base = msg.clocks;
        S.clock.at = performance.now();
      }
      break;

    case 'error': {
      toast(msg.message || 'خطایی رخ داد.', true);
      if (S.awaitingReconnect) {
        S.awaitingReconnect = false;
        S.resume = false;
        S.session = null;
        saveSession(null);
        goHome();
      }
      // rollback any optimistic move
      if (S.room) {
        S.game = new Chess(S.room.fen);
        S.renderedFen = '';
        S.selected = null;
        S.targets.clear();
        S.optimisticLast = null;
        renderAll(S.room, S.room);
        S.soundMarker = S.room.moves.length;
      }
      setBusy(false);
      break;
    }

    case 'cancelled':
      toast('اتاق لغو شد.');
      goHome(true);
      break;

    default:
      break;
  }
}

/* ----------------------------------------------------------------- events */

function setBusy(busy) {
  ui.createBtn.disabled = busy;
  ui.joinBtn.disabled = busy;
}

function bindEvents() {
  // create room
  ui.createForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = ui.createName.value.trim();
    if (!name) {
      ui.createName.focus();
      return;
    }
    const side = ui.createForm.querySelector('input[name="side"]:checked')?.value || 'random';
    const timeKey = ui.createForm.querySelector('input[name="time"]:checked')?.value || '5+0';
    localStorage.setItem(NAME_KEY, name);

    ui.createBtn.disabled = true;
    queueAction({ type: 'create', name, side, timeKey });
    setTimeout(() => {
      ui.createBtn.disabled = false;
    }, 2500);
  });

  // join room
  ui.joinForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = ui.joinName.value.trim();
    const code = ui.joinCode.value.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,6}$/.test(code)) {
      toast('کد اتاق باید ۶ کاراکتر باشد.', true);
      ui.joinCode.focus();
      return;
    }
    if (!name) {
      ui.joinName.focus();
      return;
    }
    localStorage.setItem(NAME_KEY, name);

    ui.joinBtn.disabled = true;
    queueAction({ type: 'join', name, code });
    setTimeout(() => {
      ui.joinBtn.disabled = false;
    }, 2500);
  });

  ui.joinCode.addEventListener('input', () => {
    ui.joinCode.value = ui.joinCode.value
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 6);
  });

  // board
  ui.board.addEventListener('click', (e) => {
    if (S.suppressClick) {
      S.suppressClick = false;
      return;
    }
    const sq = squareFromPoint(e.clientX, e.clientY);
    if (sq) onSquareClick(sq);
  });
  ui.pieces.addEventListener('pointerdown', pointerDown);
  ui.board.addEventListener('contextmenu', (e) => e.preventDefault());

  // tools
  ui.flipBtn.addEventListener('click', () => {
    S.flipped = !S.flipped;
    renderSquares();
    if (S.room) {
      S.renderedFen = '';
      renderBoard(S.room);
    }
  });

  ui.soundBtn.addEventListener('click', toggleSound);
  ui.soundBtn2.addEventListener('click', toggleSound);
  ui.pgnBtn.addEventListener('click', copyPgn);

  // lobby
  ui.refreshRoomsBtn.addEventListener('click', () => void loadActiveRooms());
  ui.refreshLiveBtn.addEventListener('click', () => void loadLiveGames());
  void loadLiveGames();
  setInterval(() => { if (!document.hidden) void loadLiveGames(); }, 5000);
  ui.refreshGamesBtn.addEventListener('click', () => void loadRecentGames());

  // replay viewer
  ui.histStart.addEventListener('click', () => setHistPly(0));
  ui.histPrev.addEventListener('click', () => setHistPly(H.ply - 1));
  ui.histNext.addEventListener('click', () => setHistPly(H.ply + 1));
  ui.histEnd.addEventListener('click', () => setHistPly(H.data ? H.data.moves.length : 0));
  ui.histFlip.addEventListener('click', () => {
    H.flipped = !H.flipped;
    H.built = false;
    renderReplay();
  });
  ui.histCopyPgn.addEventListener('click', async () => {
    if (!H.data) return;
    const ok = await copyText(buildPgnFrom(H.data));
    toast(ok ? 'PGN کپی شد.' : 'کپی PGN نشد.', !ok);
  });
  ui.histBack.addEventListener('click', closeReplay);

  // tournaments
  ui.adminLoginBtn?.addEventListener('click', async () => {
    const code = ui.adminCode.value.trim();
    if (!code) { toast('کد مدیر را وارد کن.', true); return; }
    try {
      const res = await fetch(apiUrl('/api/admin/login'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      const data = await res.json();
      if (!res.ok) throw new Error('کد اشتباه است.');
      S.adminToken = data.token;
      ui.adminLoginBox.hidden = true;
      ui.adminActions.hidden = false;
      ui.tournamentForm.hidden = false;
      toast('ورود مدیر موفق بود؛ حالا می‌توانی تورنمنت بسازی و حذف کنی.');
      await loadTournaments();
    } catch { toast('کد اشتباه است.', true); }
  });
  ui.tournamentForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!S.adminToken) { toast('اول وارد حالت مدیر شو.', true); return; }
    const names = ui.tournamentPlayers.value.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    const count = Number(ui.tournamentCount.value);
    if (names.length !== count || count < 4 || count > 10) { toast(`دقیقاً ${count} اسم وارد کن؛ هر اسم در یک خط.`, true); return; }
    ui.createTournamentBtn.disabled = true;
    try {
      const res = await fetch(apiUrl('/api/tournaments'), { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-token': S.adminToken }, body: JSON.stringify({ name: ui.tournamentName.value.trim(), players: names, timeKey: ui.tournamentTime.value }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ساخت تورنمنت انجام نشد.');
      toast('تورنمنت ساخته شد؛ بازیکنان می‌توانند وارد اتاق‌های خود شوند.');
      await loadTournaments();
    } catch (err) { toast(err.message || 'خطا در ساخت تورنمنت', true); }
    finally { ui.createTournamentBtn.disabled = false; }
  });
  ui.refreshTournamentsBtn?.addEventListener('click', () => void loadTournaments());
  ui.clearAllTournamentsBtn?.addEventListener('click', async () => {
    if (!S.adminToken) { toast('اول وارد حالت مدیر شو.', true); return; }
    if (!confirm('همه تورنمنت‌ها حذف شوند؟')) return;
    try {
      const res = await fetch(apiUrl('/api/tournaments'), { method: 'DELETE', headers: { 'x-admin-token': S.adminToken } });
      if (!res.ok) throw new Error('http ' + res.status);
      toast('همه تورنمنت‌ها حذف شدند.');
      await loadTournaments();
    } catch { toast('حذف انجام نشد.', true); }
  });

  // room actions
  ui.shareBtn.addEventListener('click', shareRoom);
  ui.copyCodeBtn.addEventListener('click', () => copyAndToast(S.room?.code));
  ui.waitCode.addEventListener('click', () => copyAndToast(S.room?.code));
  ui.waitCopy.addEventListener('click', shareRoom);
  ui.waitCancel.addEventListener('click', () => {
    wsSend({ type: 'cancel' });
  });

  ui.drawBtn.addEventListener('click', () => {
    wsSend({ type: 'draw-offer' });
  });
  ui.drawAccept.addEventListener('click', () => {
    ui.drawModal.hidden = true;
    wsSend({ type: 'draw-response', accept: true });
  });
  ui.drawDecline.addEventListener('click', () => {
    ui.drawModal.hidden = true;
    wsSend({ type: 'draw-response', accept: false });
  });
  ui.resignBtn.addEventListener('click', () => {
    if (S.room?.status !== 'playing') return;
    if (confirm('مطمئنی می‌خواهی تسلیم شوی؟')) wsSend({ type: 'resign' });
  });

  ui.leaveBtn.addEventListener('click', () => {
    if (!S.watchOnly && S.room?.status === 'playing' && !confirm('از بازی خارج می‌شوی؟ در این صورت بازی را واگذار می‌کنی. مطمئنی؟')) return;
    leaveRoom();
  });

  ui.newGameBtn.addEventListener('click', leaveRoom);
  ui.copyPgnResult.addEventListener('click', copyPgn);

  ui.brandLink.addEventListener('click', (e) => {
    if (!S.inRoom) return;
    e.preventDefault();
    if (!S.watchOnly && S.room?.status === 'playing' && !confirm('از بازی خارج می‌شوی؟ در این صورت بازی را واگذار می‌کنی.')) return;
    leaveRoom();
  });

  ui.promoCancel.addEventListener('click', () => {
    closePromotion();
    clearSelection();
  });
  ui.promoPieces.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-promotion]');
    if (!btn || !S.promo) return;
    const { from, to } = S.promo;
    const promotion = btn.dataset.promotion;
    closePromotion();
    sendMove(from, to, promotion);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (S.promo) {
        closePromotion();
        clearSelection();
      } else if (S.selected) {
        clearSelection();
      }
    }
  });

  document.addEventListener('pointerdown', () => {
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  });

  window.addEventListener('online', () => connect());
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !S.connected) connect();
  });
}

function toggleSound() {
  S.sound = !S.sound;
  localStorage.setItem(SOUND_KEY, S.sound ? 'on' : 'off');
  updateSoundUi();
  if (S.sound) playSound.move();
}

function updateSoundUi() {
  const off = !S.sound;
  ui.soundBtn.classList.toggle('muted', off);
  ui.soundBtn2.classList.toggle('muted', off);
  ui.soundBtn.title = off ? 'صدا خاموش است' : 'صدا روشن است';
}

async function copyAndToast(text) {
  if (!text) return;
  const ok = await copyText(text);
  toast(ok ? 'کپی شد!' : 'کپی نشد؛ دستی انتخاب کن.', !ok);
}

async function shareRoom() {
  const code = S.room?.code;
  if (!code) return;
  const url = shareLink(code);
  const shareData = {
    title: 'انرژی اتمی Chess',
    text: `بیا شطرنج بازی کنیم! کد اتاق: ${code}`,
    url,
  };
  if (navigator.share) {
    try {
      await navigator.share(shareData);
      return;
    } catch {}
  }
  await copyAndToast(url);
}

function buildPgnFrom(g) {
  const white = g.white || 'White';
  const black = g.black || 'Black';
  const result = g.result || '*';
  const when = g.finishedAt ? new Date(g.finishedAt) : new Date();
  const date = `${when.getFullYear()}.${String(when.getMonth() + 1).padStart(2, '0')}.${String(when.getDate()).padStart(2, '0')}`;
  const tc = g.timeKey && g.timeKey !== 'none' ? g.timeKey : '-';

  const esc = (v) => String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const lines = [
    `[Event "Energy Chess"]`,
    `[Site "${location.host}"]`,
    `[Date "${date}"]`,
    `[White "${esc(white)}"]`,
    `[Black "${esc(black)}"]`,
    `[Result "${result}"]`,
    `[TimeControl "${tc}"]`,
    '',
  ];

  const moves = g.moves || [];
  const label = (m) => (m ? m.san + (m.annotation || '') : '');
  let body = '';
  let num = 1;
  for (let i = 0; i < moves.length; i += 2) {
    body += `${num}. ${label(moves[i])}`;
    if (moves[i + 1]) body += ` ${label(moves[i + 1])}`;
    body += ' ';
    num++;
  }
  body += result;
  return lines.join('\n') + body + '\n';
}

function buildPgn() {
  const s = S.room;
  if (!s) return '';
  return buildPgnFrom({
    white: s.players.w?.name || 'White',
    black: s.players.b?.name || 'Black',
    result: s.result?.result || '*',
    timeKey: s.timeKey,
    moves: s.moves,
  });
}

async function copyPgn() {
  const pgn = buildPgn();
  if (!pgn) return;
  const ok = await copyText(pgn);
  toast(ok ? 'PGN کپی شد.' : 'کپی PGN نشد.', !ok);
}

function leaveRoom() {
  if (S.inRoom && S.connected) wsSend({ type: 'leave' });
  goHome(true);
}

/* -------------------------------------------------------------- bootstrap */

function setupUrl() {
  const m = location.pathname.match(/\/r\/([A-Za-z0-9]{1,6})\/?$/);
  const q = new URLSearchParams(location.search).get('room');
  const raw = (m && m[1]) || q || '';
  const code = String(raw).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);

  if (code.length >= 4) {
    ui.joinCode.value = code;
    if (S.session && S.session.code.toUpperCase() === code) {
      S.resume = true;
      S.side = S.session.side;
    } else {
      setTimeout(() => ui.joinName.focus(), 250);
    }
  } else if (S.session) {
    // Resume a recent game only; old sessions are ignored.
    const fresh = S.session.savedAt && Date.now() - S.session.savedAt < 6 * 60 * 60 * 1000;
    if (fresh) {
      S.resume = true;
      S.side = S.session.side;
    } else {
      S.session = null;
      saveSession(null);
    }
  }
}

function prefillNames() {
  const saved = localStorage.getItem(NAME_KEY) || '';
  if (saved) {
    ui.createName.value = saved;
    ui.joinName.value = saved;
  }
}

async function waitForBackend() {
  const overlay = document.getElementById('startupWait');
  const timer = document.getElementById('startupTimer');
  const status = document.getElementById('startupStatus');
  const startedAt = Date.now();
  const updateTimer = () => {
    const seconds = Math.floor((Date.now() - startedAt) / 1000);
    timer.textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  };
  updateTimer();
  const timerId = setInterval(updateTimer, 1000);
  while (true) {
    try {
      const response = await fetch(apiUrl('/healthz'), { cache: 'no-store', signal: AbortSignal.timeout(9000) });
      if (response.ok && (await response.json()).ok === true) break;
    } catch {}
    if (status) status.textContent = 'سرور هنوز آماده نیست؛ در حال تلاش دوباره…';
    await new Promise((resolve) => setTimeout(resolve, 2500));
  }
  clearInterval(timerId);
  overlay?.classList.add('startup-done');
  document.body.classList.remove('booting');
  setTimeout(() => overlay?.remove(), 500);
}

async function init() {
  await waitForBackend();
  await loadSprite();
  renderSquares();
  paintSquares();
  updateSoundUi();
  prefillNames();
  bindEvents();
  setupUrl();
  connect();
  loadLobby();
  setInterval(renderClocks, 100);
  setInterval(() => {
    if (ui.home.hidden || document.visibilityState !== 'visible') return;
    void loadActiveRooms();
    void loadRecentGames();
    void loadTournaments();
  }, 7000);
  setInterval(() => {
    if (S.socket && S.socket.readyState === 1) S.socket.send(JSON.stringify({ type: 'ping' }));
  }, 25000);
}

init();
