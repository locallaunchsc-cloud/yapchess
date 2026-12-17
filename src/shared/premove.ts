import type { Color } from './types';
import { isPromotionPiece, playMove, readBoard, type Promotion } from '../client/chess-ui';

/**
 * A premove armed against a server ply. It may only fire once a later ply
 * becomes this player's turn. Clock ticks and same-ply syncs stay at `ply`.
 */
export type PremoveSquares = { from: string; to: string; promotion?: string };
export type QueuedPremove = PremoveSquares & { ply: number };

const KING_ONTO_ROOK: Record<string, string> = {
  e1h1: 'g1',
  e1a1: 'c1',
  e8h8: 'g8',
  e8a8: 'c8',
};

/**
 * King dropped on its own rook is the same castle as king-two-squares.
 * Other pieces keep the square they were dropped on.
 */
export function normalizePremoveTarget(from: string, to: string, piece: string | null): string {
  if (piece !== 'k') return to;
  return KING_ONTO_ROOK[`${from}${to}`] ?? to;
}

/** An illegal drop must not wipe a premove that was already queued. */
export function shouldCancelPremove(reason: 'escape' | 'right' | 'empty' | 'illegal', queued: boolean): boolean {
  if (reason === 'illegal') return false;
  if (!queued && reason !== 'escape') return false;
  return reason === 'escape' || reason === 'right' || reason === 'empty';
}

/** Right-click, Escape, a tap, and the cancel button all clear the queue and play nothing. */
export function clearPremoveQueue(): null {
  return null;
}

const FILES = 'abcdefgh';

function onBoard(file: number, rank: number): string | null {
  if (file < 0 || file > 7 || rank < 1 || rank > 8) return null;
  return `${FILES[file]}${rank}`;
}

function fileOf(square: string): number {
  return square.charCodeAt(0) - 97;
}

function rankOf(square: string): number {
  return Number(square[1]);
}

function rays(square: string, steps: Array<[number, number]>): string[] {
  const out: string[] = [];
  const file = fileOf(square);
  const rank = rankOf(square);
  for (const [df, dr] of steps) {
    for (let step = 1; step < 8; step += 1) {
      const next = onBoard(file + df * step, rank + dr * step);
      if (!next) break;
      out.push(next);
    }
  }
  return out;
}

/**
 * Chess.com-style premove geometry. Rays pass through pieces. Pawns may step
 * or capture onto empty squares. A square occupied by your own piece is still
 * a target, because that piece may be captured before the premove fires.
 * Check, pins, and castling rights are not consulted here.
 */
export function pseudoTargets(fen: string, square: string, color: Color): string[] {
  if (!/^[a-h][1-8]$/.test(square)) return [];
  const board = readBoard(fen);
  const piece = board.get(square);
  if (!piece || piece.color !== color) return [];
  const file = fileOf(square);
  const rank = rankOf(square);
  let raw: string[] = [];
  if (piece.type === 'n') {
    raw = [
      [1, 2],
      [2, 1],
      [2, -1],
      [1, -2],
      [-1, -2],
      [-2, -1],
      [-2, 1],
      [-1, 2],
    ]
      .map(([df, dr]) => onBoard(file + df, rank + dr))
      .filter((next): next is string => Boolean(next));
  } else if (piece.type === 'k') {
    raw = rays(square, [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ]).filter((next) => Math.max(Math.abs(fileOf(next) - file), Math.abs(rankOf(next) - rank)) === 1);
    if (color === 'w' && square === 'e1') raw.push('c1', 'g1', 'a1', 'h1');
    if (color === 'b' && square === 'e8') raw.push('c8', 'g8', 'a8', 'h8');
  } else if (piece.type === 'p') {
    const dir = color === 'w' ? 1 : -1;
    const start = color === 'w' ? 2 : 7;
    const one = onBoard(file, rank + dir);
    if (one) raw.push(one);
    if (rank === start) {
      const two = onBoard(file, rank + dir * 2);
      if (two) raw.push(two);
    }
    for (const df of [-1, 1]) {
      const capture = onBoard(file + df, rank + dir);
      if (capture) raw.push(capture);
    }
  } else if (piece.type === 'b') {
    raw = rays(square, [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ]);
  } else if (piece.type === 'r') {
    raw = rays(square, [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]);
  } else if (piece.type === 'q') {
    raw = rays(square, [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ]);
  }
  return [...new Set(raw)].filter((next) => next !== square);
}

