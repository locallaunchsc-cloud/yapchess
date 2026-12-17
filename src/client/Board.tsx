import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Color } from '../shared/types';
import { arrowPoints, squareCenter, toggleArrow, toggleMark, type Arrow } from './arrows';
import { kingSquare, legalTargets, readBoard } from './chess-ui';
import {
  interpretBoardPointer,
  premoveHighlights,
  previewBoard,
  previewFen,
  pseudoTargets,
  shouldCancelPremove,
  type BoardPointer,
  type PremoveSquares,
} from '../shared/premove';
import { Piece, type PieceSetId } from './pieces';

type Props = {
  fen: string;
  orientation: Color;
  yourColor: Color;
  turn: Color;
  interactive: boolean;
  lastMove: { from: string; to: string } | null;
  premove: readonly PremoveSquares[];
  inCheck: boolean;
  status: string;
  pieceSet?: PieceSetId;
  coach?: { from: string; to: string } | null;
  onMove: (from: string, to: string) => void;
  onCancelPremove?: () => void;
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
  pieceSet = 'cburnett',
  coach = null,
  onMove,
  onCancelPremove,
}: Props) {
  // While premoves are queued, show the board as it would look after them, so the next
  // premove can pick a piece up from where an earlier premove moved it.
  const premoveFen = useMemo(() => previewFen(fen, premove, yourColor), [fen, premove, yourColor]);
  const pieces = useMemo(
    () => (premove.length > 0 ? previewBoard(fen, premove, yourColor) : readBoard(fen)),
    [fen, premove, yourColor],
  );
  const premoveMarks = useMemo(() => premoveHighlights(premove), [premove]);
  const [selected, setSelected] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [marks, setMarks] = useState<string[]>([]);
  const [arrows, setArrows] = useState<Arrow[]>([]);
  const [draft, setDraft] = useState<Arrow | null>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const onMoveRef = useRef(onMove);
  const onCancelRef = useRef(onCancelPremove);
  onCancelRef.current = onCancelPremove;
  const stopDrag = useRef<(() => void) | null>(null);
  const stopDraw = useRef<(() => void) | null>(null);
  onMoveRef.current = onMove;

  useEffect(() => () => {
    stopDrag.current?.();
    stopDraw.current?.();
  }, []);
  useEffect(() => {
    setSelected(null);
    setDragging(null);
    setMarks([]);
    setArrows([]);
    setDraft(null);
    stopDrag.current?.();
    stopDrag.current = null;
  }, [fen, yourColor]);

  const ourTurn = turn === yourColor;
  const targets = useMemo(() => {
    if (!selected) return [];
    return ourTurn ? legalTargets(fen, selected) : pseudoTargets(premoveFen, selected, yourColor);
  }, [selected, fen, premoveFen, ourTurn, yourColor]);

  useEffect(() => {
    if (premove.length === 0) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !shouldCancelPremove('escape', true)) return;
      event.preventDefault();
      onCancelRef.current?.();
      setSelected(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [premove.length]);

  const files = orientation === 'w' ? 'abcdefgh' : 'hgfedcba';
  const ranks = orientation === 'w' ? '87654321' : '12345678';
  const checkSquare = inCheck ? kingSquare(fen, turn) : null;
  const dragPiece = dragging ? pieces.get(dragging) : undefined;
  const drawn = draft && !arrows.some((arrow) => arrow.from === draft.from && arrow.to === draft.to)
    ? [...arrows, draft]
    : arrows;

  function squaresOf(square: string): string[] {
    return ourTurn ? legalTargets(fen, square) : pseudoTargets(premoveFen, square, yourColor);
  }

  function applyPointer(intent: BoardPointer) {
    if (intent.type === 'cancel') {
      onCancelRef.current?.();
      setSelected(null);
      return;
    }
    if (intent.type === 'move') {
      onMoveRef.current(intent.from, intent.to);
      setSelected(null);
      return;
    }
    if (intent.type === 'deselect') setSelected(null);
  }

  function squareAt(x: number, y: number) {
    const hit = document.elementFromPoint(x, y);
    return hit?.closest('[data-square]')?.getAttribute('data-square') ?? null;
  }

  function beginAnnotate(square: string, event: React.PointerEvent<HTMLButtonElement>) {
    if (event.pointerType === 'touch') return;
    const origin = { x: event.clientX, y: event.clientY };
    const move = (pointer: PointerEvent) => {
      const target = squareAt(pointer.clientX, pointer.clientY);
      setDraft(target && target !== square ? { from: square, to: target } : null);
    };
    const up = (pointer: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      stopDraw.current = null;
      setDraft(null);
      const target = squareAt(pointer.clientX, pointer.clientY);
      const distance = Math.hypot(pointer.clientX - origin.x, pointer.clientY - origin.y);
      if (target && target !== square) setArrows((current) => toggleArrow(current, square, target));
      else if (distance < 8 || target === square) setMarks((current) => toggleMark(current, square));
    };
    stopDraw.current?.();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    stopDraw.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }

  function pointerDown(event: React.PointerEvent<HTMLButtonElement>, square: string) {
    if (event.button === 2) {
      event.preventDefault();
      const intent = interpretBoardPointer({
        ourTurn,
        queued: premove,
        selected,
        square,
        button: 'secondary',
        phase: 'down',
        dragFrom: null,
        allowed: [],
      });
      if (intent.type === 'cancel') {
        applyPointer(intent);
        return;
      }
      beginAnnotate(square, event);
      return;
    }
    if (event.button !== 0) return;
    setMarks([]);
    setArrows([]);
    setDraft(null);
    if (!interactive) return;
    event.preventDefault();
    const piece = pieces.get(square);
    const mine = piece?.color === yourColor;
    if (!mine) {
      const allowed = selected ? squaresOf(selected) : [];
      applyPointer(
        interpretBoardPointer({
          ourTurn,
          queued: premove,
          selected,
          square,
          button: 'primary',
          phase: 'down',
          dragFrom: null,
          allowed,
        }),
      );
      return;
    }
    const previously = selected;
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
      if (distance < 8) {
        const allowed = previously && previously !== square ? squaresOf(previously) : [];
        applyPointer(
          interpretBoardPointer({
            ourTurn,
            queued: premove,
            selected: previously,
            square,
            button: 'primary',
            phase: 'tap',
            dragFrom: square,
            allowed,
          }),
        );
        return;
      }
      const target = squareAt(pointer.clientX, pointer.clientY);
      if (!target) return;
      applyPointer(
        interpretBoardPointer({
          ourTurn,
          queued: premove,
          selected: previously,
          square: target,
          button: 'primary',
          phase: 'drop',
          dragFrom: square,
          allowed: squaresOf(square),
        }),
      );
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
    <div className="board-frame" onContextMenu={(event) => event.preventDefault()}>
      <div
        className="board"
        data-testid="board"
        data-fen={fen}
        data-orientation={orientation}
        data-your-color={yourColor}
        data-turn={turn}
        data-status={status}
        data-piece-set={pieceSet}
      >
        {ranks.split('').map((rank) =>
          files.split('').map((file) => {
            const square = `${file}${rank}`;
            const piece = pieces.get(square);
            const light = (file.charCodeAt(0) + Number(rank)) % 2 === 1;
            const showRank = orientation === 'w' ? file === 'a' : file === 'h';
            const showFile = orientation === 'w' ? rank === '1' : rank === '8';
            const isTarget = targets.includes(square);
            const capture = Boolean(isTarget && piece);
            const classes = [
              'sq',
              light ? 'light' : 'dark',
              lastMove?.from === square || lastMove?.to === square ? 'last' : '',
              premoveMarks.has(square) ? 'pre' : '',
              selected === square ? 'selected' : '',
              isTarget ? 'target' : '',
              capture ? 'capture' : '',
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
                data-capture={capture ? '1' : '0'}
                aria-label={square}
                onPointerDown={(event) => pointerDown(event, square)}
              >
                {showRank ? <span className="coord rank">{rank}</span> : null}
                {showFile ? <span className="coord file">{file}</span> : null}
                {piece ? <Piece color={piece.color} type={piece.type} set={pieceSet} /> : null}
              </button>
            );
          }),
        )}
      </div>
      <svg className="board-notes" viewBox="0 0 8 8" data-testid="board-notes" aria-hidden="true">
        <defs>
          <marker id="yap-arrow" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="3.2" markerHeight="3.2" orient="auto">
            <path d="M1 1.2 11 6 1 10.8Z" fill="#d6ff4a" stroke="#24182f" strokeWidth="1" strokeLinejoin="round" />
          </marker>
          <marker id="yap-coach" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="3.2" markerHeight="3.2" orient="auto">
            <path d="M1 1.2 11 6 1 10.8Z" fill="#7ec8ff" stroke="#102033" strokeWidth="1" strokeLinejoin="round" />
          </marker>
        </defs>
        {marks.map((square) => {
          const center = squareCenter(square, orientation);
          return (
            <circle
              key={square}
              data-mark={square}
              cx={center.x}
              cy={center.y}
              r="0.42"
              fill="rgba(255, 77, 141, 0.34)"
              stroke="#ff4d8d"
              strokeWidth="0.07"
            />
          );
        })}
        {coach ? (
          <g data-testid="coach-arrow" data-from={coach.from} data-to={coach.to}>
            <polyline
              points={arrowPoints(coach.from, coach.to, orientation).map((point) => `${point.x},${point.y}`).join(' ')}
              fill="none"
              stroke="#7ec8ff"
              strokeWidth="0.16"
              strokeLinejoin="round"
              strokeLinecap="round"
              markerEnd="url(#yap-coach)"
            />
          </g>
        ) : null}
        {drawn.map((arrow) => {
          const points = arrowPoints(arrow.from, arrow.to, orientation)
            .map((point) => `${point.x},${point.y}`)
            .join(' ');
          return (
            <g key={`${arrow.from}${arrow.to}`} data-arrow={`${arrow.from}${arrow.to}`} data-from={arrow.from} data-to={arrow.to} data-points={points}>
              <polyline points={points} fill="none" stroke="#24182f" strokeWidth="0.26" strokeLinejoin="round" strokeLinecap="round" />
              <polyline
                points={points}
                fill="none"
                stroke="#d6ff4a"
                strokeWidth="0.15"
                strokeLinejoin="round"
                strokeLinecap="round"
                markerEnd="url(#yap-arrow)"
              />
            </g>
          );
        })}
      </svg>
      {createPortal(
        <div ref={ghostRef} className={dragging ? 'drag-piece' : 'drag-piece off'} aria-hidden="true">
          {dragPiece ? <Piece color={dragPiece.color} type={dragPiece.type} set={pieceSet} /> : null}
        </div>,
        document.body,
      )}
    </div>
  );
}
