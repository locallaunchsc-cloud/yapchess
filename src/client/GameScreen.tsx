import { lazy, Suspense, useEffect, useRef, useState, type RefObject } from 'react';
import { BRAND } from '../shared/brand';
import { hasMessageKey, t, type MessageKey } from '../shared/i18n';
import { formatClock } from '../shared/clock-format';
import { hasPlus } from '../shared/plus';
import { timeControlBlurb } from '../shared/time';
import { EMOJIS, type GameView } from '../shared/types';
import type { BoardThemeId } from './board-theme';
import { premoveChainLabel } from '../shared/premove';
import type { PieceSetId } from './pieces';
import { homeDecision } from '../shared/home';
import { RankBadge, PlusMark, FoundingTag, SupporterChip } from './RankBadge';
import { decodePlusStyle } from '../shared/plus';
import { WinProgressBar } from './WinProgress';
import { freshLowTime, nextLowTime } from '../shared/low-time';
import { Board } from './Board';
import { HomeBar, HomeButton } from './HomeBar';
import { useT } from './i18n';
import { playCue } from './sfx';
import { MicBannerSlot, OpponentMicSlot } from './MicBanner';
import { MiniBoard } from './MiniBoard';
import { Piece } from './pieces';
import type { ReviewFrame } from './review-session';
import { Settings } from './settings';
import { copyText, lichessAnalysisUrl, reasonLabel, resultLine, siteHost } from './share';

const ClipsPanel = lazy(() => import('./clips-panel').then((mod) => ({ default: mod.ClipsPanel })));
const ReviewPanel = lazy(() => import('./review-panel').then((mod) => ({ default: mod.ReviewPanel })));

type Floater = { id: string; emoji: string; yours: boolean };
type Premove = { from: string; to: string; promotion?: string };
type Promo = { from: string; to: string };

type Props = {
  spectators?: number;
  game: GameView;
  fen: string;
  lastMove: { from: string; to: string } | null;
  premove: readonly Premove[];
  pendingPromo: Promo | null;
  streak: number;
  wins?: number;
  winResult?: { gameId: string; wins: number; before: number; won: boolean } | null;
  founder?: boolean;
  clipMark?: string;
  plusSupporter?: boolean;
  onClipSaved?: () => void;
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
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  remoteAudioRef: RefObject<HTMLAudioElement | null>;
  onMove: (from: string, to: string) => void;
  onPromote: (piece: 'q' | 'r' | 'b' | 'n') => void;
  onCancelPromo: () => void;
  onClearPremove: () => void;
  onMute: () => void;
  onNext: () => void;
  onHome: () => void;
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
  canAddFriend: boolean;
  onAddFriend: () => void;
};

