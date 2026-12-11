const { Chess } = require('chess.js');
const { annotateMove } = require('./annotate');
function test(fen, move) {
  const game = new Chess(fen);
  const before = game.fen();
  const result = annotateMove(game, move, game.turn());
  if (game.fen() !== before) throw new Error('annotator changed original position');
  console.log(move, '=>', result);
}
// Ordinary opening move should remain unmarked.
test(undefined, { from: 'e2', to: 'e4' });
// A legal capture that wins a queen should be marked as a major gain.
test('4k3/8/8/8/8/8/4q3/4K3 w - - 0 1', { from: 'e1', to: 'e2' });
// Ensure module returns a string/null and does not mutate the source game.
const g = new Chess();
const m = g.moves({ verbose: true }).find(x => x.from === 'e2' && x.to === 'e4');
if (annotateMove(g, m, 'w') !== null) throw new Error('unexpected annotation for e4');
console.log('basic checks passed');

// A forced mate in one must receive the strongest positive marker.
const mate = new Chess('7k/8/5KQ1/8/8/8/8/8 w - - 0 1');
const mateMove = mate.moves({ verbose: true }).find((m) => m.from === 'g6' && m.to === 'g7');
if (!mateMove || annotateMove(mate, mateMove, 'w') !== '!!') {
  throw new Error('mate in one should be annotated as !!');
}
console.log('mate annotation check passed');
