import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { GameRoom } from '../src/server/game-room';
import { createTestLobby } from './helpers';

function fresh(fen?: string) {
  return new GameRoom({
    id: 'g',
    mode: 'random',
    timeControl: '10',
    initialMs: 600_000,
    now: 0,
    white: { id: 'W', nickname: 'White', voice: 'listen' },
    black: { id: 'B', nickname: 'Black', voice: 'listen' },
    fen,
  });
}

function play(game: GameRoom, target: number) {
  let n = 0;
  while (n < target && !game.result) {
    const moves = game.chess.moves({ verbose: true });
    if (moves.length === 0) break;
    const move = moves[n % moves.length]!;
    const player = game.chess.turn() === 'w' ? 'W' : 'B';
    const result = game.move(player, move.from, move.to, move.promotion, n * 100);
    if (!result.ok) break;
    n += 1;
  }
  return n;
}

function cpuMs(fn: () => void) {
  const start = process.cpuUsage();
  fn();
  const cpu = process.cpuUsage(start);
  return (cpu.user + cpu.system) / 1000;
}

describe('clock and PGN hot path', () => {
  it('keeps a recorded PGN and history that match chess.js', () => {
    const game = fresh();
    expect(game.move('W', 'e2', 'e4', undefined, 0).ok).toBe(true);
    expect(game.move('B', 'e7', 'e5', undefined, 1).ok).toBe(true);
    expect(game.move('W', 'g1', 'f3', undefined, 2).ok).toBe(true);
    const view = game.view('W', 3);
    expect(view.ply).toBe(3);
    expect(view.history.map((move) => move.san)).toEqual(['e4', 'e5', 'Nf3']);
    expect(view.pgn).toBe(game.chess.pgn());
    const verbose = game.chess.history({ verbose: true });
    expect(view.history).toEqual(
      verbose.map((move) => ({ san: move.san, from: move.from, to: move.to, color: move.color, flags: move.flags })),
    );
    view.history.pop();
    expect(game.view('W', 3).history).toHaveLength(3);

    const late = fresh('k7/4P3/8/8/8/8/8/4K3 w - - 0 40');
    expect(late.move('W', 'e7', 'e8', 'q', 0).ok).toBe(true);
    expect(late.view('B', 1).pgn).toBe(late.chess.pgn());
    expect(late.view('B', 1).pgn).toContain('e8=Q');

    const black = fresh('4k3/8/8/8/8/8/4p3/K7 b - - 0 23');
    expect(black.move('B', 'e2', 'e1', 'q', 0).ok).toBe(true);
    expect(black.view('W', 1).pgn).toBe(black.chess.pgn());
    expect(black.view('W', 1).pgn).toContain('23. ...');
  });

  it('does not replay the game on every clock or view', () => {
    const rooms = Array.from({ length: 8 }, () => fresh());
    for (const room of rooms) expect(play(room, 40)).toBeGreaterThanOrEqual(30);
    const spent = cpuMs(() => {
      for (let second = 0; second < 10; second += 1) {
        const now = 50_000 + second * 1000;
        for (const room of rooms) {
          room.clockAt(now);
          room.view('W', now);
          room.view('B', now);
        }
      }
    });
    const sample = rooms[0]!.view('W', 60_000);
    expect(sample.ply).toBe(rooms[0]!.clockAt(60_000).ply);
    expect(sample.fen).toBe(rooms[0]!.clockAt(60_000).fen);
    expect(sample.pgn).toBe(rooms[0]!.chess.pgn());
    // 8 games, 10 seconds, a clock packet and a full view for both players.
    // Replaying chess.js history and PGN here costs well over a second and climbs with ply.
    expect(spent).toBeLessThan(250);
  });
});

describe('lobby stays cheap and drops idle sessions once', () => {
  it('ticks 20 long games without replaying them', () => {
    const { lobby, clock } = createTestLobby({ graceMs: 60_000, idleMs: 60_000 });
    lobby.start();
    const ids: string[] = [];
    for (let i = 0; i < 50; i += 1) ids.push(lobby.hello(`sock-${i}`, { nickname: `P${i}` }).session.id);
    for (let i = 0; i < 40; i += 1) lobby.queue(ids[i]!, '5', 'listen');
    for (let ply = 0; ply < 16; ply += 1) {
      for (const id of ids.slice(0, 40)) {
        const inspected = lobby.inspect(id);
        if (!inspected || inspected.result) continue;
        const side = inspected.turn === 'w' ? inspected.whiteId : inspected.blackId;
        if (side !== id) continue;
        const probe = new Chess(inspected.fen);
        const legal = probe.moves({ verbose: true });
        const move = legal[ply % legal.length];
        if (!move) continue;
        lobby.move(id, { from: move.from, to: move.to, promotion: move.promotion, id: `mv${ply}x${id.replace(/-/g, '').slice(0, 10)}` });
      }
    }
    const spent = cpuMs(() => clock.advance(10_000));
    expect(lobby.stats().playersOnline).toBe(50);
    expect(lobby.stats().gamesInProgress).toBeGreaterThan(0);
    expect(spent).toBeLessThan(300);
  });

  it('cancels the idle drop when the player reconnects', () => {
    const { lobby, clock, events } = createTestLobby({ graceMs: 1_000, idleMs: 1_000 });
    const first = lobby.hello('sock-1', { nickname: 'Ada' });
    const id = first.session.id;
    const token = first.session.token;
    const queued = () => events.filter((entry) => entry.id === id && entry.event === 'queued').length;
    lobby.disconnect('sock-1');
    clock.advance(100);
    expect(lobby.hello('sock-2', { nickname: 'Ada', playerId: id, token }).resumed).toBe(true);
    lobby.disconnect('sock-2');
    // The first disconnect's idle deadline has passed. The second one has not.
    clock.advance(1_950);
    lobby.queue(id, '5', 'listen');
    expect(queued()).toBe(1);
    lobby.leaveQueue(id);
    clock.advance(200);
    lobby.queue(id, '5', 'listen');
    expect(queued()).toBe(1);
  });
});
