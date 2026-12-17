import { describe, expect, it } from 'vitest';
import { homeDecision, homeEffects } from '../src/shared/home';
import { eventsOf, createTestLobby } from './helpers';

describe('home button', () => {
  it('leaves immediately from the queue or a finished game', () => {
    expect(homeDecision({ live: false, armed: false })).toEqual({ leave: true, armed: false });
    expect(homeDecision({ live: false, armed: true })).toEqual({ leave: true, armed: false });
  });

  it('asks for a second tap before forfeiting a live game', () => {
    expect(homeDecision({ live: true, armed: false })).toEqual({ leave: false, armed: true });
    expect(homeDecision({ live: true, armed: true })).toEqual({ leave: true, armed: false });
  });

  it('cancels a search without forfeiting, and forfeits only a live game', () => {
    expect(homeEffects({ queued: true, live: false })).toEqual({
      cancelQueue: true,
      forfeit: false,
      closeVoice: true,
      phase: 'lobby',
    });
    expect(homeEffects({ queued: false, live: true })).toEqual({
      cancelQueue: false,
      forfeit: true,
      closeVoice: true,
      phase: 'lobby',
    });
    expect(homeEffects({ queued: false, live: false }).forfeit).toBe(false);
  });
});

function pair() {
  const ctx = createTestLobby();
  const white = ctx.lobby.hello('sock-a', { nickname: 'Ada' }).session;
  const black = ctx.lobby.hello('sock-b', { nickname: 'Bea' }).session;
  ctx.lobby.queue(white.id, '1', 'listen');
  ctx.lobby.queue(black.id, '1', 'listen');
  return { ...ctx, white, black };
}

describe('leave to the lobby', () => {
  it('drops a searching player and does not seat them', () => {
    const { lobby, events } = createTestLobby();
    const alone = lobby.hello('alone', { nickname: 'Solo' }).session;
    lobby.queue(alone.id, '1', 'listen');
    expect(lobby.stats().queue).toBe(1);
    lobby.home(alone.id);
    expect(lobby.stats().queue).toBe(0);
    expect(eventsOf(events, alone.id, 'home')).toHaveLength(1);
    expect(lobby.inspect(alone.id)).toBeNull();
  });

  it('resigns a live game and does not requeue the same clock', () => {
    const { lobby, events, white, black } = pair();
    lobby.home(white.id);
    expect(lobby.inspect(white.id)).toBeNull();
    expect(lobby.inspect(black.id)?.result).toMatchObject({ winner: 'black', reason: 'resignation' });
    expect(eventsOf(events, white.id, 'home')).toHaveLength(1);
    expect(eventsOf(events, black.id, 'game_over')).toHaveLength(1);
    expect(lobby.stats().queue).toBe(0);
  });

  it('detaches a finished game without a second resignation', () => {
    const { lobby, events, white, black } = pair();
    lobby.resign(white.id);
    const overs = eventsOf(events, black.id, 'game_over').length;
    lobby.home(white.id);
    expect(eventsOf(events, black.id, 'game_over')).toHaveLength(overs);
    expect(lobby.inspect(white.id)).toBeNull();
    expect(lobby.inspect(black.id)?.result?.reason).toBe('resignation');
    expect(lobby.stats().queue).toBe(0);
    expect(eventsOf(events, white.id, 'home')).toHaveLength(1);
  });
});
