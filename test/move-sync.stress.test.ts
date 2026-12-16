import { Chess } from 'chess.js';
import { io, type Socket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import { startServer, type RunningServer } from '../src/server/create-server';
import type { Color, GameView, SessionInfo } from '../src/shared/types';

type Seat = {
  socket: Socket;
  session: SessionInfo;
  gameId: string;
  color: Color;
  fen: string;
  ply: number;
  dropped: number;
};

const START_FEN = new Chess().fen();

function script(plies: number) {
  const chess = new Chess();
  const moves: { from: string; to: string; promotion?: string; fen: string; ply: number; id: string }[] = [];
  for (let ply = 1; ply <= plies; ply += 1) {
    const next = chess.moves({ verbose: true })[0];
    if (!next) break;
    chess.move(next);
    moves.push({
      from: next.from,
      to: next.to,
      promotion: next.promotion,
      fen: chess.fen(),
      ply,
      id: `m-${ply}-${next.from}${next.to}`,
    });
  }
  return moves;
}

function plyOf(game: GameView, hinted?: number) {
  return hinted ?? game.ply ?? game.history.length;
}

async function connect(url: string, name: string): Promise<Seat> {
  const socket = io(url, { transports: ['websocket'], forceNew: true, reconnection: true });
  const seat: Seat = {
    socket,
    session: null as unknown as SessionInfo,
    gameId: '',
    color: 'w',
    fen: START_FEN,
    ply: 0,
    dropped: 0,
  };
  const apply = (game: GameView) => {
    if (seat.gameId && game.id !== seat.gameId) return;
    seat.gameId = game.id;
    seat.color = game.yourColor;
    seat.fen = game.fen;
    seat.ply = plyOf(game);
  };
  socket.on('matched', (payload: { game: GameView }) => apply(payload.game));
  socket.on('moved', (payload: { game: GameView; ply?: number }) => {
    const ply = plyOf(payload.game, payload.ply);
    if (ply > 0 && ply % 4 === 0) {
      seat.dropped += 1;
      return;
    }
    apply(payload.game);
  });
  socket.on('state', (payload: { game: GameView }) => apply(payload.game));
  socket.on('game_over', (payload: { game: GameView }) => apply(payload.game));
  const session = await new Promise<SessionInfo>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('session timeout')), 4_000);
    socket.on('session', (info: SessionInfo) => {
      clearTimeout(timer);
      resolve(info);
    });
    socket.on('connect_error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.on('connect', () => {
      if (seat.session?.playerId) {
        socket.emit('hello', {
          playerId: seat.session.playerId,
          token: seat.session.token,
          nickname: name,
        });
      } else {
        socket.emit('hello', { nickname: name });
      }
    });
  });
  seat.session = session;
  return seat;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function untilFen(seat: Seat, fen: string, label: string) {
  const start = Date.now();
  while (seat.fen !== fen) {
    seat.socket.emit('sync', { ply: seat.ply, fen: seat.fen });
    if (Date.now() - start > 2_500) {
      throw new Error(`${label} stuck at ply ${seat.ply} (dropped ${seat.dropped}): ${seat.fen} != ${fen}`);
    }
    await sleep(30);
  }
}

async function queueUntilMatched(seat: Seat) {
  if (seat.gameId) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('match timeout')), 4_000);
    seat.socket.once('matched', () => {
      clearTimeout(timer);
      resolve();
    });
    seat.socket.emit('queue', { timeControl: '10', voice: 'voice', micLive: true });
  });
}

describe('move sync stress', () => {
  const running: RunningServer[] = [];
  const sockets: Socket[] = [];

  afterEach(async () => {
    for (const socket of sockets) socket.close();
    sockets.length = 0;
    for (const server of running) await server.close();
    running.length = 0;
  });

  it('keeps every board on the server position through drops, duplicates, latency, and disconnects', async () => {
    const server = await startServer({
      port: 0,
      host: '127.0.0.1',
      logLevel: 'error',
      graceMs: 8_000,
      flexWaitMs: 20,
      meteredDomain: '',
      meteredSecretKey: '',
      turnUrls: [],
      turnUsername: '',
      turnCredential: '',
    });
    running.push(server);
    const seats = await Promise.all([
      connect(server.url, 'A'),
      connect(server.url, 'B'),
      connect(server.url, 'C'),
      connect(server.url, 'D'),
    ]);
    for (const seat of seats) sockets.push(seat.socket);
    await Promise.all(seats.map((seat) => queueUntilMatched(seat)));

    const games = new Map<string, { white: Seat; black: Seat }>();
    for (const seat of seats) {
      const pair = games.get(seat.gameId) ?? { white: seat, black: seat };
      if (seat.color === 'w') pair.white = seat;
      else pair.black = seat;
      games.set(seat.gameId, pair);
    }
    expect(games.size).toBe(2);
    for (const pair of games.values()) {
      expect(pair.white.color).toBe('w');
      expect(pair.black.color).toBe('b');
      expect(pair.white.gameId).toBe(pair.black.gameId);
    }

    const moves = script(18);
    await Promise.all(
      [...games.values()].map(async (pair, index) => {
        for (const move of moves) {
          if (move.ply === 9 && index === 0) {
            pair.black.socket.disconnect();
            await sleep(180);
            await new Promise<void>((resolve, reject) => {
              const timer = setTimeout(() => reject(new Error('rejoin timeout')), 4_000);
              pair.black.socket.once('state', () => {
                clearTimeout(timer);
                resolve();
              });
              pair.black.socket.connect();
            });
          }
          const actor = move.ply % 2 === 1 ? pair.white : pair.black;
          await sleep((move.ply * 17 + index * 13) % 45);
          const payload = {
            id: `${pair.white.gameId}-${move.id}`,
            from: move.from,
            to: move.to,
            ...(move.promotion ? { promotion: move.promotion } : {}),
          };
          actor.socket.emit('move', payload);
          if (move.ply % 5 === 0) actor.socket.emit('move', payload);
          await untilFen(pair.white, move.fen, `white g${index} ply ${move.ply}`);
          await untilFen(pair.black, move.fen, `black g${index} ply ${move.ply}`);
          expect(pair.white.ply).toBe(move.ply);
          expect(pair.black.ply).toBe(move.ply);
        }
        expect(pair.white.dropped + pair.black.dropped).toBeGreaterThan(0);
      }),
    );
  }, 30_000);
});
