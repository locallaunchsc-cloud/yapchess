import type { Color } from './types';
import { isPromotionPiece, playMove, readBoard, type Promotion } from '../client/chess-ui';

export type QueuedPremove = { from: string; to: string; promotion?: string };

/** Right-click, Escape, an empty square, or an illegal drop clears a queued premove. */
export function shouldCancelPremove(reason: 'escape' | 'right' | 'empty' | 'illegal', queued: boolean): boolean {
  if (!queued && reason !== 'illegal' && reason !== 'escape') return false;
  return reason === 'escape' || reason === 'right' || reason === 'empty' || reason === 'illegal';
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

/** Piece geometry on an empty board, plus pawn steps and castling squares. */
export function pseudoTargets(fen: string, square: string, color: Color): string[] {
  if (!/^[a-h][1-8]$/.test(square)) return [];
  const board = readBoard(fen);
  const piece = board.get(square);
  if (!piece || piece.color !== color) return [];
  const own = new Set<string>();
  for (const [at, occupant] of board) if (occupant.color === color) own.add(at);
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
    if (color === 'w' && square === 'e1') raw.push('c1', 'g1');
    if (color === 'b' && square === 'e8') raw.push('c8', 'g8');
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
  return [...new Set(raw)].filter((next) => next !== square && !own.has(next));
}

export function premovePromotion(fen: string, from: string, to: string, color: Color): boolean {
  const piece = readBoard(fen).get(from);
  if (!piece || piece.type !== 'p' || piece.color !== color) return false;
  if (!pseudoTargets(fen, from, color).includes(to)) return false;
  return to.endsWith(color === 'w' ? '8' : '1');
}

/**
 * Check a queued premove against the real position once it is that player's turn.
 * A promotion with no piece chosen becomes a queen. Anything illegal is dropped.
 */
export function releasePremove(fen: string, move: QueuedPremove): { from: string; to: string; promotion?: Promotion } | null {
  const chosen = move.promotion && isPromotionPiece(move.promotion) ? move.promotion : undefined;
  if (playMove(fen, move.from, move.to, chosen)) {
    return { from: move.from, to: move.to, ...(chosen ? { promotion: chosen } : {}) };
  }
  if (!chosen && playMove(fen, move.from, move.to, 'q')) {
    return { from: move.from, to: move.to, promotion: 'q' };
  }
  return null;
}
