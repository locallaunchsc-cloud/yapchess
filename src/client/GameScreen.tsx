import { useEffect, useRef, useState, type RefObject } from 'react';
import { BRAND } from '../shared/brand';
import { formatClock } from '../shared/clock-format';
import { timeControlBlurb } from '../shared/time';
import { EMOJIS, type GameView } from '../shared/types';
import type { BoardThemeId } from './board-theme';
import type { PieceSetId } from './pieces';
import { Board } from './Board';
import { MiniBoard } from './MiniBoard';
import { Piece } from './pieces';
import { Settings } from './settings';
import { copyText, lichessAnalysisUrl, reasonLabel, resultLine, siteHost } from './share';

type Floater = { id: string; emoji: string; yours: boolean };
type Premove = { from: string; to: string; promotion?: string };
type Promo = { from: string; to: string };

type Props = {
  game: GameView;
  fen: string;
  lastMove: { from: string; to: string } | null;
  premove: Premove | null;
  pendingPromo: Promo | null;
  streak: number;
  voiceLabel: string;
  needsTap: boolean;
  muted: boolean;
  opponentMuted: boolean;
  speakingYou: boolean;
  speakingOpp: boolean;
  graceUntil: number | null;
  linkDown: boolean;
  reactions: Floater[];
  soundOn: boolean;
  theme: BoardThemeId;
  pieceSet: PieceSetId;
  copied: boolean;
  remoteAudioRef: RefObject<HTMLAudioElement | null>;
  onMove: (from: string, to: string) => void;
  onPromote: (piece: 'q' | 'r' | 'b' | 'n') => void;
  onCancelPromo: () => void;
  onClearPremove: () => void;
  onMute: () => void;
  onNext: () => void;
  onResign: () => void;
  onDraw: () => void;
  onAcceptDraw: () => void;
  onDeclineDraw: () => void;
  onRematch: () => void;
  onReaction: (emoji: string) => void;
  onRetryVoice: () => void;
  onTapAudio: () => void;
  onCopyPgn: () => void;
  onDownload: () => void;
  onSound: () => void;
  onTheme: (id: BoardThemeId) => void;
  onPieceSet: (id: PieceSetId) => void;
  onReport: () => void;
  onBlock: () => void;
};

