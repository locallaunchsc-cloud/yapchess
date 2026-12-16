import { describe, expect, it } from 'vitest';
import { createTestLobby, eventsOf } from './helpers';
import {
  FriendBook,
  MemoryRepo,
  SiteCounters,
  SupabaseRepo,
  readTotals,
  type SocialDb,
  type SocialFilter,
  type DbResult,
} from '../src/server/social';

const ADA = '11111111-1111-4111-8111-111111111111';
const BEA = '22222222-2222-4222-8222-222222222222';

describe('site counters', () => {
  it('counts a visitor once, batches the flush, and keeps the pending notes if the write fails', async () => {
    const repo = new MemoryRepo();
    repo.totals = { totalPlayers: 10, totalGames: 4 };
    const counters = new SiteCounters(repo);
    await counters.load();
    expect(counters.notePlayer(ADA)).toBe(true);
    expect(counters.notePlayer(ADA)).toBe(false);
    counters.noteGame();
    counters.noteGame();
    expect(counters.snapshot()).toEqual({ totalPlayers: 11, totalGames: 6 });
    repo.failIncrement = true;
    await counters.flush();
    expect(counters.snapshot()).toEqual({ totalPlayers: 11, totalGames: 6 });
    repo.failIncrement = false;
    await counters.flush();
    expect(repo.totals).toEqual({ totalPlayers: 11, totalGames: 6 });
    expect(counters.snapshot()).toEqual({ totalPlayers: 11, totalGames: 6 });
  });

  it('reads the counter rpc in either row shape', () => {
    expect(readTotals({ total_players: 3, total_games: 8 })).toEqual({ totalPlayers: 3, totalGames: 8 });
    expect(readTotals([{ total_players: '3', total_games: '8' }])).toEqual({ totalPlayers: 3, totalGames: 8 });
    expect(readTotals(null)).toBeNull();
  });
});

describe('friends', () => {
  it('sends a request, accepts the reverse tap, then lets either person remove it', async () => {
    const book = new FriendBook(new MemoryRepo());
    const ada = await book.touch(ADA, 'Ada', 'YAP-1111');
    const bea = await book.touch(BEA, 'Bea', 'YAP-2222');
    expect(ada?.friendCode).toBe('YAP-1111');
    expect(bea?.friendCode).toBe('YAP-2222');
    const requested = await book.addByCode(ADA, 'yap 2222');
    expect(requested.ok && requested.status).toBe('pending');
    expect(await book.addById(ADA, BEA)).toMatchObject({ status: 'pending' });
    const accepted = await book.addById(BEA, ADA);
    expect(accepted.ok && accepted.status).toBe('accepted');
    expect((await book.view(ADA))?.friends.map((friend) => friend.playerId)).toEqual([BEA]);
    expect((await book.view(BEA))?.incoming).toEqual([]);
    expect(await book.remove(ADA, BEA)).toBe(true);
    expect((await book.view(BEA))?.friends).toEqual([]);
  });

  it('declines a request and rejects your own code', async () => {
    const book = new FriendBook(new MemoryRepo());
    await book.touch(ADA, 'Ada', 'YAP-1111');
    await book.touch(BEA, 'Bea', 'YAP-2222');
    await book.addById(ADA, BEA);
    expect(await book.respond(BEA, ADA, false)).toBe('declined');
    expect((await book.view(BEA))?.incoming).toEqual([]);
    expect(await book.addByCode(ADA, 'YAP-1111')).toEqual({ ok: false, reason: 'self' });
    expect(await book.addByCode(ADA, 'YAP-9999')).toEqual({ ok: false, reason: 'missing' });
  });

  it('calls increment_site_counters and stores a profile through the supabase client', async () => {
    const calls: unknown[] = [];
    const db = fakeDb(calls);
    const repo = new SupabaseRepo(db);
    await expect(repo.increment(1, 2)).resolves.toEqual({ totalPlayers: 5, totalGames: 9 });
    expect(calls[0]).toEqual({ op: 'rpc', fn: 'increment_site_counters', args: { p_players: 1, p_games: 2 } });
    const book = new FriendBook(repo);
    const profile = await book.touch(ADA, 'Ada', 'YAP-4829');
    expect(profile).toEqual({ playerId: ADA, friendCode: 'YAP-4829', nickname: 'Ada' });
    expect(calls.some((call) => JSON.stringify(call).includes('player_profiles'))).toBe(true);
    expect(calls.some((call) => JSON.stringify(call).includes('YAP-4829'))).toBe(true);
  });
});

