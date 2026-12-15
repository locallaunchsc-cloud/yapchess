import { Chess, type Square } from 'chess.js';
import type { Color } from '../shared/types';

export type Promotion = 'q' | 'r' | 'b' | 'n';
export type Piece = { type: string; color: Color };

const PROMOTIONS = new Set<Promotion>(['q', 'r', 'b', 'n']);

export function isPromotionPiece(value: string): value is Promotion {
  return PROMOTIONS.has(value as Promotion);
}

export function readBoard(fen: string): Map<string, Piece> {
  const map = new Map<string, Piece>();
  try {
    const chess = new Chess(fen);
    for (const file of 'abcdefgh') {
      for (const rank of '12345678') {
        const square = `${file}${rank}`;
        const piece = chess.get(square as Square);
        if (piece) map.set(square, { type: piece.type, color: piece.color });
      }
    }
  } catch {
    return map;
  }
  return map;
}

export function sideFen(fen: string, color: Color): string | null {
  const parts = fen.split(' ');
  if (parts.length < 4) return null;
  if (parts[1] === color) return fen;
  parts[1] = color;
  parts[3] = '-';
  const next = parts.join(' ');
  try {
    new Chess(next);
    return next;
  } catch {
    return null;
  }
}

export function legalTargets(fen: string, square: string): string[] {
  try {
    return new Chess(fen)
      .moves({ square: square as Square, verbose: true })
      .map((move) => move.to);
  } catch {
    return [];
  }
}

export function isPromotion(fen: string, from: string, to: string, color: Color): boolean {
  const candidate = sideFen(fen, color);
  if (!candidate) return false;
  try {
    return new Chess(candidate)
      .moves({ square: from as Square, verbose: true })
      .some((move) => move.to === to && Boolean(move.promotion));
  } catch {
    return false;
  }
}

export function playMove(
  fen: string,
  from: string,
  to: string,
  promotion?: string,
): { fen: string; san: string; flags: string } | null {
  try {
    const chess = new Chess(fen);
    const move = chess.move({
      from: from as Square,
      to: to as Square,
      promotion: isPromotionPiece(promotion ?? '') ? (promotion as Promotion) : undefined,
    });
    return { fen: chess.fen(), san: move.san, flags: move.flags };
  } catch {
    return null;
  }
}

export function kingSquare(fen: string, color: Color): string | null {
  for (const [square, piece] of readBoard(fen)) {
    if (piece.type === 'k' && piece.color === color) return square;
  }
  return null;
}