export function GameScreen(props: Props) {
  const { game } = props;
  const youWhite = game.yourColor === 'w';
  const you = {
    name: youWhite ? game.whiteName : game.blackName,
    badge: youWhite ? game.whiteBadge : game.blackBadge,
    color: game.yourColor,
    ms: youWhite ? game.whiteMs : game.blackMs,
    clockId: youWhite ? 'clock-white' : 'clock-black',
  };
  const opp = {
    name: youWhite ? game.blackName : game.whiteName,
    badge: youWhite ? game.blackBadge : game.whiteBadge,
    color: youWhite ? 'b' : 'w',
    ms: youWhite ? game.blackMs : game.whiteMs,
    clockId: youWhite ? 'clock-black' : 'clock-white',
  } as const;
  const finished = game.status === 'finished' || Boolean(game.result);
  const yourTurn = !finished && game.turn === game.yourColor;
  const youSide = youWhite ? 'white' : 'black';
  const youOffered = game.drawOffer === youSide;
  const theyOffered = game.drawOffer != null && !youOffered;
  const youRematch = youWhite ? game.rematchWhite : game.rematchBlack;
  const status = game.result?.reason ?? (game.inCheck ? 'check' : 'active');
  const rows = moveRows(game);

  return (
    <main className="table" data-testid="game">
      <audio ref={props.remoteAudioRef} className="remote-audio" data-testid="remote-audio" playsInline />
      <section className="board-column">
        <PlayerStrip
          testId="player-opp"
          speakingId="speaking-opp"
          name={opp.name}
          badge={opp.badge}
          color={opp.color}
          ms={opp.ms}
          clockId={opp.clockId}
          active={game.turn !== game.yourColor && !finished}
          running={game.clockRunning && game.turn !== game.yourColor && !finished}
          speaking={props.speakingOpp}
          muted={props.opponentMuted}
          voice={game.opponentVoice}
          tag="Stranger"
        />
        <div className="board-wrap">
          {props.linkDown ? (
            <div className="banner" data-testid="connection-banner">
              Reconnecting…
            </div>
          ) : null}
          {props.graceUntil != null ? <GraceBanner until={props.graceUntil} /> : null}
          {theyOffered ? (
            <div className="banner draw-banner">
              <span>Draw offer</span>
              <button type="button" onClick={props.onAcceptDraw}>
                Accept
              </button>
              <button type="button" onClick={props.onDeclineDraw}>
                Decline
              </button>
            </div>
          ) : null}
          <Board
            fen={props.fen}
            orientation={game.yourColor}
            yourColor={game.yourColor}
            turn={game.turn}
            interactive={!finished && !props.pendingPromo}
            lastMove={props.lastMove}
            premove={props.premove}
            inCheck={game.inCheck}
            status={status}
            pieceSet={props.pieceSet}
            onMove={props.onMove}
          />
          {props.reactions.map((item) => (
            <span key={item.id} className={item.yours ? 'floater you' : 'floater them'}>
              {item.emoji}
            </span>
          ))}
          {props.pendingPromo ? (
            <div className="promo" data-testid="promotion" role="dialog" aria-label="Choose promotion">
              <div className="promo-row">
                {(['q', 'r', 'b', 'n'] as const).map((piece) => (
                  <button key={piece} type="button" data-testid={`promo-${piece}`} onClick={() => props.onPromote(piece)}>
                    <Piece color={game.yourColor} type={piece} set={props.pieceSet} />
                  </button>
                ))}
                <button type="button" className="texty" data-testid="promo-cancel" onClick={props.onCancelPromo}>
                  Cancel
                </button>
              </div>
            </div>
          ) : null}
        </div>
        <p className="turn-label" data-testid="turn-label">
          {finished ? 'Game over' : yourTurn ? 'Your move' : 'Their move'}
          {game.inCheck && !finished ? ' · check' : ''}
          {props.streak > 0 ? ` · streak ${props.streak}` : ''}
        </p>
        {props.premove ? (
          <button type="button" className="premove" data-testid="premove-banner" onClick={props.onClearPremove}>
            Premove {props.premove.from}–{props.premove.to}
            {props.premove.promotion ? `=${props.premove.promotion.toUpperCase()}` : ''} · tap to cancel
          </button>
        ) : null}
        <PlayerStrip
          testId="player-you"
          speakingId="speaking-you"
          name={you.name}
          badge={you.badge}
          color={you.color}
          ms={you.ms}
          clockId={you.clockId}
          active={yourTurn}
          running={game.clockRunning && yourTurn}
          speaking={props.speakingYou}
          muted={props.muted}
          voice={game.yourVoice}
          tag="You"
        />
        <div className="emojis" data-testid="reactions">
          {EMOJIS.map((emoji, index) => (
            <button key={emoji} type="button" data-testid={`react-${index}`} data-emoji={emoji} onClick={() => props.onReaction(emoji)}>
              {emoji}
            </button>
          ))}
        </div>
        <div className="actions">
          <button type="button" className="primary" data-testid="btn-next" onClick={props.onNext}>
            Next stranger
          </button>
          {game.yourVoice === 'voice' ? (
            <button type="button" className="ghost" data-testid="btn-mute" aria-pressed={props.muted} onClick={props.onMute}>
              {props.muted ? 'Unmute' : 'Mute'}
            </button>
          ) : null}
          <button type="button" className="ghost" data-testid="btn-resign" onClick={props.onResign} disabled={finished}>
            Resign
          </button>
          <button type="button" className="ghost" data-testid="btn-draw" onClick={props.onDraw} disabled={finished || youOffered}>
            {youOffered ? 'Draw offered' : 'Offer draw'}
          </button>
        </div>
        {props.needsTap ? (
          <button type="button" className="primary" data-testid="tap-audio" onClick={props.onTapAudio}>
            Tap to hear them
          </button>
        ) : null}
      </section>
      <aside className="side">
        {game.roomCode ? (
          <div className="voice-card" data-testid="room-card">
            <p className="kicker">Room {game.roomCode}</p>
            <p className="hint">Rematch stays in this room. The link works until everyone leaves.</p>
            <button
              type="button"
              className="ghost"
              data-testid="copy-room"
              onClick={() => void copyText(`${window.location.origin}/?play=${game.roomCode}`)}
            >
              Copy room link
            </button>
          </div>
        ) : null}
        <div className="voice-card">
          <p className="kicker">{timeControlBlurb(game.timeControl)}</p>
          <p data-testid="voice-status">{props.voiceLabel}</p>
          {props.voiceLabel === 'Failed' ? (
            <button type="button" className="ghost" data-testid="btn-retry-voice" onClick={props.onRetryVoice}>
              Retry voice
            </button>
          ) : null}
        </div>
        <ol className="moves" data-testid="move-list">
          {rows.map((row) => (
            <li key={row.n}>
              <span>{row.n}.</span>
              <span>{row.white ?? ''}</span>
              <span>{row.black ?? ''}</span>
            </li>
          ))}
        </ol>
        {game.result ? (
          <div className="result" data-testid="game-result" data-result={game.result.reason} data-winner={game.result.winner ?? 'none'} data-reason={game.result.reason}>
            <h2>{youWon(game) ? 'You won' : game.result.winner ? 'You lost' : resultLine(game.result)}</h2>
            <p>
              {resultLine(game.result)} · {reasonLabel(game.result.reason)}
            </p>
            <aside className="share-card" data-testid="share-card">
              <p className="share-brand">{BRAND.name}</p>
              <h3>{resultLine(game.result)}</h3>
              <p>{reasonLabel(game.result.reason)}</p>
              <div className="share-sides">
                <span>
                  <i className="swatch white" /> {game.whiteName}
                </span>
                <span>
                  <i className="swatch black" /> {game.blackName}
                </span>
              </div>
              <MiniBoard fen={game.fen} pieceSet={props.pieceSet} />
              <p className="share-url">{siteHost()}</p>
            </aside>
            <div className="row wrap">
              <button type="button" data-testid="copy-pgn" data-copied={props.copied ? '1' : '0'} onClick={props.onCopyPgn}>
                {props.copied ? 'Copied' : 'Copy PGN'}
              </button>
              <a data-testid="lichess-link" href={lichessAnalysisUrl(game.fen)} target="_blank" rel="noreferrer">
                Analyze on Lichess
              </a>
              <button type="button" data-testid="download-share" onClick={props.onDownload}>
                Save image
              </button>
              <button type="button" className="primary" data-testid="btn-rematch" onClick={props.onRematch} disabled={game.opponentLeft || !game.opponentConnected}>
                {youRematch ? 'Waiting for rematch' : 'Rematch'}
              </button>
            </div>
          </div>
        ) : null}
        <div className="fine">
          <Settings
            theme={props.theme}
            pieceSet={props.pieceSet}
            soundOn={props.soundOn}
            onTheme={props.onTheme}
            onPieceSet={props.onPieceSet}
            onSound={props.onSound}
          />
          <button type="button" className="texty" data-testid="btn-report" onClick={props.onReport}>
            Report
          </button>
          <button type="button" className="texty" data-testid="btn-block" onClick={props.onBlock}>
            Block
          </button>
          <a href={BRAND.handleUrl} target="_blank" rel="noreferrer" data-testid="tiktok-link">
            {BRAND.handle}
          </a>
          <a href={BRAND.threadsUrl} target="_blank" rel="noreferrer" data-testid="threads-link">
            {BRAND.threadsLabel}
          </a>
          <a href={BRAND.bookUrl} target="_blank" rel="noreferrer" data-testid="book-link">
            {BRAND.bookTitle}
          </a>
        </div>
      </aside>
    </main>
  );
}

