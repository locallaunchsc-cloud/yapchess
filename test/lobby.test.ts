import { describe, expect, it } from 'vitest';
import { createTestLobby, eventsOf } from './helpers';

function pair(partial: Parameters<typeof createTestLobby>[0] = {}) {
  const ctx = createTestLobby(partial);
  const white = ctx.lobby.hello('sock-a', { nickname: 'Ada' }).session;
  const black = ctx.lobby.hello('sock-b', { nickname: 'Bea' }).session;
  ctx.lobby.queue(white.id, '5', 'listen');
  ctx.lobby.queue(black.id, '5', 'listen');
  return { ...ctx, white, black };
}

describe('matchmaking', () => {
  it('never seats a player twice when a crowd queues together', () => {
    const { lobby } = createTestLobby();
    const ids: string[] = [];
    for (let i = 0; i < 101; i += 1) {
      ids.push(lobby.hello(`sock-${i}`, { nickname: `P${i}` }).session.id);
    }
    for (const id of ids) lobby.queue(id, '5', 'listen');
    expect(lobby.stats()).toMatchObject({ gamesInProgress: 50, queue: 1, playersOnline: 101 });
    expect(lobby.invariants()).toEqual([]);
    const counts = new Map<string, number>();
    for (const id of ids) {
      const game = lobby.inspect(id);
      if (!game) continue;
      counts.set(game.id, (counts.get(game.id) ?? 0) + 1);
      expect(game.whiteId).not.toBe(game.blackId);
    }
    expect(counts.size).toBe(50);
    for (const count of counts.values()) expect(count).toBe(2);
  });

  it('stays consistent when queue calls interleave on microtasks', async () => {
    const { lobby } = createTestLobby();
    const ids: string[] = [];
    for (let i = 0; i < 40; i += 1) {
      ids.push(lobby.hello(`m-${i}`, { nickname: `M${i}` }).session.id);
    }
    await Promise.all(ids.map((id) => Promise.resolve().then(() => lobby.queue(id, '3', 'voice'))));
    expect(lobby.stats().gamesInProgress).toBe(20);
    expect(lobby.stats().queue).toBe(0);
    expect(lobby.invariants()).toEqual([]);
  });

  it('drops disconnected players from the queue and does not rematch blocks', () => {
    const { lobby } = createTestLobby();
    const alone = lobby.hello('alone', { nickname: 'Solo' }).session;
    lobby.queue(alone.id, '5', 'listen');
    lobby.disconnect('alone');
    expect(lobby.stats().queue).toBe(0);
    expect(lobby.invariants()).toEqual([]);

    const { lobby: room, white, black, events } = pair();
    room.block(white.id);
    room.resign(white.id);
    room.queue(white.id, '5', 'listen');
    room.queue(black.id, '5', 'listen');
    expect(room.inspect(white.id)).toBeNull();
    expect(room.stats().queue).toBe(2);
    const third = room.hello('sock-c', { nickname: 'Cy' }).session;
    room.queue(third.id, '5', 'listen');
    expect(room.inspect(white.id)?.id).toBe(room.inspect(third.id)?.id);
    expect(room.inspect(black.id)).toBeNull();
    expect(room.invariants()).toEqual([]);
    expect(eventsOf(events, white.id, 'game_over').length).toBeGreaterThan(0);
  });

  it('matches the same time control first and falls back to the shorter clock', () => {
    const { lobby, clock } = createTestLobby({ flexWaitMs: 8_000 });
    const quick = lobby.hello('q', { nickname: 'Quick' }).session;
    lobby.queue(quick.id, '1', 'listen');
    clock.advance(8_000);
    const alsoQuick = lobby.hello('q2', { nickname: 'Also' }).session;
    lobby.queue(alsoQuick.id, '1', 'listen');
    expect(lobby.inspect(quick.id)?.timeControl).toBe('1');
    expect(lobby.inspect(quick.id)?.blackId).toBe(alsoQuick.id);

    const { lobby: flex, clock: flexClock } = createTestLobby({ flexWaitMs: 8_000 });
    const a = flex.hello('fa', { nickname: 'A' }).session;
    const b = flex.hello('fb', { nickname: 'B' }).session;
    flex.queue(a.id, '1', 'voice');
    flexClock.advance(8_000);
    flex.queue(b.id, '10', 'listen');
    const game = flex.inspect(a.id);
    expect(game?.timeControl).toBe('1');
    expect(game?.blackId).toBe(b.id);
    expect(flex.stats().queue).toBe(0);
    expect(flex.invariants()).toEqual([]);
  });

  it('rate-limits Next without ending the current game', () => {
    const { lobby, events, white, black } = pair({ skipLimit: 1, skipWindowMs: 60_000 });
    lobby.next(white.id);
    expect(lobby.inspect(black.id)?.result).toMatchObject({ winner: 'black', reason: 'skip' });
    const matchesAfterSkip = eventsOf(events, white.id, 'matched').length;
    expect(matchesAfterSkip).toBe(1);
    const partner = lobby.hello('sock-c', { nickname: 'Cy' }).session;
    lobby.queue(partner.id, '5', 'listen');
    expect(lobby.inspect(white.id)?.result).toBeNull();
    const before = lobby.inspect(white.id)?.fen;
    lobby.next(white.id);
    expect(eventsOf(events, white.id, 'error').some((entry) => entry.payload.code === 'slow_down')).toBe(true);
    expect(lobby.inspect(white.id)?.fen).toBe(before);
    expect(lobby.inspect(white.id)?.result).toBeNull();
  });

  it('opens a private invite and refuses a self-match', () => {
    const { lobby, events } = createTestLobby();
    const host = lobby.hello('host', { nickname: 'Host' }).session;
    const friend = lobby.hello('friend', { nickname: 'Friend' }).session;
    lobby.queue(host.id, '10', 'voice');
    lobby.createInvite(host.id);
    expect(lobby.stats().queue).toBe(0);
    const invite = eventsOf(events, host.id, 'invite').at(-1);
    const code = String(invite?.payload.code);
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
    lobby.joinInvite(host.id, { code, voice: 'voice' });
    expect(eventsOf(events, host.id, 'error').some((entry) => entry.payload.code === 'invite_self')).toBe(true);
    lobby.joinInvite(friend.id, { code, voice: 'listen' });
    const game = lobby.inspect(host.id);
    expect(game?.mode).toBe('invite');
    expect(game?.timeControl).toBe('10');
    expect(game?.whiteId).toBe(host.id);
    expect(game?.blackId).toBe(friend.id);
    expect(lobby.stats().queue).toBe(0);
    expect(lobby.invariants()).toEqual([]);
  });

  it('rejoins the same game inside the grace window, then awards the win', () => {
    const { lobby, clock, white, black } = pair({ graceMs: 5_000 });
    expect(lobby.move(white.id, { from: 'e2', to: 'e4' })).toBeUndefined();
    const fen = lobby.inspect(white.id)?.fen;
    const whiteMs = lobby.inspect(white.id)?.whiteMs ?? 0;
    lobby.disconnect('sock-a');
    clock.advance(2_000);
    expect(lobby.inspect(black.id)?.running).toBe(false);
    expect(lobby.inspect(black.id)?.fen).toBe(fen);
    expect(lobby.inspect(black.id)?.whiteMs).toBe(whiteMs);
    lobby.hello('sock-a2', { playerId: white.id, token: white.token, nickname: 'Ada' });
    expect(lobby.inspect(white.id)?.fen).toBe(fen);
    expect(lobby.inspect(white.id)?.whiteConnected).toBe(true);
    expect(lobby.inspect(white.id)?.running).toBe(true);
    lobby.move(black.id, { from: 'e7', to: 'e5' });
    expect(lobby.inspect(white.id)?.fen).toContain('4p3');

    lobby.disconnect('sock-a2');
    clock.advance(5_000);
    expect(lobby.inspect(black.id)?.result).toEqual({ winner: 'black', reason: 'disconnect' });
    expect(lobby.invariants()).toEqual([]);
  });

  it('abandons the game when both players stay gone', () => {
    const { lobby, clock, white, black } = pair({ graceMs: 1_000 });
    lobby.disconnect('sock-a');
    lobby.disconnect('sock-b');
    clock.advance(1_000);
    const resumed = lobby.hello('sock-a3', { playerId: white.id, token: white.token, nickname: 'Ada' });
    expect(resumed.resumed).toBe(true);
    const view = resumed.session.gameId ? lobby.inspect(white.id) : lobby.inspect(black.id);
    expect(view?.result).toEqual({ winner: null, reason: 'abandoned' });
  });

  it('rejects illegal and out-of-turn moves and swaps colors on rematch', () => {
    const { lobby, white, black, events } = pair();
    lobby.move(black.id, { from: 'e7', to: 'e5' });
    expect(eventsOf(events, black.id, 'move_rejected').at(-1)?.payload.reason).toBe('out_of_turn');
    lobby.move(white.id, { from: 'e2', to: 'e5' });
    expect(eventsOf(events, white.id, 'move_rejected').at(-1)?.payload.reason).toBe('illegal');
    expect(lobby.metrics().movesRejected).toBe(2);
    lobby.move(white.id, { from: 'e2', to: 'e4' });
    expect(lobby.metrics().movesAccepted).toBe(1);
    expect(lobby.inspect(black.id)?.fen).toContain('4P3');

    lobby.resign(white.id);
    lobby.rematch(white.id);
    lobby.rematch(black.id);
    const again = lobby.inspect(white.id);
    expect(again?.result).toBeNull();
    expect(again?.whiteId).toBe(black.id);
    expect(again?.blackId).toBe(white.id);
    expect(again?.fen).toContain('rnbqkbnr/pppppppp');
    expect(again?.whiteMs).toBe(300_000);
  });

  it('issues a fresh session when the token is unknown', () => {
    const { lobby } = createTestLobby();
    const first = lobby.hello('s', { nickname: 'Ada' }).session;
    lobby.disconnect('s');
    const again = lobby.hello('s2', { playerId: first.id, token: 'nope', nickname: 'Ada' });
    expect(again.expired).toBe(true);
    expect(again.session.id).not.toBe(first.id);
  });
});
