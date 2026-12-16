import { describe, expect, it } from 'vitest';
import type { IceServer } from '../src/shared/types';
import { METERED_TURN_URLS, type TurnClient, type TurnIssue } from '../src/server/turn';
import { createTestLobby, eventsOf } from './helpers';

async function settle() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

function iceFrom(
  events: { id: string; event: string; payload: Record<string, unknown> }[],
  id: string,
): IceServer[] {
  const payload = eventsOf(events, id, 'matched').at(-1)?.payload;
  return Array.isArray(payload?.iceServers) ? (payload.iceServers as IceServer[]) : [];
}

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
    lobby.grantPlus(host.id);
    lobby.grantPlus(friend.id);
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
    expect(lobby.move(white.id, { from: 'e2', to: 'e4' }).ok).toBe(true);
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
    const played = lobby.move(white.id, { id: 'idem-e2e4-0001', from: 'e2', to: 'e4' });
    expect(played).toMatchObject({ ok: true, duplicate: false, ply: 1 });
    expect(lobby.metrics().movesAccepted).toBe(1);
    expect(lobby.move(white.id, { id: 'idem-e2e4-0001', from: 'e2', to: 'e4' })).toMatchObject({
      ok: true,
      duplicate: true,
      ply: 1,
      fen: played.ok ? played.fen : '',
    });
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

  it('gives both players one Metered credential and deletes it when the game ends', async () => {
    const secret = 'metered-secret-key-do-not-leak';
    const password = 'per-game-password';
    const revoked: string[] = [];
    const turn: TurnClient = {
      mode: 'metered',
      async issue(label) {
        return { ok: true, username: `user-${label}`, password };
      },
      revoke(username) {
        revoked.push(username);
      },
    };
    const { lobby, events, lines } = createTestLobby(
      {
        meteredDomain: 'https://yap.metered.live/',
        meteredSecretKey: secret,
        turnUrls: ['turn:static.example:3478'],
        turnUsername: 'static-user',
        turnCredential: 'static-turn-password',
      },
      { turn },
    );
    const white = lobby.hello('sock-a', { nickname: 'Ada' }).session;
    const black = lobby.hello('sock-b', { nickname: 'Bea' }).session;
    lobby.queue(white.id, '5', 'listen');
    lobby.queue(black.id, '5', 'listen');
    expect(eventsOf(events, white.id, 'matched')).toHaveLength(0);
    await settle();

    const whiteIce = iceFrom(events, white.id);
    const blackIce = iceFrom(events, black.id);
    expect(blackIce).toEqual(whiteIce);
    const username = whiteIce.find((server) => server.username)?.username;
    expect(username).toMatch(/^user-/);
    expect(whiteIce.map((server) => server.urls)).toEqual([
      ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'],
      ...METERED_TURN_URLS,
    ]);
    expect(whiteIce.filter((server) => server.credential).every((server) => server.credential === password)).toBe(true);
    expect(JSON.stringify(whiteIce)).not.toContain('static-turn-password');
    expect(JSON.stringify(events)).not.toContain(secret);
    expect(lines.join('\n')).not.toContain(secret);
    expect(lines.join('\n')).not.toContain(password);

    lobby.resign(white.id);
    lobby.resign(white.id);
    expect(revoked).toEqual([username]);

    lobby.next(black.id);
    expect(revoked).toEqual([username]);
  });

  it('falls back to static TURN inside the match when Metered fails', async () => {
    const secret = 'metered-secret-key-do-not-leak';
    const turn: TurnClient = {
      mode: 'metered',
      async issue() {
        return { ok: false, reason: 'http', status: 503 };
      },
      revoke() {
        throw new Error('revoke should not run');
      },
    };
    const { lobby, events, lines } = createTestLobby(
      {
        meteredDomain: 'yap.metered.live',
        meteredSecretKey: secret,
        turnUrls: ['turn:static.example:3478'],
        turnUsername: 'static-user',
        turnCredential: 'static-turn-password',
      },
      { turn },
    );
    const white = lobby.hello('sock-a', { nickname: 'Ada' }).session;
    const black = lobby.hello('sock-b', { nickname: 'Bea' }).session;
    lobby.queue(white.id, '5', 'listen');
    lobby.queue(black.id, '5', 'listen');
    await settle();
    const ice = iceFrom(events, white.id);
    expect(ice).toContainEqual({
      urls: ['turn:static.example:3478'],
      username: 'static-user',
      credential: 'static-turn-password',
    });
    expect(JSON.stringify(ice)).not.toContain('global.relay.metered.ca');
    expect(iceFrom(events, black.id)).toEqual(ice);
    expect(lines.join('\n')).not.toContain(secret);
    expect(lines.join('\n')).not.toContain('static-turn-password');
    expect(lobby.stats().gamesInProgress).toBe(1);
  });

  it('deletes a credential that arrives after the game has already ended', async () => {
    let resolveIssue: (value: TurnIssue) => void = () => {};
    const pending = new Promise<TurnIssue>((resolve) => {
      resolveIssue = resolve;
    });
    const revoked: string[] = [];
    const turn: TurnClient = {
      mode: 'metered',
      issue: () => pending,
      revoke(username) {
        revoked.push(username);
      },
    };
    const { lobby, events } = createTestLobby(
      { meteredDomain: 'yap.metered.live', meteredSecretKey: 'metered-secret-key-do-not-leak' },
      { turn },
    );
    const white = lobby.hello('sock-a', { nickname: 'Ada' }).session;
    const black = lobby.hello('sock-b', { nickname: 'Bea' }).session;
    lobby.queue(white.id, '5', 'listen');
    lobby.queue(black.id, '5', 'listen');
    lobby.resign(white.id);
    expect(revoked).toEqual([]);
    expect(eventsOf(events, white.id, 'matched')).toHaveLength(0);
    resolveIssue({ ok: true, username: 'late-user', password: 'late-pass' });
    await settle();
    expect(revoked).toEqual(['late-user']);
    expect(JSON.stringify(events)).not.toContain('late-pass');
    expect(eventsOf(events, white.id, 'matched')).toHaveLength(1);
    expect(eventsOf(events, black.id, 'game_over')).toHaveLength(1);
  });

  it('still matches when the Metered client throws', async () => {
    const secret = 'metered-secret-key-do-not-leak';
    const turn: TurnClient = {
      mode: 'metered',
      async issue() {
        throw new Error(`boom ${secret}`);
      },
      revoke() {
        throw new Error('revoke should not run');
      },
    };
    const { lobby, events, lines } = createTestLobby(
      { meteredDomain: 'yap.metered.live', meteredSecretKey: secret },
      { turn },
    );
    const white = lobby.hello('sock-a', { nickname: 'Ada' }).session;
    const black = lobby.hello('sock-b', { nickname: 'Bea' }).session;
    lobby.queue(white.id, '5', 'voice');
    lobby.queue(black.id, '5', 'voice');
    await settle();
    expect(eventsOf(events, white.id, 'matched')).toHaveLength(1);
    expect(JSON.stringify(iceFrom(events, white.id))).not.toContain('turn:');
    expect(lines.join('\n')).not.toContain(secret);
    expect(lobby.invariants()).toEqual([]);
  });

  it('keeps opted-in ratings out of the random pool', () => {
    const { lobby } = createTestLobby();
    const rated = lobby.hello('rated', { nickname: 'Rated' }).session;
    const casual = lobby.hello('casual', { nickname: 'Casual' }).session;
    const other = lobby.hello('other', { nickname: 'Other' }).session;
    lobby.grantPlus(rated.id);
    lobby.grantPlus(other.id);
    lobby.queue(rated.id, '5', 'listen', { rating: 1500, min: 1400, max: 1600 });
    lobby.queue(casual.id, '5', 'listen');
    expect(lobby.inspect(rated.id)).toBeNull();
    expect(lobby.inspect(casual.id)).toBeNull();
    lobby.queue(other.id, '5', 'listen', { rating: 2100, min: 1900, max: 2300 });
    expect(lobby.inspect(rated.id)).toBeNull();
    expect(lobby.inspect(other.id)).toBeNull();
    const close = lobby.hello('close', { nickname: 'Close' }).session;
    lobby.grantPlus(close.id);
    lobby.queue(close.id, '5', 'listen', { rating: 1550, min: 1200, max: 1700 });
    expect(lobby.inspect(rated.id)?.whiteId).toBe(rated.id);
    expect(lobby.inspect(close.id)?.blackId).toBe(close.id);
    expect(lobby.inspect(casual.id)).toBeNull();
    expect(lobby.stats().queue).toBe(2);
    expect(lobby.invariants()).toEqual([]);
  });

  it('keeps a room open for rematch and the next visitor', () => {
    const { lobby, events } = createTestLobby();
    const host = lobby.hello('host', { nickname: 'Host' }).session;
    const friend = lobby.hello('friend', { nickname: 'Friend' }).session;
    const next = lobby.hello('next', { nickname: 'Next' }).session;
    lobby.grantPlus(host.id);
    lobby.grantPlus(friend.id);
    lobby.grantPlus(next.id);
    lobby.createInvite(host.id, { timeControl: '5', voice: 'listen' });
    const code = String(eventsOf(events, host.id, 'invite').at(-1)?.payload.code);
    lobby.joinInvite(friend.id, { code, voice: 'listen' });
    const first = eventsOf(events, host.id, 'matched').at(-1)?.payload.game as { roomCode?: string };
    expect(first.roomCode).toBe(code);
    lobby.resign(host.id);
    lobby.rematch(host.id);
    lobby.rematch(friend.id);
    const again = lobby.inspect(host.id);
    expect(again?.result).toBeNull();
    expect(again?.mode).toBe('invite');
    const rematch = eventsOf(events, host.id, 'matched').at(-1)?.payload.game as { roomCode?: string };
    expect(rematch.roomCode).toBe(code);
    lobby.joinInvite(next.id, { code, voice: 'listen' });
    expect(eventsOf(events, next.id, 'error').some((entry) => entry.payload.code === 'invite_busy')).toBe(true);
    lobby.next(friend.id);
    lobby.joinInvite(next.id, { code, voice: 'listen' });
    expect(lobby.inspect(host.id)?.mode).toBe('invite');
    expect(lobby.inspect(next.id)?.blackId).toBe(next.id);
    expect(lobby.invariants()).toEqual([]);
  });

  it('sends a badge with a sanitized nickname', () => {
    const { lobby, events, white, black } = pair();
    lobby.grantPlus(white.id);
    lobby.setNickname(white.id, { nickname: '  Ada<script> ', badge: '🔥' });
    lobby.setNickname(white.id, { nickname: 'Ada', badge: '<img>' });
    const view = eventsOf(events, black.id, 'state').at(-1)?.payload.game as { whiteName?: string; whiteBadge?: string };
    expect(view.whiteName).toBe('Ada');
    expect(view.whiteBadge).toBe('🔥');
    expect(view.whiteName).not.toContain('<');
    expect(lobby.inspect(black.id)?.whiteId).toBe(white.id);
  });

  it('tells both players when clips are on', () => {
    const { lobby, white, black, events } = pair();
    lobby.grantPlus(white.id);
    lobby.setClips(white.id, { on: true });
    const yours = eventsOf(events, white.id, 'state').at(-1)?.payload.game as { yourClips?: boolean; opponentClips?: boolean };
    const theirs = eventsOf(events, black.id, 'state').at(-1)?.payload.game as { yourClips?: boolean; opponentClips?: boolean };
    expect(yours.yourClips).toBe(true);
    expect(yours.opponentClips).toBe(false);
    expect(theirs.yourClips).toBe(false);
    expect(theirs.opponentClips).toBe(true);
    lobby.resign(white.id);
    lobby.rematch(white.id);
    lobby.rematch(black.id);
    const again = eventsOf(events, white.id, 'matched').at(-1)?.payload.game as { yourClips?: boolean };
    expect(again.yourClips).toBe(true);
  });

  it('keeps skill and rooms behind YapChess+', () => {
    const { lobby, events } = createTestLobby();
    const host = lobby.hello('host', { nickname: 'Host' }).session;
    lobby.queue(host.id, '5', 'listen', { rating: 1500, min: 1400, max: 1600 });
    expect(eventsOf(events, host.id, 'error').some((entry) => entry.payload.code === 'plus')).toBe(true);
    expect(lobby.stats().queue).toBe(0);
    lobby.createInvite(host.id);
    expect(eventsOf(events, host.id, 'invite')).toHaveLength(0);
    lobby.setClips(host.id, { on: true });
    expect(eventsOf(events, host.id, 'error').filter((entry) => entry.payload.code === 'plus')).toHaveLength(2);
    expect(eventsOf(events, host.id, 'error').some((entry) => entry.payload.code === 'clips')).toBe(false);
  });

  it('gives each device two free clips, then asks for YapChess+', () => {
    const { lobby, events } = createTestLobby();
    const anon = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const host = lobby.hello('h', { nickname: 'Host', anon, clipsUsed: 1 }).session;
    const guest = lobby.hello('g', { nickname: 'Guest', anon: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' }).session;
    expect(eventsOf(events, host.id, 'session').at(-1)?.payload.freeClipsLeft).toBe(1);
    lobby.queue(host.id, '5', 'listen');
    lobby.queue(guest.id, '5', 'listen');
    lobby.setClips(host.id, { on: true });
    const seen = eventsOf(events, guest.id, 'state').at(-1)?.payload.game as { opponentClips?: boolean };
    expect(seen.opponentClips).toBe(true);
    expect(lobby.recordClip(host.id)).toEqual({ ok: true, freeClipsLeft: 0 });
    expect(eventsOf(events, host.id, 'clips_left').at(-1)?.payload).toEqual({ freeClipsLeft: 0 });
    expect(lobby.recordClip(host.id)).toEqual({ ok: false, freeClipsLeft: 0 });
    lobby.setClips(host.id, { on: false });
    expect(eventsOf(events, host.id, 'error').some((entry) => entry.payload.code === 'clips')).toBe(true);
    const tab = lobby.hello('tab', { nickname: 'Tab', anon, clipsUsed: 0 }).session;
    expect(eventsOf(events, tab.id, 'session').at(-1)?.payload.freeClipsLeft).toBe(0);
    lobby.grantPlus(host.id);
    expect(lobby.recordClip(host.id)).toEqual({ ok: true, freeClipsLeft: null });
    lobby.hello('h2', { playerId: host.id, token: host.token, nickname: 'Host', anon, clipsUsed: 0 });
    expect(eventsOf(events, host.id, 'session').at(-1)?.payload).toMatchObject({ plus: true, freeClipsLeft: null });
  });

  it('issues a fresh session when the token is unknown', () => {
    const { lobby } = createTestLobby();
    const first = lobby.hello('s', { nickname: 'Ada' }).session;
    lobby.disconnect('s');
    const again = lobby.hello('s2', { playerId: first.id, token: 'nope', nickname: 'Ada' });
    expect(again.expired).toBe(true);
    expect(again.session.id).not.toBe(first.id);
  });

  it('tells a syncing client when the game is already gone', () => {
    const { lobby, events } = createTestLobby();
    const player = lobby.hello('solo', { nickname: 'Ada' }).session;
    lobby.sync(player.id, { ply: 1, fen: 'start' });
    expect(eventsOf(events, player.id, 'no_game')).toHaveLength(1);
  });

  it('forwards every SDP and ICE candidate immediately, and still relays the mic toggle', () => {
    const { lobby, events, white, black } = pair();
    const matched = eventsOf(events, white.id, 'matched').at(-1)?.payload;
    expect(Array.isArray(matched?.iceServers)).toBe(true);
    expect((matched?.iceServers as unknown[]).length).toBeGreaterThan(0);

    const offer = { description: { type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\n' } };
    const answer = { description: { type: 'answer', sdp: 'v=0\r\nanswer\r\n' } };
    const candidates = Array.from({ length: 16 }, (_, index) => ({
      candidate: {
        candidate: `candidate:${index} 1 udp 2122260223 192.0.2.${index} ${40000 + index} typ host`,
        sdpMid: '0',
        sdpMLineIndex: 0,
      },
    }));

    lobby.signal(white.id, offer);
    for (const candidate of candidates) lobby.signal(white.id, candidate);
    lobby.signal(black.id, answer);
    const toBlack = eventsOf(events, black.id, 'signal').map((entry) => entry.payload);
    const toWhite = eventsOf(events, white.id, 'signal').map((entry) => entry.payload);
    expect(toBlack).toEqual([offer, ...candidates]);
    expect(toWhite).toEqual([answer]);

    lobby.setMuted(white.id, { muted: true, mode: 'voice' });
    lobby.setMuted(white.id, { muted: false, mode: 'listen' });
    expect(eventsOf(events, black.id, 'peer_voice').map((entry) => entry.payload)).toEqual([
      { muted: true, mode: 'voice' },
      { muted: false, mode: 'listen' },
    ]);
  });

  it('stops seating new games while the process is draining', () => {
    const { lobby, events } = createTestLobby();
    lobby.pauseMatching();
    const white = lobby.hello('a', { nickname: 'Ada' }).session;
    const black = lobby.hello('b', { nickname: 'Bea' }).session;
    lobby.queue(white.id, '5', 'listen');
    lobby.queue(black.id, '5', 'listen');
    expect(lobby.stats().gamesInProgress).toBe(0);
    expect(lobby.stats().queue).toBe(0);
    expect(eventsOf(events, white.id, 'error').at(-1)?.payload.code).toBe('restarting');
  });
});
