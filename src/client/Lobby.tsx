import { useEffect, useState } from 'react';
import { LiveGames, type LiveGame } from './Spectate';
import { RankBadge } from './RankBadge';
import { rankForWins } from '../shared/wins';
import { BRAND } from '../shared/brand';
import { BADGES, type Badge } from '../shared/flair';
import type { SkillSeek } from '../shared/skill';
import { TIME_CONTROLS } from '../shared/time';
import type { LobbyStats, TimeControlId, VoiceMode } from '../shared/types';
import type { BoardThemeId } from './board-theme';
import type { PieceSetId } from './pieces';
import { HomeBar } from './HomeBar';
import { useI18n, useT } from './i18n';
import { MicBannerSlot } from './MicBanner';
import { MiniBoard } from './MiniBoard';
import { Settings } from './settings';
import { headToHead, type RecentGame } from './history';
import type { FriendRow } from './Friends';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

type Props = {
  stats: LobbyStats;
  nickname: string;
  streak: number;
  wins?: number;
  founder?: boolean;
  timeControl: TimeControlId;
  voice: VoiceMode;
  soundOn: boolean;
  theme: BoardThemeId;
  pieceSet: PieceSetId;
  badge: Badge;
  onTime: (id: TimeControlId) => void;
  onVoice: (mode: VoiceMode) => void;
  onNick: (nickname: string) => void;
  onSound: () => void;
  onTheme: (id: BoardThemeId) => void;
  onPieceSet: (id: PieceSetId) => void;
  onBadge: (badge: Badge) => void;
  skill: SkillSeek & { enabled: boolean };
  onSkill: (skill: SkillSeek & { enabled: boolean }) => void;
  onFind: () => void;
  onInvite: () => void;
  entitled: boolean;
  onPlus: () => void;
  totals: { totalPlayers: number; totalGames: number };
  onFriends: () => void;
  liveGames?: LiveGame[];
  onWatch?: (id: string) => void;
  needsAck?: boolean;
  onAck?: () => void;
  recent?: RecentGame[];
  friends?: FriendRow[];
  onChallenge?: (playerId: string) => void;
  onAddFriend?: (playerId: string) => void;
};

