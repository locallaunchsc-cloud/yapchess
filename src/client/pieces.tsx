import { renderToStaticMarkup } from 'react-dom/server';
import type { Color } from '../shared/types';
import { cburnettMarkup } from './cburnett-set';

export const PIECE_SETS = [
  { id: 'cburnett', name: 'Classic' },
  { id: 'yap', name: 'Yap' },
  { id: 'ink', name: 'Ink' },
  { id: 'letters', name: 'Letters' },
] as const;

export const DEFAULT_PIECE_SET: PieceSetId = 'cburnett';

export type PieceSetId = (typeof PIECE_SETS)[number]['id'];

const PIECE_KEY = 'yapchess-pieces';

export function isPieceSet(value: string | null | undefined): value is PieceSetId {
  return PIECE_SETS.some((entry) => entry.id === value);
}

export function loadPieceSet(): PieceSetId {
  try {
    const saved = localStorage.getItem(PIECE_KEY);
    return isPieceSet(saved) ? saved : DEFAULT_PIECE_SET;
  } catch {
    return DEFAULT_PIECE_SET;
  }
}

export function savePieceSet(id: PieceSetId) {
  try {
    localStorage.setItem(PIECE_KEY, id);
  } catch {
    /* private mode */
  }
}

const LETTERS: Record<string, string> = { k: 'K', q: 'Q', r: 'R', b: 'B', n: 'N', p: 'P' };

export function Piece({ color, type, set = DEFAULT_PIECE_SET }: { color: Color; type: string; set?: PieceSetId }) {
  if (set === 'cburnett') {
    return (
      <svg
        viewBox="0 0 45 45"
        className="piece-svg cburnett"
        aria-hidden="true"
        focusable="false"
        shapeRendering="geometricPrecision"
        dangerouslySetInnerHTML={{ __html: cburnettMarkup(color, type) }}
      />
    );
  }
  const stroke = color === 'w' ? '#24182f' : '#f7f1e8';
  const fill = set === 'ink' ? 'none' : color === 'w' ? '#fffaf3' : '#1a1224';
  if (set === 'letters') {
    return (
      <svg viewBox="0 0 45 45" className="piece-svg" aria-hidden="true">
        <text
          x="22.5"
          y="31"
          textAnchor="middle"
          fontSize="26"
          fontFamily="Syne, sans-serif"
          fontWeight="700"
          fill={fill}
          stroke={stroke}
          strokeWidth="1.2"
        >
          {LETTERS[type] ?? 'P'}
        </text>
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 45 45" className="piece-svg" aria-hidden="true">
      <g fill={fill} stroke={stroke} strokeWidth={set === 'ink' ? '2.6' : '2'} strokeLinejoin="round" strokeLinecap="round">
        {shape(type, stroke)}
      </g>
    </svg>
  );
}

function shape(type: string, stroke: string) {
  if (type === 'p') {
    return (
      <>
        <circle cx="22.5" cy="13" r="6.5" />
        <path d="M14.5 37.5h16l-2.2-11a9 9 0 0 0-11.6 0z" />
        <rect x="13" y="37" width="19" height="4" rx="1.2" />
      </>
    );
  }
  if (type === 'r') {
    return (
      <>
        <path d="M11 13h6.5v5.5h4V13h4v5.5h4V13H36v9.5l-3.2 3.2V33H14.2v-7.3L11 22.5z" />
        <rect x="12" y="33.5" width="21" height="3.2" rx="1" />
        <rect x="11" y="37.2" width="23" height="3.4" rx="1" />
      </>
    );
  }
  if (type === 'n') {
    return (
      <>
        <path d="M12 38.5h20.5v-3.2l-1.6-1.4 1.2-6.2 5.2-3.6c2.6-1.8 3.6-5.2 2.2-8.2-1.2-2.6-4-4.2-7-3.4-1.6.4-2.8 1.4-3.4 1.6l-2.4-3.4-4.6 2.4 1.4 4.2-5.6 6.4-1.2 7.2-4.1 4.2z" />
        <circle cx="24.5" cy="14.5" r="1.3" fill={stroke} stroke="none" />
      </>
    );
  }
  if (type === 'b') {
    return (
      <>
        <circle cx="22.5" cy="9" r="3.1" />
        <path d="M22.5 13.2c7 4.2 10 10.4 7.6 17.3H14.9c-2.4-6.9.6-13.1 7.6-17.3z" />
        <path d="M22.5 16.5v8.5" />
        <path d="M18.8 20.6h7.4" />
        <rect x="13" y="32.2" width="19" height="3.2" rx="1" />
        <rect x="12" y="36.4" width="21" height="3.6" rx="1" />
      </>
    );
  }
  if (type === 'q') {
    return (
      <>
        <circle cx="9.5" cy="15" r="2.3" />
        <circle cx="16" cy="11.2" r="2.3" />
        <circle cx="22.5" cy="8.8" r="2.5" />
        <circle cx="29" cy="11.2" r="2.3" />
        <circle cx="35.5" cy="15" r="2.3" />
        <path d="M10 17.2 14.2 31h16.6l4.2-13.8-6.2 5.6-6.3-7.2-6.3 7.2z" />
        <rect x="13" y="32" width="19" height="3" rx="1" />
        <rect x="12" y="36.2" width="21" height="3.6" rx="1" />
      </>
    );
  }
  return (
    <>
      <path d="M20.6 4.2h3.8V8h3.6v3.8h-3.6v3.6h-3.8v-3.6H17V8h3.6z" />
      <path d="M13 20.5h19l-2.4 11.2H15.4z" />
      <rect x="12.5" y="32.2" width="20" height="3.2" rx="1" />
      <rect x="11.5" y="36.4" width="22" height="3.6" rx="1" />
    </>
  );
}

/** The same piece drawing as the live board, as a standalone SVG document (for canvas clips). */
export function pieceSvgDocument(color: Color, type: string, set: PieceSetId = DEFAULT_PIECE_SET): string {
  const markup = renderToStaticMarkup(<Piece color={color} type={type} set={set} />);
  return markup.includes('xmlns=') ? markup : markup.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
}
