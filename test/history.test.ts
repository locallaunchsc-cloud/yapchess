import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

const { loadRecent, recordRecent, previousMeetings, opponentKey } = await import('../src/client/history');

describe('recent history', () => {
  beforeEach(() => store.clear());
  it('records once per game and counts head-to-head', () => {
    const key = opponentKey('abc', 'Rival');
    recordRecent({ gameId: 'g1', key, opponentId: 'abc', name: 'Rival', result: 'win', timeControl: '3', at: 1 });
    recordRecent({ gameId: 'g1', key, opponentId: 'abc', name: 'Rival', result: 'win', timeControl: '3', at: 1 });
    recordRecent({ gameId: 'g2', key, opponentId: 'abc', name: 'Rival', result: 'loss', timeControl: '3', at: 2 });
    const list = loadRecent();
    expect(list).toHaveLength(2);
    expect(previousMeetings(list, key, 'g3')).toEqual({ played: 2, wins: 1, losses: 1, draws: 0 });
  });
  it('falls back to name when no opponent id', () => {
    expect(opponentKey(null, ' Bob ')).toBe('name:bob');
  });
});