function youWon(game: GameView): boolean {
  if (!game.result?.winner) return false;
  return (game.result.winner === 'white' && game.yourColor === 'w') || (game.result.winner === 'black' && game.yourColor === 'b');
}

function moveRows(game: GameView): { n: number; white?: string; black?: string }[] {
  const rows: { n: number; white?: string; black?: string }[] = [];
  game.history.forEach((move, index) => {
    const slot = Math.floor(index / 2);
    const row = rows[slot] ?? { n: slot + 1 };
    if (move.color === 'w') row.white = move.san;
    else row.black = move.san;
    rows[slot] = row;
  });
  return rows;
}

function PlayerStrip(props: {
  testId: string;
  speakingId: string;
  name: string;
  badge: string;
  color: 'w' | 'b';
  ms: number;
  clockId: string;
  active: boolean;
  running: boolean;
  speaking: boolean;
  muted: boolean;
  voice: 'voice' | 'listen';
  tag: string;
}) {
  return (
    <div className={props.speaking ? 'player speaking' : 'player'} data-testid={props.testId} data-color={props.color}>
      <span className={props.color === 'w' ? 'avatar white' : 'avatar black'} aria-hidden="true" />
      <div className="who">
        <strong>
          {props.badge ? <span className="name-badge">{props.badge}</span> : null}
          {props.name}
        </strong>
        <span>
          {props.tag}
          {props.voice === 'listen' ? ' · listen only' : ''}
          {props.muted ? ' · muted' : ''}
        </span>
      </div>
      <span data-testid={props.speakingId} data-speaking={props.speaking ? '1' : '0'} className="sr">
        {props.speaking ? 'speaking' : 'quiet'}
      </span>
      <Clock testId={props.clockId} ms={props.ms} running={props.running} active={props.active} />
    </div>
  );
}

function Clock({ testId, ms, running, active }: { testId: string; ms: number; running: boolean; active: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const base = useRef({ key: '', ms, at: performance.now() });
  const key = `${ms}:${running}`;
  if (base.current.key !== key) base.current = { key, ms, at: performance.now() };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const paint = () => {
      const shown = running ? Math.max(0, base.current.ms - (performance.now() - base.current.at)) : ms;
      const text = formatClock(shown);
      if (el.textContent !== text) el.textContent = text;
      const low = shown < 20_000;
      const nextClass = low ? 'clock low' : active ? 'clock live' : 'clock';
      if (el.className !== nextClass) el.className = nextClass;
      if (running) frame = requestAnimationFrame(paint);
    };
    paint();
    return () => cancelAnimationFrame(frame);
  }, [ms, running, active]);
  const low = ms < 20_000;
  return (
    <span ref={ref} data-testid={testId} data-active={active ? '1' : '0'} className={low ? 'clock low' : active ? 'clock live' : 'clock'}>
      {formatClock(ms)}
    </span>
  );
}

function GraceBanner({ until }: { until: number }) {
  const [left, setLeft] = useState(() => Math.max(0, until - Date.now()));
  useEffect(() => {
    const id = window.setInterval(() => setLeft(Math.max(0, until - Date.now())), 200);
    return () => window.clearInterval(id);
  }, [until]);
  return (
    <div className="banner" data-testid="disconnect-banner">
      They dropped. Holding the board for {Math.ceil(left / 1000)}s.
    </div>
  );
}