export function Lobby(props: Props) {
  const tr = useT();
  const { locale } = useI18n();
  const counts = new Intl.NumberFormat(locale);
  const [draft, setDraft] = useState(props.nickname);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setDraft(props.nickname);
  }, [props.nickname, focused]);

  return (
    <main className="lobby" data-testid="lobby">
      <section className="hero">
        <p className="wordmark">
          Yap<span>Chess</span>
        </p>
        <h1 className="hero-title" data-testid="hero-title">
          {tr('lobby.hero')}
        </h1>
        <p className="voice-note" data-testid="voice-note">
          <span className="live-dot" aria-hidden="true" />
          {tr('lobby.voiceNote')}
        </p>
        <p className="lifetime" data-testid="lifetime">
          {tr('totals.line', {
            players: counts.format(props.totals.totalPlayers),
            games: counts.format(props.totals.totalGames),
          })}
        </p>
        <div className="stats">
          <div>
            <strong data-testid="online-count">{props.stats.playersOnline}</strong>
            <span>{tr('lobby.online')}</span>
          </div>
          <div>
            <strong data-testid="games-count">{props.stats.gamesInProgress}</strong>
            <span>{tr('lobby.games')}</span>
          </div>
        </div>
        <MiniBoard fen={START} className="preview" pieceSet={props.pieceSet} />
      </section>
      <section className="card">
        <label className="field">
          <span>{tr('lobby.youTonight')}</span>
          <input
            data-testid="nickname"
            aria-label={tr('lobby.nickname')}
            value={draft}
            maxLength={18}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false);
              props.onNick(draft);
            }}
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        <div className="badges" role="group" aria-label={tr('lobby.badge')}>
          {BADGES.map((badge) => (
            <button
              key={badge || 'none'}
              type="button"
              className={props.badge === badge ? 'badge on' : 'badge'}
              data-testid={`badge-${badge || 'none'}`}
              aria-pressed={props.badge === badge}
              onClick={() => {
                if (!props.entitled && badge) {
                  props.onPlus();
                  return;
                }
                props.onBadge(badge);
              }}
            >
              {badge || tr('lobby.none')}
            </button>
          ))}
        </div>
        <p className="wins-line" data-testid="lobby-wins">
          <RankBadge rank={props.founder ? 'SHGM' : rankForWins(props.wins ?? 0)} testId="lobby-rank" />
          {tr('wins.total', { n: props.wins ?? 0 })}
        </p>
        <p className="streak" data-testid="streak">
          {tr('lobby.streak')} <strong>{props.streak}</strong>
        </p>
        <div className="choices" role="group" aria-label={tr('lobby.time')}>
          {TIME_CONTROLS.map((entry) => {
            const speed = entry.id === '1' ? 'lobby.bullet' : entry.id === '10' ? 'lobby.rapid' : 'lobby.blitz';
            return (
            <button
              key={entry.id}
              type="button"
              className={props.timeControl === entry.id ? 'choice on' : 'choice'}
              data-testid={`tc-${entry.id}`}
              aria-pressed={props.timeControl === entry.id}
              onClick={() => props.onTime(entry.id)}
            >
              <strong>{tr(speed)}</strong>
              <span>{entry.blurb}</span>
            </button>
            );
          })}
        </div>
        <p className="hint">{tr('lobby.timeHint')}</p>
        <div className="skill" data-testid="skill-panel">
            <button
              type="button"
              className={props.skill.enabled ? 'choice on' : 'choice'}
              data-testid="skill-toggle"
              aria-pressed={props.skill.enabled}
              onClick={() => {
                if (!props.entitled) {
                  props.onPlus();
                  return;
                }
                props.onSkill({ ...props.skill, enabled: !props.skill.enabled });
              }}
            >
              <strong>{props.skill.enabled ? tr('lobby.skillOn') : tr('lobby.skillOff')}</strong>
              <span>{props.skill.enabled ? tr('lobby.skillOnHint') : tr('lobby.skillOffHint')}</span>
            </button>
            {props.skill.enabled ? (
              <div className="skill-range">
                <label>
                  {tr('lobby.yourRating')}
                  <input
                    data-testid="skill-rating"
                    inputMode="numeric"
                    aria-label={tr('lobby.ratingAria')}
                    value={props.skill.rating}
                    onChange={(event) => props.onSkill({ ...props.skill, rating: Number(event.target.value) })}
                  />
                </label>
                <label>
                  {tr('lobby.min')}
                  <input
                    data-testid="skill-min"
                    inputMode="numeric"
                    aria-label={tr('lobby.minAria')}
                    value={props.skill.min}
                    onChange={(event) => props.onSkill({ ...props.skill, min: Number(event.target.value) })}
                  />
                </label>
                <label>
                  {tr('lobby.max')}
                  <input
                    data-testid="skill-max"
                    inputMode="numeric"
                    aria-label={tr('lobby.maxAria')}
                    value={props.skill.max}
                    onChange={(event) => props.onSkill({ ...props.skill, max: Number(event.target.value) })}
                  />
                </label>
              </div>
            ) : null}
            {props.skill.enabled ? (
              <p className="hint">{tr('lobby.skillHint')}</p>
            ) : null}
          </div>
        <div className="choices voice" role="group" aria-label={tr('lobby.voice')}>
          <button
            type="button"
            className={props.voice === 'voice' ? 'choice on' : 'choice'}
            data-testid="voice-talk"
            aria-pressed={props.voice === 'voice'}
            onClick={() => props.onVoice('voice')}
          >
            <strong>{tr('lobby.voiceOn')}</strong>
            <span>{tr('lobby.voiceOnHint')}</span>
          </button>
          <button
            type="button"
            className={props.voice === 'listen' ? 'choice on' : 'choice'}
            data-testid="voice-listen"
            aria-pressed={props.voice === 'listen'}
            onClick={() => props.onVoice('listen')}
          >
            <strong>{tr('lobby.listen')}</strong>
            <span>{tr('lobby.listenHint')}</span>
          </button>
        </div>
        <MicBannerSlot />
        {props.needsAck ? (
          <label className="check ack-row" data-testid="age-gate">
            <input data-testid="age-checkbox" type="checkbox" checked={false} onChange={() => props.onAck?.()} />
            <span>{tr('lobby.agree')}</span>
          </label>
        ) : null}
        <button
          type="button"
          className="primary xl play-now"
          data-testid="find-match"
          disabled={props.needsAck}
          onClick={props.onFind}
        >
          {tr('lobby.playNow')}
        </button>
        <button type="button" className="ghost xl" data-testid="invite-friend" onClick={props.onInvite}>
          {tr('lobby.invite')}
        </button>
        <button type="button" className="ghost xl" data-testid="open-friends" onClick={props.onFriends}>
          {tr('friends.open')}
        </button>
        <div className="fine">
          <Settings
            theme={props.theme}
            pieceSet={props.pieceSet}
            soundOn={props.soundOn}
            entitled={props.entitled}
            onTheme={props.onTheme}
            onPieceSet={props.onPieceSet}
            onSound={props.onSound}
            onLocked={props.onPlus}
          />
          <button type="button" className="texty" data-testid="plus-open" onClick={props.onPlus}>
            {props.entitled ? tr('lobby.plus') : tr('lobby.getPlus')}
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
      </section>
      <RecentPlayed
        recent={props.recent ?? []}
        friends={props.friends ?? []}
        onChallenge={props.onChallenge}
        onAddFriend={props.onAddFriend}
      />
      {props.onWatch ? <LiveGames games={props.liveGames ?? []} onWatch={props.onWatch} /> : null}
    </main>
  );
}

