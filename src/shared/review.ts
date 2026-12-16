export type EngineScore = { cp: number | null; mate: number | null };
export type MoveLabel = 'blunder' | 'mistake' | 'great' | null;

/** Stockfish scores the side to move. Flip black's score so labels share one scale. */
export function whiteScore(score: EngineScore, turn: 'w' | 'b'): EngineScore {
  if (turn === 'w') return score;
  return {
    cp: score.cp == null ? null : -score.cp,
    mate: score.mate == null ? null : -score.mate,
  };
}

/** White's point of view. Mates become a huge centipawn swing so labels stay simple. */
export function whiteCentipawns(score: EngineScore): number {
  if (score.mate != null && score.mate !== 0) {
    return score.mate > 0 ? 100_000 - score.mate : -100_000 - score.mate;
  }
  return score.cp ?? 0;
}

export function labelMove(
  mover: 'w' | 'b',
  before: number,
  after: number,
  played: string,
  best: string | null,
): MoveLabel {
  const loss = mover === 'w' ? before - after : after - before;
  if (loss >= 200) return 'blunder';
  if (loss >= 90) return 'mistake';
  const same = best != null && played.toLowerCase() === best.toLowerCase();
  const moverAfter = mover === 'w' ? after : -after;
  if (same && loss <= 20 && (loss <= -80 || moverAfter > 90_000)) return 'great';
  return null;
}

export function evalText(score: EngineScore | null): string {
  if (!score) return '…';
  if (score.mate != null && score.mate !== 0) {
    const sign = score.mate > 0 ? '+' : '−';
    return `${sign}M${Math.abs(score.mate)}`;
  }
  const cp = score.cp ?? 0;
  const pawns = cp / 100;
  const sign = pawns > 0 ? '+' : pawns < 0 ? '−' : '';
  return `${sign}${Math.abs(pawns).toFixed(1)}`;
}

/** 0 is a lost position for white, 100 is winning. */
export function whiteShare(cp: number): number {
  const clamped = Math.max(-800, Math.min(800, cp));
  return Math.round(50 + (clamped / 800) * 50);
}