export function GameScreen(props: Props) {
  const tr = useT();
  const { game } = props;
  const youWhite = game.yourColor === 'w';
  const you = {
    name: youWhite ? game.whiteName : game.blackName,
    badge: youWhite ? game.whiteBadge : game.blackBadge,
    rank: (youWhite ? game.whiteRank : game.blackRank) || (props.founder ? 'SHGM' : ''),
    plus: youWhite ? game.whitePlus : game.blackPlus,
    founding: youWhite ? game.whiteFounding : game.blackFounding,
    style: decodePlusStyle(youWhite ? game.whiteStyle : game.blackStyle),
    color: game.yourColor,
    ms: youWhite ? game.whiteMs : game.blackMs,
    clockId: youWhite ? 'clock-white' : 'clock-black',
  };
  const opp = {
    name: youWhite ? game.blackName : game.whiteName,
    badge: youWhite ? game.blackBadge : game.whiteBadge,
    rank: youWhite ? game.blackRank : game.whiteRank,
    plus: youWhite ? game.blackPlus : game.whitePlus,
    founding: youWhite ? game.blackFounding : game.whiteFounding,
    style: decodePlusStyle(youWhite ? game.blackStyle : game.whiteStyle),
    color: youWhite ? 'b' : 'w',
    ms: youWhite ? game.blackMs : game.whiteMs,
    clockId: youWhite ? 'clock-black' : 'clock-white',
  } as const;
  const finished = game.status === 'finished' || Boolean(game.result);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewView, setReviewView] = useState<ReviewFrame | null>(null);
  const entitled = hasPlus('clips', props.entitled) || props.founder === true;
  const freeLeft = entitled ? null : props.freeClipsLeft;
  const [homeArmed, setHomeArmed] = useState(false);
  useEffect(() => {
    setReviewOpen(false);
    setReviewView(null);
    setHomeArmed(false);
  }, [game.id, finished]);
  useEffect(() => {
    if (!homeArmed) return;
    const id = window.setTimeout(() => setHomeArmed(false), 4000);
    return () => window.clearTimeout(id);
  }, [homeArmed]);
  const pressHome = () => {
    const decision = homeDecision({ live: !finished, armed: homeArmed });
    setHomeArmed(decision.armed);
    if (decision.leave) props.onHome();
  };
  const yourTurn = !finished && game.turn === game.yourColor;
  const youSide = youWhite ? 'white' : 'black';
  const youOffered = game.drawOffer === youSide;
  const theyOffered = game.drawOffer != null && !youOffered;
  const youRematch = youWhite ? game.rematchWhite : game.rematchBlack;
  const status = game.result?.reason ?? (game.inCheck ? 'check' : 'active');
  const rows = moveRows(game);
  // Both players see the Plus frames: yours wins if you picked one, otherwise the opponent's.
  const boardFrame = you.style.frame || opp.style.frame;

  return (
    <main className="table" data-testid="game" data-voice={props.voiceLabel}>
      <audio ref={props.remoteAudioRef} className="remote-audio" data-testid="remote-audio" playsInline />
      <section className="board-column">
        <HomeBar armed={homeArmed} onHome={pressHome} />
        <PlayerStrip
          testId="player-opp"
          speakingId="speaking-opp"
          name={opp.name}
          badge={opp.badge}
          rank={opp.rank}
          plus={opp.plus}
          founding={opp.founding}
          nameColor={opp.style.color}
          supporter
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
        {props.spectators ? (
          <p className="spectator-count" data-testid="spectator-count">
            👁 {props.spectators} watching
          </p>
        ) : null}
        <MicBannerSlot />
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
          <div className={boardFrame ? 'board-stage plus-frame frame-' + boardFrame : 'board-stage'} data-plus-frame={boardFrame || undefined}>
            {reviewView ? (
              <div className="eval-bar" data-testid="eval-bar" data-cp={reviewView.evalLabel} title={reviewView.evalLabel === 'No engine' ? tr('review.noEngine') : reviewView.evalLabel}>
                <i style={{ height: `${reviewView.share}%` }} />
                <span>{reviewView.evalLabel === 'No engine' ? tr('review.noEngine') : reviewView.evalLabel}</span>
              </div>
            ) : null}
            <Board
              fen={reviewView?.fen ?? props.fen}
              orientation={game.yourColor}
              yourColor={game.yourColor}
              turn={reviewView?.turn ?? game.turn}
              interactive={!finished && !props.pendingPromo && !reviewOpen}
              lastMove={reviewView?.lastMove ?? props.lastMove}
              premove={reviewOpen ? [] : props.premove}
              inCheck={reviewOpen ? false : game.inCheck}
              status={status}
              pieceSet={props.pieceSet}
              coach={reviewView?.coach ?? null}
              onMove={props.onMove}
              onCancelPremove={props.onClearPremove}
            />
          </div>
          {props.premove.length > 0 ? (
            <button type="button" className="premove" data-testid="premove-banner" aria-live="polite" onClick={props.onClearPremove}>
              {props.premove.length > 1
                ? tr('game.premoves', { count: props.premove.length, chain: premoveChainLabel(props.premove) })
                : tr('game.premove', {
                    from: props.premove[0].from,
                    to: props.premove[0].to,
                    promo: props.premove[0].promotion ? `=${props.premove[0].promotion.toUpperCase()}` : '',
                  })}
            </button>
          ) : null}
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
        {reviewView?.san ? (
          <p className="turn-label" data-testid="review-label" data-label={reviewView.label ?? ''}>
            {reviewView.san}
            {reviewView.label ? ` · ${tr(`review.${reviewView.label}` as MessageKey)}` : ''}
            {reviewView.busy ? tr('game.thinking') : ''}
          </p>
        ) : null}
        <p className="turn-label" data-testid="turn-label">
          {finished ? tr('game.over') : yourTurn ? tr('game.yourMove') : tr('game.theirMove')}
          {game.inCheck && !finished ? tr('game.check') : ''}
          {props.streak > 0 ? tr('game.streak', { n: props.streak }) : ''}
        </p>
        <PlayerStrip
          testId="player-you"
          speakingId="speaking-you"
          name={you.name}
          badge={you.badge}
          rank={you.rank}
          plus={you.plus}
          founding={you.founding}
          nameColor={you.style.color}
          supporter={you.plus === true && props.plusSupporter !== false}
          color={you.color}
          ms={you.ms}
          clockId={you.clockId}
          active={yourTurn}
          running={game.clockRunning && yourTurn}
          warn
          initialMs={game.initialMs}
          gameId={game.id}
          over={finished}
          speaking={props.speakingYou}
          muted={props.muted}
          voice={game.yourVoice}
          tag={tr('game.you')}
        />
        {props.needsTap ? (
          <button type="button" className="primary" data-testid="tap-audio" onClick={props.onTapAudio}>
            {tr('game.tapHear')}
          </button>
        ) : null}
      </section>
      <aside className="side">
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
          {finished ? <HomeButton testId="btn-home-actions" onHome={props.onHome} /> : null}
          {game.yourVoice === 'voice' ? (
            <button type="button" className="ghost" data-testid="btn-mute" aria-pressed={props.muted} onClick={props.onMute}>
              {props.muted ? tr('game.unmute') : tr('game.mute')}
            </button>
          ) : null}
          <button type="button" className="ghost" data-testid="btn-resign" onClick={props.onResign} disabled={finished}>
            {tr('game.resign')}
          </button>
          <button type="button" className="ghost" data-testid="btn-draw" onClick={props.onDraw} disabled={finished || youOffered}>
            {youOffered ? tr('game.drawOffered') : tr('game.offerDraw')}
          </button>
          {props.canAddFriend ? (
            <button type="button" className="ghost" data-testid="add-friend" onClick={props.onAddFriend}>
              {tr('game.addFriend')}
            </button>
          ) : null}
        </div>
        <Suspense fallback={null}>
          <ClipsPanel
            gameId={game.id}
            yourClips={game.yourClips}
            opponentClips={game.opponentClips}
            entitled={entitled}
            freeLeft={freeLeft}
            fen={reviewView?.fen ?? props.fen}
            lastMove={reviewView?.lastMove ?? props.lastMove}
            theme={props.theme}
            whiteName={game.whiteName}
            blackName={game.blackName}
            pieceSet={props.pieceSet}
            clipMark={props.clipMark}
            supporter={props.plusSupporter === true}
            whiteRank={game.whiteRank || (youWhite && props.founder ? 'SHGM' : '')}
            blackRank={game.blackRank || (!youWhite && props.founder ? 'SHGM' : '')}
            localStream={props.localStream}
            remoteStream={props.remoteStream}
            onClips={props.onClips}
            onFeature={props.onFeature}
            onFreeClip={props.onFreeClip}
            onClipSaved={props.onClipSaved}
            onPlus={props.onPlus}
          />
        </Suspense>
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
            {game.result.reason !== 'abandoned' ? (
              <WinProgressBar
                wins={props.winResult?.gameId === game.id ? props.winResult.wins : (props.wins ?? 0)}
                before={props.winResult?.gameId === game.id ? props.winResult.before : (props.wins ?? 0)}
                founder={props.founder}
              />
            ) : null}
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
                aria-pressed={reviewOpen}
                onClick={() => {
                  if (!hasPlus('review', props.entitled)) {
                    props.onPlus('plus.review');
                    return;
                  }
                  const next = !reviewOpen;
                  setReviewOpen(next);
                  if (!next) setReviewView(null);
                  if (next) props.onFeature('review');
                }}
              >
                {reviewOpen ? tr('game.closeReview') : tr('game.review')}
              </button>
              <button type="button" data-testid="download-share" onClick={props.onDownload}>
                {tr('game.saveImage')}
              </button>
              <button type="button" className="primary" data-testid="btn-rematch" onClick={props.onRematch} disabled={game.opponentLeft || !game.opponentConnected}>
                {youRematch ? tr('game.rematchWait') : tr('game.rematch')}
              </button>
              <HomeButton testId="btn-home-result" onHome={props.onHome} />
            </div>
            {reviewOpen ? (
              <Suspense fallback={null}>
                <ReviewPanel gameId={game.id} history={game.history} onView={setReviewView} />
              </Suspense>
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

/** First letter of a player's name, for the avatar in the optional layouts. Hidden in Classic. */
function avatarInitial(name: string): string {
  const letter = [...name.trim()].find((ch) => /[\p{L}\p{N}]/u.test(ch));
  return letter ? letter.toLocaleUpperCase() : '';
}

/**
 * Voice state line used only by the optional layouts (hidden in Classic).
 * Shows the real state: talking, muted, or listen only. Adds nothing when idle.
 */
function LayoutVoice(props: { speaking: boolean; muted: boolean; listen: boolean; opp: boolean }) {
  const tr = useT();
  const state = props.speaking ? 'talking' : props.muted ? 'muted' : props.listen ? 'listen' : 'idle';
  const label = props.speaking
    ? tr('game.speaking')
    : props.muted
      ? tr('game.muted').replace(/^\s*·\s*/, '')
      : props.listen
        ? tr('game.listenOnly').replace(/^\s*·\s*/, '')
        : '';
  return (
    <span className="layout-voice" data-state={state} aria-hidden="true">
      {props.opp ? <span className="layout-across">{tr('layout.across')}</span> : null}
      <span className="voice-wave">
        <i />
        <i />
        <i />
        <i />
        <i />
      </span>
      {label ? <span className="layout-voice-label">{label}</span> : null}
    </span>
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
  rank?: string;
  plus?: boolean;
  founding?: boolean;
  nameColor?: string;
  supporter?: boolean;
  color: 'w' | 'b';
  ms: number;
  clockId: string;
  active: boolean;
  running: boolean;
  speaking: boolean;
  muted: boolean;
  voice: 'voice' | 'listen';
  tag: string;
  warn?: boolean;
  initialMs?: number;
  gameId?: string;
  over?: boolean;
}) {
  return (
    <div className={props.speaking ? 'player speaking' : 'player'} data-testid={props.testId} data-color={props.color}>
      <span className={props.color === 'w' ? 'avatar white' : 'avatar black'} aria-hidden="true">
        <span className="avatar-initial">{avatarInitial(props.name)}</span>
      </span>
      <div className="who">
        <strong className={props.nameColor ? 'plus-name name-' + props.nameColor : undefined}>
          <RankBadge rank={props.rank} testId={`rank-${props.testId}`} />
          {props.badge ? <span className="name-badge">{props.badge}</span> : null}
          {props.name}
          {props.plus ? <PlusMark /> : null}
          {props.plus && props.founding ? <FoundingTag /> : null}
        </strong>
        {props.plus ? <SupporterChip /> : null}
        <span>
          {props.tag}
          {props.voice === 'listen' ? t('game.listenOnly') : ''}
          {props.muted ? t('game.muted') : ''}
        </span>
      </div>
      <span data-testid={props.speakingId} data-speaking={props.speaking ? '1' : '0'} className="sr">
        {props.speaking ? t('game.speaking') : t('game.quiet')}
      </span>
      <LayoutVoice speaking={props.speaking} muted={props.muted} listen={props.voice === 'listen'} opp={props.testId === 'player-opp'} />
      <Clock
        testId={props.clockId}
        ms={props.ms}
        running={props.running}
        active={props.active}
        warn={props.warn}
        initialMs={props.initialMs}
        gameId={props.gameId}
        over={props.over}
      />
    </div>
  );
}

function Clock({
  testId,
  ms,
  running,
  active,
  warn = false,
  initialMs = 0,
  gameId = '',
  over = false,
}: {
  testId: string;
  ms: number;
  running: boolean;
  active: boolean;
  warn?: boolean;
  initialMs?: number;
  gameId?: string;
  over?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const base = useRef({ key: '', ms, at: performance.now() });
  const track = useRef(freshLowTime());
  const previous = useRef<number | null>(null);
  const seenGame = useRef(gameId);
  if (seenGame.current !== gameId) {
    seenGame.current = gameId;
    track.current = freshLowTime();
    previous.current = null;
  }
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
      if (warn) {
        const decision = nextLowTime({
          ms: shown,
          previousMs: previous.current,
          running,
          over,
          initialMs,
          track: track.current,
        });
        track.current = decision.track;
        if (running) previous.current = shown;
        if (decision.cue) playCue(decision.cue);
      }
      if (running) frame = requestAnimationFrame(paint);
    };
    paint();
    return () => cancelAnimationFrame(frame);
  }, [ms, running, active, warn, initialMs, over, gameId]);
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
