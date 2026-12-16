import { useMemo } from 'react';
import { readBoard } from './chess-ui';
import { Piece, type PieceSetId } from './pieces';

export function MiniBoard({ fen, className, pieceSet = 'cburnett' }: { fen: string; className?: string; pieceSet?: PieceSetId }) {
  const pieces = useMemo(() => readBoard(fen), [fen]);
  const squares: string[] = [];
  for (const rank of '87654321') {
    for (const file of 'abcdefgh') squares.push(`${file}${rank}`);
  }
  return (
    <div className={className ? `mini ${className}` : 'mini'} aria-hidden="true">
      {squares.map((square) => {
        const file = square.charCodeAt(0);
        const rank = Number(square[1]);
        const light = (file + rank) % 2 === 1;
        const piece = pieces.get(square);
        return (
          <div key={square} className={light ? 'mini-sq light' : 'mini-sq dark'}>
            {piece ? <Piece color={piece.color} type={piece.type} set={pieceSet} /> : null}
          </div>
        );
      })}
    </div>
  );
}