function RecentPlayed({
  recent,
  friends,
  onChallenge,
  onAddFriend,
}: {
  recent: RecentGame[];
  friends: FriendRow[];
  onChallenge?: (playerId: string) => void;
  onAddFriend?: (playerId: string) => void;
}) {
  const tr = useT();
  const { locale } = useI18n();
  if (recent.length === 0) return null;
  const when = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return (
    <section className="recent" data-testid="recent-played" aria-label={tr('recent.title')}>
      <h2>{tr('recent.title')}</h2>
      <ul>
        {recent.slice(0, 10).map((row) => {
          const h2h = headToHead(recent, row.key);
          const friend = row.opponentId ? friends.find((f) => f.playerId === row.opponentId) : undefined;
          return (
            <li key={row.gameId} data-testid="recent-row">
              <span className={`recent-result ${row.result}`}>{tr(`recent.${row.result}` as 'recent.win')}</span>
              <span className="recent-name">{row.name}</span>
              <span className="recent-meta">
                {row.timeControl}+0 · {when.format(row.at)}
                {h2h.played > 1 ? ` · ${tr('recent.h2h', { w: h2h.wins, l: h2h.losses, d: h2h.draws })}` : ''}
              </span>
              {friend && onChallenge ? (
                <button
                  type="button"
                  className="texty"
                  data-testid="recent-rematch"
                  disabled={friend.online === false || friend.busy === true}
                  onClick={() => onChallenge(friend.playerId)}
                >
                  {tr('recent.rematch')}
                </button>
              ) : row.opponentId && onAddFriend && !friend ? (
                <button type="button" className="texty" data-testid="recent-add" onClick={() => onAddFriend(row.opponentId)}>
                  {tr('recent.add')}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function QueueScreen({
  label,
  detail,
  onCancel,
  onHome,
  onRandom,
}: {
  label: string;
  detail: string;
  onCancel: () => void;
  onHome: () => void;
  onRandom?: () => void;
}) {
  const tr = useT();
  return (
    <main className="queue-screen" data-testid="queue-screen">
      <HomeBar armed={false} onHome={onHome} />
      <div className="queue-body">
        <div className="pulse" aria-hidden="true" />
        <h2>{label}</h2>
        <p>{detail}</p>
        <MicBannerSlot />
        <div className="row">
          {onRandom ? (
            <button type="button" className="primary" data-testid="play-random" onClick={onRandom}>
              {tr('queue.anyone')}
            </button>
          ) : null}
          <button type="button" className="ghost" data-testid="cancel-queue" onClick={onCancel}>
            {tr('queue.cancel')}
          </button>
        </div>
      </div>
    </main>
  );
}

export function InviteScreen({
  code,
  onCopy,
  onCancel,
}: {
  code: string | null;
  onCopy: () => void;
  onCancel: () => void;
}) {
  const tr = useT();
  const link = code ? `${window.location.origin}/?play=${code}` : '';
  return (
    <main className="center-screen" data-testid="invite-screen">
      <p className="kicker">{tr('invite.kicker')}</p>
      <h2>{tr('invite.title')}</h2>
      <p className="code" data-testid="invite-code">
        {code ?? '······'}
      </p>
      {link ? <p className="linkish">{link}</p> : <p>{tr('invite.creating')}</p>}
      <MicBannerSlot />
      <div className="row">
        <button type="button" className="primary" data-testid="copy-invite" onClick={onCopy} disabled={!code}>
          {tr('invite.copy')}
        </button>
        <button type="button" className="ghost" data-testid="cancel-invite" onClick={onCancel}>
          {tr('game.cancel')}
        </button>
      </div>
      <p className="hint">{tr('invite.hint')}</p>
    </main>
  );
}
