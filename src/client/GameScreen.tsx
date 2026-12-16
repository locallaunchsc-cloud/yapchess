import { useEffect, useRef, useState, type RefObject } from 'react';
import { BRAND } from '../shared/brand';
import { hasMessageKey, t, type MessageKey } from '../shared/i18n';
import { formatClock } from '../shared/clock-format';
import { hasPlus } from '../shared/plus';
import { timeControlBlurb } from '../shared/time';
import { EMOJIS, type GameView } from '../shared/types';
import type { BoardThemeId } from './board-theme';
import type { PieceSetId } from './pieces';
import { Board } from './Board';
import { ClipDock } from './ClipDock';
import { useT } from './i18n';
import { OpponentMicSlot } from './MicBanner';
import { MicRestore } from './gates';
import type { MicBlock } from './mic';
import { clipIntroFresh, downloadClip, markClipIntroSeen, shareClip } from './clips';
import { MiniBoard } from './MiniBoard';
import { Piece } from './pieces';
import { useReview } from './review-session';
import { Settings } from './settings';
import { copyText, lichessAnalysisUrl, reasonLabel, resultLine, siteHost } from './share';
import { useClipRecorder } from './use-clips';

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
  muteLeft: number | null;
  restoreSeconds: number | null;
  restoreBlock: MicBlock | null;
  onRestoreMic: () => void;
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
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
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
  onClips: (on: boolean) => void;
  onFeature: (feature: 'clips' | 'review') => void;
  /** `null` is unlimited. */
  freeClipsLeft: number | null;
  onFreeClip: () => void;
  entitled: boolean;
  onPlus: (reason: MessageKey) => void;
};

