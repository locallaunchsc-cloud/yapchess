import { Chess } from 'chess.js';
import { io, type Socket } from 'socket.io-client';
import { startServer } from '../src/server/create-server';

type Color = 'w' | 'b';
type View = {
  fen: string;
  turn: Color;
  yourColor: Color;
  status: string;
  result: unknown;
};

const BOTS = 36;
const stopped = { current: false };
let rejected = 0;

class Bot {
  color: Color | null = null;
  fen = '';
  turn: Color = 'w';
  active = false;
  games = 0;
  private serial = 0;
  private skipping = false;
  private queuedOnce = false;

  constructor(
    private readonly socket: Socket,
    nickname: string,
    timeControl: string,
  ) {
    socket.on('connect', () => socket.emit('hello', { nickname }));
    socket.on('session', () => {
      if (stopped.current || this.queuedOnce) return;
      this.queuedOnce = true;
      socket.emit('queue', { timeControl, voice: 'voice', micLive: true });
    });
    socket.on('matched', (payload: { game: View }) => {
      this.skipping = false;
      this.see(payload.game);
    });
    socket.on('state', (payload: { game: View }) => this.see(payload.game));
    socket.on('moved', (payload: { game: View }) => this.see(payload.game));
    socket.on('game_over', (payload: { game: View }) => {
      this.games += 1;
      this.serial += 1;
      this.active = false;
      this.fen = payload.game.fen;
      const already = this.skipping;
      this.skipping = false;
      if (!stopped.current && !already && this.games < 2 && Math.random() < 0.4) {
        this.skipping = true;
        socket.emit('next');
      }
    });
    socket.on('move_rejected', () => {
      rejected += 1;
      this.serial += 1;
    });
    socket.on('queued', () => {
      this.serial += 1;
      this.active = false;
    });
  }

  private see(game: View) {
    this.color = game.yourColor;
    this.fen = game.fen;
    this.turn = game.turn;
    this.active = game.status === 'active' && !game.result;
    this.serial += 1;
    const token = this.serial;
    if (!this.active || this.turn !== this.color || this.skipping) return;
    const wait = 8 + Math.random() * 30;
    setTimeout(() => {
      if (token !== this.serial) return;
      this.act();
    }, wait);
  }

  private act() {
    if (stopped.current || !this.active || this.turn !== this.color || this.skipping) return;
    if (Math.random() < 0.05) {
      this.skipping = true;
      this.active = false;
      this.serial += 1;
      this.socket.emit('next');
      return;
    }
    let moves;
    try {
      moves = new Chess(this.fen).moves({ verbose: true });
    } catch {
      return;
    }
    if (moves.length === 0) return;
    const move = moves[Math.floor(Math.random() * moves.length)];
    if (!move) return;
    this.serial += 1;
    this.socket.emit('move', { from: move.from, to: move.to, promotion: move.promotion });
    if (Math.random() < 0.02) this.socket.emit('reaction', { emoji: '🔥' });
  }
}

async function main() {
  const server = await startServer({
    port: 0,
    testHooks: true,
    graceMs: 2_000,
    flexWaitMs: 400,
    logLevel: 'error',
    maxPerIp: 200,
    skipLimit: 20,
    meteredDomain: '',
    meteredSecretKey: '',
    turnUrls: [],
    turnUsername: '',
    turnCredential: '',
  });
  const bots: Bot[] = [];
  const sockets: Socket[] = [];
  const controls = ['1', '3', '5', '10'];
  for (let index = 0; index < BOTS; index += 1) {
    const socket = io(server.url, { transports: ['websocket'] });
    sockets.push(socket);
    bots.push(new Bot(socket, `Load${index}`, controls[index % controls.length] ?? '1'));
  }

  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    await wait(400);
    const health = await fetch(`${server.url}/health`).then((response) => response.json());
    if (health.gamesInProgress >= 8 && health.playersOnline >= BOTS - 2) break;
  }
  await wait(5_000);
  stopped.current = true;

  const report = await fetch(`${server.url}/debug/invariants`).then((response) => response.json());
  const summary = {
    bots: BOTS,
    playersOnline: report.playersOnline,
    gamesInProgress: report.gamesInProgress,
    queue: report.queue,
    movesAccepted: report.metrics?.movesAccepted ?? 0,
    movesRejected: report.metrics?.movesRejected ?? rejected,
    matches: report.metrics?.matches ?? 0,
    skips: report.metrics?.skips ?? 0,
    problems: report.problems ?? [],
    clientRejects: rejected,
    gamesFinished: bots.reduce((sum, bot) => sum + bot.games, 0),
  };
  console.log(JSON.stringify(summary, null, 2));

  for (const socket of sockets) {
    socket.io.reconnection(false);
    socket.disconnect();
  }
  await Promise.race([server.close(), wait(1_000)]);

  const failed =
    summary.problems.length > 0 ||
    summary.movesRejected > 0 ||
    summary.clientRejects > 0 ||
    summary.matches < 12 ||
    summary.movesAccepted < 20;
  process.exit(failed ? 1 : 0);
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exit(1);
});
