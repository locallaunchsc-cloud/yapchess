import type { Color } from '../shared/types';

export type Point = { x: number; y: number };
export type Arrow = { from: string; to: string };

const HEAD_GAP = 0.34;

export function squareCenter(square: string, orientation: Color): Point {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  const x = orientation === 'w' ? file : 7 - file;
  const y = orientation === 'w' ? 7 - rank : rank;
  return { x: x + 0.5, y: y + 0.5 };
}

/** Straight arrows, except knight moves, which bend through the long leg first. */
export function arrowPoints(from: string, to: string, orientation: Color): Point[] {
  const start = squareCenter(from, orientation);
  const end = squareCenter(to, orientation);
  const fileDelta = to.charCodeAt(0) - from.charCodeAt(0);
  const rankDelta = Number(to[1]) - Number(from[1]);
  const knight =
    (Math.abs(fileDelta) === 1 && Math.abs(rankDelta) === 2) ||
    (Math.abs(fileDelta) === 2 && Math.abs(rankDelta) === 1);
  if (!knight) return [start, pullBack(start, end)];
  const elbowSquare = Math.abs(fileDelta) === 2 ? `${to[0]}${from[1]}` : `${from[0]}${to[1]}`;
  const elbow = squareCenter(elbowSquare, orientation);
  return [start, elbow, pullBack(elbow, end)];
}

export function toggleMark(marks: string[], square: string): string[] {
  return marks.includes(square) ? marks.filter((item) => item !== square) : [...marks, square];
}

export function toggleArrow(arrows: Arrow[], from: string, to: string): Arrow[] {
  const exists = arrows.some((arrow) => arrow.from === from && arrow.to === to);
  return exists ? arrows.filter((arrow) => arrow.from !== from || arrow.to !== to) : [...arrows, { from, to }];
}

function pullBack(from: Point, to: Point): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const keep = Math.max(0.2, length - HEAD_GAP);
  return { x: from.x + (dx / length) * keep, y: from.y + (dy / length) * keep };
}
