import type { GameResult } from '../shared/types';

/** Ask the server to compare ply while a game is on screen. */
export const SYNC_HEARTBEAT_MS = 7_000;
/** How long a move waits for an ack before the same id is sent again. */
export const MOVE_ACK_MS = 800;
export const MOVE_ATTEMPTS = 5;

export type Snapshot = {
  id: string;
  ply: number;
  fen: string;
  result: GameResult | null;
};

export type Adopt = 'apply' | 'ignore' | 'resync';

/**
 * Decide what a board should do with a server snapshot.
 * A move event is applied only when it is the next ply. A gap or a FEN that
 * disagrees with the ply we already have must be repaired from a full state.
 * State responses are that repair, so a gap in one of those is applied.
 */
export function shouldAdopt(local: Snapshot | null, incoming: Snapshot, source: 'moved' | 'state'): Adopt {
  if (!local || local.id !== incoming.id) return 'apply';
  if (incoming.result && !local.result) return 'apply';
  if (!Number.isInteger(incoming.ply) || incoming.ply < 0) return 'resync';
  if (incoming.ply < local.ply) return 'ignore';
  if (incoming.ply === local.ply) {
    if (incoming.fen === local.fen) return 'ignore';
    return source === 'state' ? 'apply' : 'resync';
  }
  if (source === 'state') return 'apply';
  if (incoming.ply === local.ply + 1) return 'apply';
  return 'resync';
}

/** Clock packets carry the position so a missed move cannot flip the turn by itself. */
export function classifyClock(
  local: { ply: number; fen: string },
  clock: { ply?: number; fen?: string },
): 'times' | 'ignore' | 'resync' {
  if (typeof clock.ply !== 'number' || !Number.isInteger(clock.ply)) return 'resync';
  if (clock.ply < local.ply) return 'ignore';
  if (clock.ply > local.ply) return 'resync';
  if (typeof clock.fen === 'string' && clock.fen.length > 0 && clock.fen !== local.fen) return 'resync';
  return 'times';
}