describe('friend games', () => {
  it('drops two friends into a private game without YapChess+', async () => {
    const { lobby, events } = createTestLobby();
    const ada = lobby.hello('a', { nickname: 'Ada', profileId: ADA }).session;
    const bea = lobby.hello('b', { nickname: 'Bea', profileId: BEA }).session;
    await lobby.attachProfile(ada.id);
    await lobby.attachProfile(bea.id);
    const adaCode = String(eventsOf(events, ada.id, 'profile').at(-1)?.payload.friendCode);
    const beaCode = String(eventsOf(events, bea.id, 'profile').at(-1)?.payload.friendCode);
    await lobby.addFriend(bea.id, { code: adaCode });
    await lobby.addFriend(ada.id, { code: beaCode });
    lobby.countVisit(ada.id);
    lobby.countVisit(ada.id);
    await lobby.challengeFriend(ada.id, { playerId: BEA, timeControl: '3', voice: 'voice' });
    const challengeId = String(eventsOf(events, bea.id, 'friend_challenge').at(-1)?.payload.challengeId);
    await lobby.acceptChallenge(bea.id, { challengeId, voice: 'listen' });
    const matched = eventsOf(events, ada.id, 'matched').at(-1)?.payload as { game?: { mode?: string; timeControl?: string } };
    expect(matched.game?.mode).toBe('invite');
    expect(matched.game?.timeControl).toBe('3');
    expect(lobby.stats().gamesInProgress).toBe(1);
    expect(eventsOf(events, ada.id, 'error').some((entry) => entry.payload.code === 'plus')).toBe(false);
    expect(eventsOf(events, ada.id, 'totals').at(-1)?.payload).toMatchObject({ totalPlayers: 1, totalGames: 1 });
  });
});

function fakeDb(calls: unknown[]): SocialDb {
  const profiles = new Map<string, { player_id: string; friend_code: string; nickname: string }>();
  const chain = (table: string, op: string, row?: Record<string, unknown>): SocialFilter => {
    const filters: Record<string, unknown> = {};
    const result = (): DbResult => {
      calls.push({ op, table, row, filters });
      if (op === 'insert' && table === 'player_profiles' && row) {
        profiles.set(String(row.player_id), {
          player_id: String(row.player_id),
          friend_code: String(row.friend_code),
          nickname: String(row.nickname),
        });
        return { data: null, error: null };
      }
      if (op === 'select' && table === 'player_profiles') {
        const found = [...profiles.values()].find((profile) => profile.player_id === filters.player_id);
        return { data: found ?? null, error: null };
      }
      return { data: null, error: null };
    };
    const filter = {
      eq(column: string, value: string | number) {
        filters[column] = value;
        return filter;
      },
      or() {
        return filter;
      },
      maybeSingle: () => Promise.resolve(result()),
      then(onFulfilled: (value: DbResult) => unknown, onRejected?: (reason: unknown) => unknown) {
        return Promise.resolve(result()).then(onFulfilled, onRejected);
      },
    };
    return filter as SocialFilter;
  };
  return {
    rpc(fn, args) {
      calls.push({ op: 'rpc', fn, args });
      return Promise.resolve({ data: { total_players: 5, total_games: 9 }, error: null });
    },
    from(table: string) {
      return {
        select() {
          return chain(table, 'select');
        },
        insert(row) {
          return chain(table, 'insert', row);
        },
        update(row) {
          return chain(table, 'update', row);
        },
        delete() {
          return chain(table, 'delete');
        },
      };
    },
  };
}
