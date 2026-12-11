'use strict';

/**
 * Lightweight automatic move annotator for Energy Chess.
 *
 * This is not a full chess engine and it does not try to judge quiet
 * positional moves. It looks for concrete, explainable things:
 *
 *   - a move that delivers mate
 *   - a move that wins material
 *   - a move that hangs material or allows mate in one
 *
 * Those are exactly the situations the little ! ? × marks are for. Material
 * exchanges are scored with a small static-exchange evaluation (SEE), so the
 * annotator stays cheap enough to run inside the move handler.
 */

const VALUE = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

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

/**
 * Static exchange evaluation: how much material the side making `move` wins
 * after both sides keep recapturing on the target square. Returns centipawns.
 * The exchange is played out with the least valuable attacker each time, so
 * the cost stays linear and small.
 */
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
 * Decide the symbol for a move. Returns null when the move is unremarkable.
 *
 *   !!  mate or a big material win
 *   !   wins a piece
 *   ?!  loses a pawn's worth of material
 *   ?   loses a piece
 *   ×   blunder: hangs a lot of material or allows mate in one
 *
 * @param {import('chess.js').Chess} positionBefore position before the move
 * @param {object} played the move that was played (verbose move or from/to)
 * @param {'w'|'b'} mover
 * @returns {'!!'|'!'|'?!'|'?'|'×'|null}
 */
function annotateMove(positionBefore, played, mover) {
  if (!positionBefore || typeof positionBefore.moves !== 'function') return null;
  if (!['w', 'b'].includes(mover)) return null;

  const game = positionBefore;
  if (game.turn() !== mover) return null;

  const legal = game.moves({ verbose: true });
  if (legal.length <= 1) return null; // nothing to choose, nothing to judge

  const playedKey = moveKey(played);
  const playedMove = legal.find((move) => moveKey(move) === playedKey);
  if (!playedMove) return null;

  const missedMate = hasMateInOne(game) && !playedMove.san.includes('#');

  // What did this move win on its own square (captures and recaptures)?
  let myGain = 0;
  if (playedMove.captured) myGain = seeValue(game, playedMove);

  game.move(playedMove);
  const deliversMate = game.isCheckmate();
  const allowsMate = !deliversMate && hasMateInOne(game);

  // What can the opponent win somewhere else, before we get another move?
  let oppGain = 0;
  if (!deliversMate) {
    for (const capture of game.moves({ verbose: true })) {
      if (!capture.captured) continue;
      if (playedMove.captured && capture.to === playedMove.to) continue; // already in SEE
      const value = seeValue(game, capture);
      if (value > oppGain) oppGain = value;
    }
  }
  game.undo();

  if (deliversMate) return '!!';
  if (allowsMate) return '×';
  if (missedMate) return '?';

  const net = myGain - oppGain;
  if (net >= 500) return '!!';
  if (net >= 250) return '!';
  if (net <= -350) return '×';
  if (net <= -180) return '?';
  if (net <= -90) return '?!';
  return null;
}

module.exports = { annotateMove, material, seeValue };
