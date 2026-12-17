import { useEffect, useRef, useState } from 'react';
import { Board } from './Board';
import type { PieceSetId } from './pieces';
import type { Seat } from './spectator-voice';

export type SpectateGame = {
  id: string;
  timeControl: string;
  ply: number;
  fen: string;
  turn: 'w' | 'b';
  whiteName: string;
  blackName: string;
  whiteMs: number;
  blackMs: number;
  serverNow: number;
  clockRunning: boolean;
  lastMove: { from: string; to: string } | null;
  history: { san: string; color: 'w' | 'b' }[];
  inCheck: boolean;
  status: 'active' | 'finished';
  result: { winner: 'white' | 'black' | null; reason: string } | null;
  whiteVoice: 'voice' | 'listen';
  blackVoice: 'voice' | 'listen';
  spectators: number;
};

export type LiveGame = { id: string; whiteName: string; blackName: string; timeControl: string; spectators: number };

function clockText(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m + ':' + s.toString().padStart(2, '0');
}

function resultText(game: SpectateGame): string {
  if (!game.result) return 'Game over';
  if (game.result.winner === 'white') return game.whiteName + ' won';
  if (game.result.winner === 'black') return game.blackName + ' won';
  return 'Draw';
}

export function SpectateScreen(props: {
  game: SpectateGame;
  streams: Record<Seat, MediaStream>;
  bump: number;
  pieceSet: PieceSetId;
  onLeave: () => void;
}) {
  const { game } = props;
  const whiteAudio = useRef<HTMLAudioElement | null>(null);
  const blackAudio = useRef<HTMLAudioElement | null>(null);
  const [needsTap, setNeedsTap] = useState(false);
  const [, force] = useState(0);

  useEffect(() => {
    let blocked = false;
    const jobs: Promise<unknown>[] = [];
    for (const [seat, ref] of [['w', whiteAudio], ['b', blackAudio]] as const) {
      const audio = ref.current;
      const stream = props.streams[seat];
      if (!audio) continue;
      if (audio.srcObject !== stream) audio.srcObject = stream;
      // WebKit crashes if play() runs on a MediaStream that has no tracks yet.
      if (stream.getAudioTracks().length === 0) continue;
      jobs.push(audio.play().catch(() => { blocked = true; }));
    }
    void Promise.all(jobs).then(() => setNeedsTap(blocked));
  }, [props.bump, props.streams, game.id]);

  const anchor = useRef({ at: Date.now(), whiteMs: game.whiteMs, blackMs: game.blackMs });
  useEffect(() => {
    anchor.current = { at: Date.now(), whiteMs: game.whiteMs, blackMs: game.blackMs };
  }, [game.whiteMs, game.blackMs, game.ply, game.serverNow]);
  useEffect(() => {
    const id = window.setInterval(() => force((n) => n + 1), 500);
    return () => window.clearInterval(id);
  }, []);
  const elapsed = game.clockRunning && game.status === 'active' ? Date.now() - anchor.current.at : 0;
  const whiteMs = anchor.current.whiteMs - (game.turn === 'w' ? elapsed : 0);
  const blackMs = anchor.current.blackMs - (game.turn === 'b' ? elapsed : 0);

  function tapToHear() {
    for (const ref of [whiteAudio, blackAudio]) void ref.current?.play().catch(() => undefined);
    setNeedsTap(false);
  }

  const moves: string[] = [];
  for (let i = 0; i < game.history.length; i += 2) {
    const w = game.history[i]?.san ?? '';
    const b = game.history[i + 1]?.san ?? '';
    moves.push(Math.floor(i / 2) + 1 + '. ' + w + ' ' + b);
  }

  return (
    <main className="spectate" data-testid="spectate-screen">
      <div className="spectate-top">
        <button type="button" className="ghost" data-testid="spectate-leave" onClick={props.onLeave}>
          ← Back
        </button>
        <span className="spectate-badge" data-testid="spectate-badge">
          👁 Watching · {game.spectators}
        </span>
      </div>
      <div className="spectate-player" data-testid="spectate-black">
        <strong>{game.blackName}</strong>
        {game.blackVoice === 'listen' ? <span className="spectate-mic">mic off</span> : null}
        <span className="spectate-clock">{clockText(blackMs)}</span>
      </div>
      <div className="spectate-board">
        <Board
          fen={game.fen}
          orientation="w"
          yourColor="w"
          turn={game.turn}
          interactive={false}
          lastMove={game.lastMove}
          premove={[]}
          inCheck={game.inCheck}
          status="spectating"
          pieceSet={props.pieceSet}
          onMove={() => undefined}
        />
      </div>
      <div className="spectate-player" data-testid="spectate-white">
        <strong>{game.whiteName}</strong>
        {game.whiteVoice === 'listen' ? <span className="spectate-mic">mic off</span> : null}
        <span className="spectate-clock">{clockText(whiteMs)}</span>
      </div>
      {needsTap ? (
        <button type="button" className="primary" data-testid="spectate-tap-hear" onClick={tapToHear}>
          Tap to hear the players
        </button>
      ) : null}
      {game.status === 'finished' ? (
        <p className="spectate-over" data-testid="spectate-over">
          {resultText(game)}
        </p>
      ) : null}
      <p className="spectate-moves" data-testid="spectate-moves">
        {moves.length ? moves.join('   ') : 'No moves yet'}
      </p>
      <audio ref={whiteAudio} playsInline data-testid="spectate-audio-white" />
      <audio ref={blackAudio} playsInline data-testid="spectate-audio-black" />
    </main>
  );
}

export function LiveGames(props: { games: LiveGame[]; onWatch: (id: string) => void }) {
  return (
    <section className="card live-games" data-testid="live-games">
      <h2 className="live-title">🔴 Live now</h2>
      {props.games.length === 0 ? (
        <p className="hint" data-testid="live-empty">
          No public games right now. Start one and people can watch you.
        </p>
      ) : (
        <ul className="live-list">
          {props.games.map((game) => (
            <li key={game.id}>
              <button type="button" className="live-row" data-testid="live-game" onClick={() => props.onWatch(game.id)}>
                <span className="live-names">
                  {game.whiteName} <span className="live-vs">vs</span> {game.blackName}
                </span>
                <span className="live-meta">{game.spectators > 0 ? '👁 ' + game.spectators + ' · ' : ''}Watch</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