export function GameScreen(props: Props) {
  const tr = useT();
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
  const review = useReview(game.id, game.history);
  const entitled = hasPlus('clips', props.entitled);
  const freeLeft = entitled ? null : props.freeClipsLeft;
  const [clipsOn, setClipsOn] = useState(game.yourClips);
  const [intro, setIntro] = useState(clipIntroFresh);
  const [confirm, setConfirm] = useState<{ message: MessageKey; file: { blob: Blob; mime: string; ext: string } | null; actions: boolean; count: boolean } | null>(null);
  const confirmNeedsCount = useRef(false);
  useEffect(() => {
    setClipsOn(game.yourClips);
    setConfirm(null);
  }, [game.id]);
  useEffect(() => {
    if (game.yourClips) setClipsOn(true);
  }, [game.yourClips]);
  const clips = useClipRecorder(clipsOn && (entitled || (freeLeft ?? 0) > 0), {
    local: props.localStream,
    remote: props.remoteStream,
    fen: review.view?.fen ?? props.fen,
    lastMove: review.view?.lastMove ?? props.lastMove,
    theme: props.theme,
  });
  const yourTurn = !finished && game.turn === game.yourColor;
  const youSide = youWhite ? 'white' : 'black';
  const youOffered = game.drawOffer === youSide;
  const theyOffered = game.drawOffer != null && !youOffered;
  const youRematch = youWhite ? game.rematchWhite : game.rematchBlack;
  const status = game.result?.reason ?? (game.inCheck ? 'check' : 'active');
  const rows = moveRows(game);

  function dismissIntro() {
    markClipIntroSeen();
    setIntro(false);
  }

  function spendFreeClip(file: { blob: Blob; mime: string; ext: string } | null) {
    if (!file || entitled || !confirmNeedsCount.current) return file;
    confirmNeedsCount.current = false;
    props.onFreeClip();
    return file;
  }

  async function onClipIt() {
    dismissIntro();
    if (!entitled && (freeLeft ?? 0) <= 0) {
      props.onPlus('plus.clips');
      return;
    }
    if (!clips.capability.ok) {
      setConfirm({ message: clips.capability.reason, file: null, actions: false, count: false });
      return;
    }
    const justArmed = !clipsOn;
    if (justArmed) {
      setClipsOn(true);
      props.onClips(true);
      props.onFeature('clips');
    }
    if (!entitled) confirmNeedsCount.current = true;
    setConfirm({ message: 'clip.saving', file: null, actions: true, count: !entitled });
    if (justArmed) await new Promise((resolve) => window.setTimeout(resolve, 900));
    const file = await clips.capture();
    if (file) {
      setConfirm({ message: 'clip.ready', file, actions: true, count: false });
      spendFreeClip(file);
      return;
    }
    setConfirm({
      message: 'clip.armed',
      file: null,
      actions: true,
      count: !entitled && confirmNeedsCount.current,
    });
  }

  async function currentFile() {
    if (confirm?.file) return confirm.file;
    return clips.capture();
  }

  async function onDownload() {
    const file = spendFreeClip(await currentFile());
    if (!file) {
      setConfirm({ message: 'clip.bufferDownload', file: null, actions: true, count: confirmNeedsCount.current });
      return;
    }
    downloadClip([file.blob], file.mime, file.ext);
    setConfirm({ message: 'clip.ready', file, actions: true, count: false });
  }

  async function onShare() {
    const file = spendFreeClip(await currentFile());
    if (!file) {
      setConfirm({ message: 'clip.bufferShare', file: null, actions: true, count: confirmNeedsCount.current });
      return;
    }
    await shareClip(file.blob, file.mime, file.ext);
    setConfirm({ message: 'clip.ready', file, actions: true, count: false });
  }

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
          tag={tr('game.stranger')}
        />
        <OpponentMicSlot />
        {props.restoreSeconds != null ? (
          <MicRestore seconds={props.restoreSeconds} block={props.restoreBlock} onAllow={props.onRestoreMic} />
        ) : null}
        <div className="board-wrap">
          {props.linkDown ? (
            <div className="banner" data-testid="connection-banner">
              {tr('game.reconnecting')}
            </div>
          ) : null}
          {props.graceUntil != null ? <GraceBanner until={props.graceUntil} /> : null}
          {theyOffered ? (
            <div className="banner draw-banner">
              <span>{tr('game.drawOffer')}</span>
              <button type="button" onClick={props.onAcceptDraw}>
                {tr('game.accept')}
              </button>
              <button type="button" onClick={props.onDeclineDraw}>
                {tr('game.decline')}
              </button>
            </div>
          ) : null}
          <div className="board-stage">
            {review.view ? (
              <div className="eval-bar" data-testid="eval-bar" data-cp={review.view.evalLabel} title={review.view.evalLabel === 'No engine' ? tr('review.noEngine') : review.view.evalLabel}>
                <i style={{ height: `${review.view.share}%` }} />
                <span>{review.view.evalLabel === 'No engine' ? tr('review.noEngine') : review.view.evalLabel}</span>
              </div>
            ) : null}
            <Board
              fen={review.view?.fen ?? props.fen}
              orientation={game.yourColor}
              yourColor={game.yourColor}
              turn={review.view?.turn ?? game.turn}
              interactive={!finished && !props.pendingPromo && !review.open}
              lastMove={review.view?.lastMove ?? props.lastMove}
              premove={review.open ? null : props.premove}
              inCheck={review.open ? false : game.inCheck}
              status={status}
              pieceSet={props.pieceSet}
              coach={review.view?.coach ?? null}
              onMove={props.onMove}
            />
          </div>
          {props.reactions.map((item) => (
            <span key={item.id} className={item.yours ? 'floater you' : 'floater them'}>
              {item.emoji}
            </span>
          ))}
          {props.pendingPromo ? (
            <div className="promo" data-testid="promotion" role="dialog" aria-label={tr('game.promoTitle')}>
              <div className="promo-row">
                {(['q', 'r', 'b', 'n'] as const).map((piece) => (
                  <button key={piece} type="button" data-testid={`promo-${piece}`} onClick={() => props.onPromote(piece)}>
                    <Piece color={game.yourColor} type={piece} set={props.pieceSet} />
                  </button>
                ))}
                <button type="button" className="texty" data-testid="promo-cancel" onClick={props.onCancelPromo}>
                  {tr('game.cancel')}
                </button>
              </div>
            </div>
          ) : null}
        </div>
        <ClipDock
          intro={intro}
          clipsOn={clipsOn || game.yourClips}
          opponentOnly={game.opponentClips && !clipsOn && !game.yourClips}
          freeLeft={freeLeft}
          confirm={confirm}
          onClip={() => void onClipIt()}
          onDismissIntro={dismissIntro}
          onDownload={() => void onDownload()}
          onShare={() => void onShare()}
          onCloseConfirm={() => setConfirm(null)}
        />
        {review.view?.san ? (
          <p className="turn-label" data-testid="review-label" data-label={review.view.label ?? ''}>
            {review.view.san}
            {review.view.label ? ` · ${tr(`review.${review.view.label}` as MessageKey)}` : ''}
            {review.view.busy ? tr('game.thinking') : ''}
          </p>
        ) : null}
        <p className="turn-label" data-testid="turn-label">
          {finished ? tr('game.over') : yourTurn ? tr('game.yourMove') : tr('game.theirMove')}
          {game.inCheck && !finished ? tr('game.check') : ''}
          {props.streak > 0 ? tr('game.streak', { n: props.streak }) : ''}
        </p>
        {props.premove ? (
          <button type="button" className="premove" data-testid="premove-banner" onClick={props.onClearPremove}>
            {tr('game.premove', {
              from: props.premove.from,
              to: props.premove.to,
              promo: props.premove.promotion ? `=${props.premove.promotion.toUpperCase()}` : '',
            })}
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
          tag={tr('game.you')}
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
            {tr('game.next')}
          </button>
          <button type="button" className="ghost" data-testid="btn-mute" aria-pressed={props.muted} onClick={props.onMute}>
            {props.muteLeft != null ? (
              <span data-testid="mute-countdown">{tr('mic.muteCountdown', { seconds: props.muteLeft })}</span>
            ) : (
              tr('game.mute')
            )}
          </button>
          <button type="button" className="ghost" data-testid="btn-resign" onClick={props.onResign} disabled={finished}>
            {tr('game.resign')}
          </button>
          <button type="button" className="ghost" data-testid="btn-draw" onClick={props.onDraw} disabled={finished || youOffered}>
            {youOffered ? tr('game.drawOffered') : tr('game.offerDraw')}
          </button>
        </div>
        {clips.error ? <p className="hint">{hasMessageKey(clips.error) ? tr(clips.error) : clips.error}</p> : null}
        {props.needsTap ? (
          <button type="button" className="primary" data-testid="tap-audio" onClick={props.onTapAudio}>
            {tr('game.tapHear')}
          </button>
        ) : null}
      </section>
      <aside className="side">
        {game.roomCode ? (
          <div className="voice-card" data-testid="room-card">
            <p className="kicker">{tr('game.room', { code: game.roomCode })}</p>
            <p className="hint">{tr('game.roomHint')}</p>
            <button
              type="button"
              className="ghost"
              data-testid="copy-room"
              onClick={() => void copyText(`${window.location.origin}/?play=${game.roomCode}`)}
            >
              {tr('game.copyRoom')}
            </button>
          </div>
        ) : null}
        <div className="voice-card">
          <p className="kicker">{timeControlBlurb(game.timeControl)}</p>
          <p data-testid="voice-status">{hasMessageKey(props.voiceLabel) ? tr(props.voiceLabel) : props.voiceLabel}</p>
          {props.voiceLabel === 'voice.failed' ? (
            <button type="button" className="ghost" data-testid="btn-retry-voice" onClick={props.onRetryVoice}>
              {tr('voice.retry')}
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
            <h2>{youWon(game) ? tr('game.youWon') : game.result.winner ? tr('game.youLost') : resultLine(game.result)}</h2>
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
                {props.copied ? tr('game.copied') : tr('game.copyPgn')}
              </button>
              <a data-testid="lichess-link" href={lichessAnalysisUrl(game.fen)} target="_blank" rel="noreferrer">
                {tr('game.lichess')}
              </a>
              <button
                type="button"
                data-testid="btn-review"
                aria-pressed={review.open}
                onClick={() => {
                  if (!hasPlus('review', props.entitled)) {
                    props.onPlus('plus.review');
                    return;
                  }
                  const next = !review.open;
                  review.setOpen(next);
                  if (next) props.onFeature('review');
                }}
              >
                {review.open ? tr('game.closeReview') : tr('game.review')}
              </button>
              <button type="button" data-testid="download-share" onClick={props.onDownload}>
                {tr('game.saveImage')}
              </button>
              <button type="button" className="primary" data-testid="btn-rematch" onClick={props.onRematch} disabled={game.opponentLeft || !game.opponentConnected}>
                {youRematch ? tr('game.rematchWait') : tr('game.rematch')}
              </button>
            </div>
            {review.open ? (
              <div className="row wrap" data-testid="review-controls">
                <button type="button" data-testid="review-first" onClick={() => review.setIndex(0)}>
                  {tr('game.reviewStart')}
                </button>
                <button type="button" data-testid="review-prev" onClick={() => review.setIndex(review.index - 1)}>
                  {tr('game.reviewBack')}
                </button>
                <button type="button" data-testid="review-next" onClick={() => review.setIndex(review.index + 1)}>
                  {tr('game.reviewForward')}
                </button>
                <button type="button" data-testid="review-last" onClick={() => review.setIndex(review.count - 1)}>
                  {tr('game.reviewEnd')}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="fine">
          <Settings
            theme={props.theme}
            pieceSet={props.pieceSet}
            soundOn={props.soundOn}
            entitled={props.entitled}
            onTheme={props.onTheme}
            onPieceSet={props.onPieceSet}
            onSound={props.onSound}
            onLocked={() => props.onPlus('plus.flair')}
          />
          <button type="button" className="texty" data-testid="btn-report" onClick={props.onReport}>
            {tr('game.report')}
          </button>
          <button type="button" className="texty" data-testid="btn-block" onClick={props.onBlock}>
            {tr('game.block')}
          </button>
          <a href={BRAND.handleUrl} target="_blank" rel="noreferrer" data-testid="tiktok-link">
            {tr('footer.tiktok')}
          </a>
          <a href={BRAND.threadsUrl} target="_blank" rel="noreferrer" data-testid="threads-link">
            {tr('footer.threads')}
          </a>
          <a href={BRAND.bookUrl} target="_blank" rel="noreferrer" data-testid="book-link">
            {tr('footer.book')}
          </a>
          <a href={BRAND.pieceCreditUrl} target="_blank" rel="noreferrer" className="piece-credit" data-testid="piece-credit">
            {tr('footer.pieces')}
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
          {props.voice === 'listen' ? t('game.listenOnly') : ''}
          {props.muted ? t('game.muted') : ''}
        </span>
      </div>
      <span data-testid={props.speakingId} data-speaking={props.speaking ? '1' : '0'} className="sr">
        {props.speaking ? t('game.speaking') : t('game.quiet')}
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
      {t('game.dropped', { seconds: Math.ceil(left / 1000) })}
    </div>
  );
}