export function premovePromotion(fen: string, from: string, to: string, color: Color): boolean {
  const piece = readBoard(fen).get(from);
  if (!piece || piece.type !== 'p' || piece.color !== color) return false;
  if (!pseudoTargets(fen, from, color).includes(to)) return false;
  return to.endsWith(color === 'w' ? '8' : '1');
}

/** Store a premove. Promotions queen immediately. A king dropped on a rook becomes the castle square. */
export function queuedFromDrop(fen: string, from: string, to: string, color: Color, ply: number): QueuedPremove {
  const piece = readBoard(fen).get(from);
  const target = normalizePremoveTarget(from, to, piece?.type ?? null);
  if (premovePromotion(fen, from, target, color)) return { from, to: target, promotion: 'q', ply };
  return { from, to: target, ply };
}

/**
 * Check a queued premove against the real position once it is that player's turn.
 * A promotion with no piece chosen becomes a queen. Anything illegal is dropped.
 */
export function releasePremove(fen: string, move: PremoveSquares): { from: string; to: string; promotion?: Promotion } | null {
  const chosen = move.promotion && isPromotionPiece(move.promotion) ? move.promotion : undefined;
  if (playMove(fen, move.from, move.to, chosen)) {
    return { from: move.from, to: move.to, ...(chosen ? { promotion: chosen } : {}) };
  }
  if (!chosen && playMove(fen, move.from, move.to, 'q')) {
    return { from: move.from, to: move.to, promotion: 'q' };
  }
  return null;
}

export type PremoveDecision = {
  queued: QueuedPremove | null;
  play: { from: string; to: string; promotion?: Promotion } | null;
};

/**
 * Decide what a server snapshot does to the queue.
 * A clock tick or a sync of the ply the premove was armed on must keep it.
 * It fires only when a later ply is this player's turn, and it clears with no
 * move when that later position makes the premove illegal.
 */
export function settlePremove(input: {
  queued: QueuedPremove | null;
  fen: string;
  ply: number;
  turn: Color;
  yourColor: Color;
  over: boolean;
}): PremoveDecision {
  const queued = input.queued;
  if (!queued || input.over) return { queued: null, play: null };
  if (input.turn !== input.yourColor || input.ply <= queued.ply) return { queued, play: null };
  const play = releasePremove(input.fen, queued);
  if (!play) return { queued: null, play: null };
  return { queued: null, play };
}

export type BoardPointer =
  | { type: 'move'; from: string; to: string }
  | { type: 'cancel' }
  | { type: 'deselect' }
  | { type: 'select' }
  | { type: 'annotate' }
  | { type: 'ignore' };

/**
 * Pointer decision for drag, tap, and right-click. Square names are algebraic,
 * so a flipped board uses the same squares as a white board.
 * `selected` is the piece that was selected before this pointer went down.
 * `allowed` is the legal or pseudo-legal targets of the piece that would move.
 */
export function interpretBoardPointer(input: {
  ourTurn: boolean;
  queued: { from: string; to: string } | null;
  selected: string | null;
  square: string;
  button: 'primary' | 'secondary';
  phase: 'down' | 'tap' | 'drop';
  dragFrom: string | null;
  allowed: readonly string[];
}): BoardPointer {
  if (input.button === 'secondary') {
    if (input.queued) return { type: 'cancel' };
    return { type: 'annotate' };
  }
  if (input.phase === 'drop') {
    const from = input.dragFrom;
    if (!from || from === input.square) return { type: 'select' };
    if (input.allowed.includes(input.square)) return { type: 'move', from, to: input.square };
    return { type: 'deselect' };
  }
  if (input.phase === 'tap') {
    if (!input.ourTurn && input.selected && input.selected !== input.square && input.allowed.includes(input.square)) {
      return { type: 'move', from: input.selected, to: input.square };
    }
    if (!input.ourTurn && input.queued && (input.square === input.queued.from || input.square === input.queued.to)) {
      return { type: 'cancel' };
    }
    return { type: 'select' };
  }
  if (input.selected && input.allowed.includes(input.square)) {
    return { type: 'move', from: input.selected, to: input.square };
  }
  if (!input.ourTurn && input.queued && (input.square === input.queued.from || input.square === input.queued.to)) {
    return { type: 'cancel' };
  }
  if (input.selected) return { type: 'deselect' };
  if (!input.ourTurn && input.queued) return { type: 'cancel' };
  return { type: 'ignore' };
}
