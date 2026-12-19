/**
 * Recently played, kept only in this browser (localStorage). No accounts.
 * Opponents are keyed by their persistent local profile id when the server sends it,
 * otherwise by their display name.
 */
export type RecentResult = 'win' | 'loss' | 'draw';
export type RecentGame = {
  gameId: string;
  key: string;
  opponentId: string;
  name: string;
  result: RecentResult;
  timeControl: string;
  at: number;
};

const KEY = 'yapchess-recent';
const MAX = 50;

export function opponentKey(opponentId: string | null | undefined, name: string): string {
  return opponentId ? `id:${opponentId}` : `name:${name.trim().toLowerCase()}`;
}

export function loadRecent(): RecentGame[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (row): row is RecentGame =>
        Boolean(row) && typeof row === 'object' && typeof (row as RecentGame).gameId === 'string' && typeof (row as RecentGame).key === 'string',
    );
  } catch {
    return [];
  }
}

/** Adds a finished game once (by game id). Returns the updated list. */
export function recordRecent(entry: RecentGame): RecentGame[] {
  const list = loadRecent();
  if (list.some((row) => row.gameId === entry.gameId)) return list;
  const next = [entry, ...list].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
  return next;
}

export type HeadToHead = { played: number; wins: number; losses: number; draws: number };

export function headToHead(list: RecentGame[], key: string): HeadToHead {
  const rows = list.filter((row) => row.key === key);
  return {
    played: rows.length,
    wins: rows.filter((row) => row.result === 'win').length,
    losses: rows.filter((row) => row.result === 'loss').length,
    draws: rows.filter((row) => row.result === 'draw').length,
  };
}

/** Games against this opponent recorded before the given game. */
export function previousMeetings(list: RecentGame[], key: string, currentGameId: string): HeadToHead {
  return headToHead(
    list.filter((row) => row.gameId !== currentGameId),
    key,
  );
}
