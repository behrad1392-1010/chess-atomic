'use strict';

/**
 * Lightweight tactical move annotator for Energy Chess.
 *
 * This is deliberately a fast heuristic, not a Stockfish-strength engine.
 * It judges concrete, explainable events: checkmate, material won/lost,
 * hanging pieces, and immediate mating threats. Quiet positional ideas are
 * left unmarked rather than guessed.
 */

const VALUE = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const ANNOTATION_TEXT = {
  '!!': 'حرکت فوق‌العاده: مات یا برد تاکتیکی بسیار بزرگ',
  '!': 'حرکت خوب: برد تاکتیکی قابل‌توجه',
  '!?': 'حرکت جالب: ایده‌ای غیرمعمول؛ نیازمند بررسی بیشتر',
  '?!': 'حرکت مشکوک: احتمال از دست دادن مقدار کمی برتری',
  '?': 'اشتباه: از دست دادن مقدار قابل‌توجهی از مهره یا برتری',
  '??': 'اشتباه فاحش: از دست دادن مقدار بسیار زیادی از مهره یا فرصت مات',
  '×': 'غفلت تاکتیکی: اجازه دادن به مات فوری یا باخت سنگین',
};

/** Material only, in centipawns, from `forColor`'s point of view. */
function material(game, forColor) {
  let score = 0;
  for (const row of game.board()) {
    for (const piece of row) {
      if (!piece) continue;
      score += piece.color === 'w' ? VALUE[piece.type] : -VALUE[piece.type];
    }
  }
  return forColor === 'w' ? score : -score;
}

/** Static exchange evaluation on the destination square, in centipawns. */
function seeValue(game, startMove) {
  const target = startMove.to;
  const deltas = [];
  const played = [];

  deltas.push((VALUE[startMove.captured] || 0) + (startMove.promotion ? VALUE[startMove.promotion] - VALUE.p : 0));
  game.move(startMove);
  played.push(startMove);

  while (played.length < 12) {
    const recaptures = game.moves({ verbose: true }).filter((m) => m.to === target && m.captured);
    if (!recaptures.length) break;

    let pick = recaptures[0];
    for (const reply of recaptures) {
      if (VALUE[reply.piece] < VALUE[pick.piece]) pick = reply;
    }
    deltas.push(VALUE[pick.captured] || 0);
    game.move(pick);
    played.push(pick);
  }

  for (let i = played.length - 1; i >= 0; i--) game.undo();

  let value = 0;
  for (let i = deltas.length - 1; i >= 1; i--) value = Math.max(0, deltas[i] - value);
  return deltas[0] - value;
}

/** True when the side to move has a move that mates immediately. */
function hasMateInOne(game) {
  return game.moves({ verbose: true }).some((move) => move.san.includes('#'));
}

function moveKey(move) {
  return `${move.from}${move.to}${move.promotion || ''}`;
}

/**
 * Returns a conservative annotation for a legal move, or null if ordinary.
 * The values are tactical heuristics, not a substitute for a chess engine.
 */
function annotateMove(positionBefore, played, mover) {
  if (!positionBefore || typeof positionBefore.moves !== 'function') return null;
  if (!['w', 'b'].includes(mover) || positionBefore.turn() !== mover) return null;

  const legal = positionBefore.moves({ verbose: true });
  if (legal.length <= 1) return null;

  const playedMove = legal.find((move) => moveKey(move) === moveKey(played));
  if (!playedMove) return null;

  const game = positionBefore;
  const missedMate = hasMateInOne(game) && !playedMove.san.includes('#');
  const myGain = playedMove.captured ? seeValue(game, playedMove) : 0;

  game.move(playedMove);
  const deliversMate = game.isCheckmate();
  const allowsMate = !deliversMate && hasMateInOne(game);

  // Find the opponent's strongest immediate material capture elsewhere.
  let oppGain = 0;
  if (!deliversMate) {
    for (const capture of game.moves({ verbose: true })) {
      if (!capture.captured) continue;
      if (playedMove.captured && capture.to === playedMove.to) continue;
      const value = seeValue(game, capture);
      if (value > oppGain) oppGain = value;
    }
  }
  game.undo();

  if (deliversMate) return '!!';
  if (allowsMate) return '×';
  if (missedMate) return '??';

  const net = myGain - oppGain;
  if (net >= 500) return '!!';
  if (net >= 250) return '!';
  if (net <= -700) return '??';
  if (net <= -350) return '×';
  if (net <= -180) return '?';
  if (net <= -90) return '?!';
  return null;
}

function annotationText(annotation) {
  return ANNOTATION_TEXT[annotation] || '';
}

module.exports = { annotateMove, material, seeValue, annotationText };
