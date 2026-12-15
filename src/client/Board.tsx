import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Color } from '../shared/types';
import { kingSquare, legalTargets, readBoard, sideFen } from './chess-ui';
import { Piece } from './pieces';

type Props = {
  fen: string;
  orientation: Color;
  yourColor: Color;
  turn: Color;
  interactive: boolean;
  lastMove: { from: string; to: string } | null;
  premove: { from: string; to: string } | null;
  inCheck: boolean;
  status: string;
  onMove: (from: string, to: string) => void;
};

export function Board({
  fen,
  orientation,
  yourColor,
  turn,
  interactive,
  lastMove,
  premove,
  inCheck,
  status,
  onMove,
}: Props) {
  const pieces = useMemo(() => readBoard(fen), [fen]);
  const [selected, setSelected] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const onMoveRef = useRef(onMove);
  const stopDrag = useRef<(() => void) | null>(null);
  onMoveRef.current = onMove;

  useEffect(() => () => stopDrag.current?.(), []);
  useEffect(() => {
    setSelected(null);
  }, [fen, yourColor]);

  const ourTurn = turn === yourColor;
  const targetFen = ourTurn ? fen : sideFen(fen, yourColor);
  const targets = useMemo(() => {
    if (!selected || !targetFen) return [];
    return legalTargets(targetFen, selected);
  }, [selected, targetFen]);

  const files = orientation === 'w' ? 'abcdefgh' : 'hgfedcba';
  const ranks = orientation === 'w' ? '87654321' : '12345678';
  const checkSquare = inCheck ? kingSquare(fen, turn) : null;
  const dragPiece = dragging ? pieces.get(dragging) : undefined;

  function finish(from: string, to: string) {
    if (from === to) return;
    if (ourTurn && !legalTargets(fen, from).includes(to)) return;
    if (!ourTurn && targetFen && !legalTargets(targetFen, from).includes(to)) return;
    onMoveRef.current(from, to);
    setSelected(null);
  }

  function pointerDown(event: React.PointerEvent<HTMLButtonElement>, square: string) {
    if (!interactive || event.button !== 0) return;
    event.preventDefault();
    const piece = pieces.get(square);
    const mine = piece?.color === yourColor;
    if (!mine) {
      if (selected) finish(selected, square);
      return;
    }
    const origin = { x: event.clientX, y: event.clientY };
    setSelected(square);
    setDragging(square);
    const ghost = ghostRef.current;
    if (ghost) {
      ghost.style.left = `${origin.x}px`;
      ghost.style.top = `${origin.y}px`;
      ghost.style.width = `${event.currentTarget.getBoundingClientRect().width}px`;
    }
    const move = (pointer: PointerEvent) => {
      const node = ghostRef.current;
      if (!node) return;
      node.style.left = `${pointer.clientX}px`;
      node.style.top = `${pointer.clientY}px`;
    };
    const up = (pointer: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      stopDrag.current = null;
      setDragging(null);
      const distance = Math.hypot(pointer.clientX - origin.x, pointer.clientY - origin.y);
      if (distance < 8) return;
      const hit = document.elementFromPoint(pointer.clientX, pointer.clientY);
      const target = hit?.closest('[data-square]')?.getAttribute('data-square');
      if (target) finish(square, target);
    };
    stopDrag.current?.();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    stopDrag.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* Synthetic test pointers are not always capturable. */
    }
  }

  return (
    <div
      className="board"
      data-testid="board"
      data-fen={fen}
      data-orientation={orientation}
      data-your-color={yourColor}
      data-turn={turn}
      data-status={status}
    >
      {ranks.split('').map((rank) =>
        files.split('').map((file) => {
          const square = `${file}${rank}`;
          const piece = pieces.get(square);
          const light = (file.charCodeAt(0) + Number(rank)) % 2 === 1;
          const showRank = orientation === 'w' ? file === 'a' : file === 'h';
          const showFile = orientation === 'w' ? rank === '1' : rank === '8';
          const isTarget = targets.includes(square);
          const classes = [
            'sq',
            light ? 'light' : 'dark',
            lastMove?.from === square || lastMove?.to === square ? 'last' : '',
            premove?.from === square || premove?.to === square ? 'pre' : '',
            selected === square ? 'selected' : '',
            isTarget ? 'target' : '',
            isTarget && piece ? 'capture' : '',
            checkSquare === square ? 'check' : '',
            dragging === square ? 'dragging' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <button
              key={square}
              type="button"
              className={classes}
              data-testid={`square-${square}`}
              data-square={square}
              data-piece={piece ? `${piece.color}${piece.type}` : ''}
              data-selected={selected === square ? '1' : '0'}
              data-target={isTarget ? '1' : '0'}
              aria-label={square}
              onPointerDown={(event) => pointerDown(event, square)}
            >
              {showRank ? <span className="coord rank">{rank}</span> : null}
              {showFile ? <span className="coord file">{file}</span> : null}
              {piece ? <Piece color={piece.color} type={piece.type} /> : null}
            </button>
          );
        }),
      )}
      {createPortal(
        <div ref={ghostRef} className={dragging ? 'drag-piece' : 'drag-piece off'} aria-hidden="true">
          {dragPiece ? <Piece color={dragPiece.color} type={dragPiece.type} /> : null}
        </div>,
        document.body,
      )}
    </div>
  );
}
