import { io, type Socket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import { startServer, type RunningServer } from '../src/server/create-server';
import type { GameView, SessionInfo } from '../src/shared/types';

type Client = {
  socket: Socket;
  session: SessionInfo;
  matched: GameView[];
  moved: GameView[];
  rejected: { reason: string }[];
  overs: GameView[];
  states: GameView[];
};

async function connect(url: string, identity: Record<string, unknown> = {}): Promise<Client> {
  const socket = io(url, { transports: ['websocket'], forceNew: true });
  const client: Client = {
    socket,
    session: null as unknown as SessionInfo,
    matched: [],
    moved: [],
    rejected: [],
    overs: [],
    states: [],
  };
  socket.on('matched', (payload: { game: GameView }) => client.matched.push(payload.game));
  socket.on('moved', (payload: { game: GameView }) => client.moved.push(payload.game));
  socket.on('move_rejected', (payload: { reason: string }) => client.rejected.push(payload));
  socket.on('game_over', (payload: { game: GameView }) => client.overs.push(payload.game));
  socket.on('state', (payload: { game: GameView }) => client.states.push(payload.game));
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
    socket.on('connect', () => socket.emit('hello', identity));
  });
  client.session = session;
  return client;
}

async function waitFor(check: () => boolean, label: string) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > 4_000) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('socket server', () => {
  const running: RunningServer[] = [];
  const sockets: Socket[] = [];

  afterEach(async () => {
    for (const socket of sockets) socket.close();
    sockets.length = 0;
    for (const server of running) await server.close();
    running.length = 0;
  });

  it('serves health, matches a crowd exactly once, and rejects bad moves', async () => {
    const server = await startServer({
      port: 0,
      host: '127.0.0.1',
      logLevel: 'error',
      testHooks: true,
      graceMs: 400,
      flexWaitMs: 5_000,
      meteredDomain: '',
      meteredSecretKey: '',
      turnUrls: [],
      turnUsername: '',
      turnCredential: '',
    });
    running.push(server);
    const health = await fetch(`${server.url}/health`).then((response) => response.json());
    expect(health.ok).toBe(true);
    expect(health.turnMode).toBe('none');
    expect(health.playersOnline).toBe(0);

    const clients = await Promise.all(Array.from({ length: 20 }, () => connect(server.url)));
    for (const client of clients) sockets.push(client.socket);
    await Promise.all(
      clients.map(
        (client) =>
          new Promise<void>((resolve) => {
            if (client.matched.length > 0) resolve();
            else client.socket.once('matched', () => resolve());
            client.socket.emit('queue', { timeControl: '5', voice: 'voice', micLive: true });
          }),
      ),
    );
    const counts = new Map<string, number>();
    for (const client of clients) {
      const game = client.matched[0];
      expect(game).toBeTruthy();
      counts.set(game.id, (counts.get(game.id) ?? 0) + 1);
    }
    expect(counts.size).toBe(10);
    for (const count of counts.values()) expect(count).toBe(2);

    const invariants = await fetch(`${server.url}/debug/invariants`).then((response) => response.json());
    expect(invariants.ok).toBe(true);
    expect(invariants.problems).toEqual([]);

    const gameId = clients[0]?.matched[0]?.id;
    const seated = clients.filter((client) => client.matched[0]?.id === gameId);
    const white = seated.find((client) => client.matched[0]?.yourColor === 'w');
    const black = seated.find((client) => client.matched[0]?.yourColor === 'b');
    expect(white && black).toBeTruthy();
    black?.socket.emit('move', { from: 'e7', to: 'e5' });
    await waitFor(() => (black?.rejected.length ?? 0) > 0, 'reject');
    expect(black?.rejected[0]?.reason).toBe('out_of_turn');
    white?.socket.emit('move', { from: 'e2', to: 'e5' });
    await waitFor(() => (white?.rejected.length ?? 0) > 0, 'illegal');
    expect(white?.rejected.at(-1)?.reason).toBe('illegal');
    white?.socket.emit('move', { from: 'e2', to: 'e4' });
    await waitFor(() => Boolean(black?.moved.some((game) => game.fen.includes('4P3'))), 'black sees e4');
    await waitFor(() => Boolean(white?.moved.some((game) => game.fen.includes('4P3'))), 'white sees e4');

    const token = white?.session;
    white?.socket.disconnect();
    const rejoined = await connect(server.url, {
      playerId: token?.playerId,
      token: token?.token,
      nickname: token?.nickname,
    });
    sockets.push(rejoined.socket);
    await waitFor(() => rejoined.states.some((game) => game.fen.includes('4P3')), 'rejoin');
    rejoined.socket.disconnect();
    await waitFor(
      () => Boolean(black?.overs.some((game) => game.result?.reason === 'disconnect')),
      'disconnect win',
    );

    const after = await fetch(`${server.url}/debug/invariants`).then((response) => response.json());
    expect(after.ok).toBe(true);
  });

  it('treats an unknown token as a new visit after a restart', async () => {
    const first = await startServer({
      port: 0,
      host: '127.0.0.1',
      logLevel: 'error',
      graceMs: 400,
      meteredDomain: '',
      meteredSecretKey: '',
      turnUrls: [],
      turnUsername: '',
      turnCredential: '',
    });
    running.push(first);
    const client = await connect(first.url, { nickname: 'Ada' });
    sockets.push(client.socket);
    const identity = { ...client.session };
    client.socket.disconnect();
    await first.close();
    running.pop();

    const second = await startServer({
      port: 0,
      host: '127.0.0.1',
      logLevel: 'error',
      meteredDomain: '',
      meteredSecretKey: '',
      turnUrls: [],
      turnUsername: '',
      turnCredential: '',
    });
    running.push(second);
    const again = await connect(second.url, {
      playerId: identity.playerId,
      token: identity.token,
      nickname: 'Ada',
    });
    sockets.push(again.socket);
    expect(again.session.expired).toBe(true);
    expect(again.session.playerId).not.toBe(identity.playerId);
    const health = await fetch(`${second.url}/health`).then((response) => response.json());
    expect(health.ok).toBe(true);
    expect(health.playersOnline).toBe(1);
  });
});
