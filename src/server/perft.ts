import { Chess } from 'chess.js';

/**
 * Perft that applies moves the same way the server does: verbose legal moves,
 * then `chess.move({ from, to, promotion })`, then undo.
 */
export function perftByApplyingMoves(fen: string | undefined, depth: number): number {
  const chess = fen ? new Chess(fen) : new Chess();
  return walk(chess, depth);
}

function walk(chess: Chess, depth: number): number {
  const moves = chess.moves({ verbose: true });
  if (depth <= 1) return moves.length;
  let nodes = 0;
  for (const move of moves) {
    chess.move({ from: move.from, to: move.to, promotion: move.promotion });
    nodes += walk(chess, depth - 1);
    chess.undo();
  }
  return nodes;
}
