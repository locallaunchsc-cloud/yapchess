import { Chess, type Color } from 'chess.js';

/**
 * Whether `color` can checkmate the other king by some legal sequence.
 * A lone king, king+knight, or king+bishop cannot. Two knights can.
 * Flag-fall against a side that cannot mate is a draw.
 */
export function canPossiblyCheckmate(chess: Chess, color: Color): boolean {
  const extras: string[] = [];
  for (const row of chess.board()) {
    for (const piece of row) {
      if (piece && piece.color === color && piece.type !== 'k') extras.push(piece.type);
    }
  }
  if (extras.length === 0) return false;
  if (extras.length === 1 && (extras[0] === 'n' || extras[0] === 'b')) return false;
  return true;
}
