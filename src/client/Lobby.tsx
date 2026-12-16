import { useEffect, useState } from 'react';
import { BRAND } from '../shared/brand';
import { BADGES, type Badge } from '../shared/flair';
import type { SkillSeek } from '../shared/skill';
import { TIME_CONTROLS } from '../shared/time';
import type { LobbyStats, TimeControlId, VoiceMode } from '../shared/types';
import type { BoardThemeId } from './board-theme';
import type { PieceSetId } from './pieces';
import { MiniBoard } from './MiniBoard';
import { Settings } from './settings';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

type Props = {
  stats: LobbyStats;
  nickname: string;
  streak: number;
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
};

export function Lobby(props: Props) {
  const [draft, setDraft] = useState(props.nickname);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setDraft(props.nickname);
  }, [props.nickname, focused]);

  return (
    <main className="lobby" data-testid="lobby">
      <section className="hero">
        <p className="kicker">voice chess for people who talk</p>
        <h1>
          Yap<span>Chess</span>
        </h1>
        <p className="lede">Mic on, random opponent, talk while you play.</p>
        <div className="stats">
          <div>
            <strong data-testid="online-count">{props.stats.playersOnline}</strong>
            <span>players online</span>
          </div>
          <div>
            <strong data-testid="games-count">{props.stats.gamesInProgress}</strong>
            <span>games in progress</span>
          </div>
        </div>
        <MiniBoard fen={START} className="preview" pieceSet={props.pieceSet} />
      </section>
      <section className="card">
        <label className="field">
          <span>You tonight</span>
          <input
            data-testid="nickname"
            aria-label="Nickname"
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
        <div className="badges" role="group" aria-label="Badge">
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
              {badge || 'None'}
            </button>
          ))}
        </div>
        <p className="streak" data-testid="streak">
          Win streak <strong>{props.streak}</strong>
        </p>
        <div className="choices" role="group" aria-label="Time control">
          {TIME_CONTROLS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={props.timeControl === entry.id ? 'choice on' : 'choice'}
              data-testid={`tc-${entry.id}`}
              aria-pressed={props.timeControl === entry.id}
              onClick={() => props.onTime(entry.id)}
            >
              <strong>{entry.label}</strong>
              <span>{entry.blurb}</span>
            </button>
          ))}
        </div>
        <p className="hint">Same clock first. If the wait stretches, you may get a shorter one.</p>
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
              <strong>{props.skill.enabled ? 'Skill matching on' : 'Skill matching off'}</strong>
              <span>{props.skill.enabled ? 'only people in both ranges' : 'random, no rating'}</span>
            </button>
            {props.skill.enabled ? (
              <div className="skill-range">
                <label>
                  Your rating
                  <input
                    data-testid="skill-rating"
                    inputMode="numeric"
                    aria-label="Your approximate rating"
                    value={props.skill.rating}
                    onChange={(event) => props.onSkill({ ...props.skill, rating: Number(event.target.value) })}
                  />
                </label>
                <label>
                  Min
                  <input
                    data-testid="skill-min"
                    inputMode="numeric"
                    aria-label="Minimum opponent rating"
                    value={props.skill.min}
                    onChange={(event) => props.onSkill({ ...props.skill, min: Number(event.target.value) })}
                  />
                </label>
                <label>
                  Max
                  <input
                    data-testid="skill-max"
                    inputMode="numeric"
                    aria-label="Maximum opponent rating"
                    value={props.skill.max}
                    onChange={(event) => props.onSkill({ ...props.skill, max: Number(event.target.value) })}
                  />
                </label>
              </div>
            ) : null}
            {props.skill.enabled ? (
              <p className="hint">You only meet someone else who opted in, and only if each rating sits in the other's range.</p>
            ) : null}
          </div>
        <div className="choices voice" role="group" aria-label="Voice">
          <button
            type="button"
            className={props.voice === 'voice' ? 'choice on' : 'choice'}
            data-testid="voice-talk"
            aria-pressed={props.voice === 'voice'}
            onClick={() => props.onVoice('voice')}
          >
            <strong>Voice on</strong>
            <span>talk and listen</span>
          </button>
          <button
            type="button"
            className={props.voice === 'listen' ? 'choice on' : 'choice'}
            data-testid="voice-listen"
            aria-pressed={props.voice === 'listen'}
            onClick={() => props.onVoice('listen')}
          >
            <strong>Listen only</strong>
            <span>hear them, stay quiet</span>
          </button>
        </div>
        <button type="button" className="primary xl" data-testid="find-match" onClick={props.onFind}>
          Find a stranger
        </button>
        <button type="button" className="ghost xl" data-testid="invite-friend" onClick={props.onInvite}>
          Invite a friend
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
            {props.entitled ? 'YapChess+' : 'Get YapChess+'}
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
          <a href={BRAND.pieceCreditUrl} target="_blank" rel="noreferrer" className="piece-credit" data-testid="piece-credit">
            {BRAND.pieceCredit}
          </a>
        </div>
      </section>
    </main>
  );
}

export function QueueScreen({
  label,
  detail,
  onCancel,
  onRandom,
}: {
  label: string;
  detail: string;
  onCancel: () => void;
  onRandom?: () => void;
}) {
  return (
    <main className="center-screen" data-testid="queue-screen">
      <div className="pulse" aria-hidden="true" />
      <h2>{label}</h2>
      <p>{detail}</p>
      <div className="row">
        {onRandom ? (
          <button type="button" className="primary" data-testid="play-random" onClick={onRandom}>
            Play anyone
          </button>
        ) : null}
        <button type="button" className="ghost" data-testid="cancel-queue" onClick={onCancel}>
          Cancel
        </button>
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
  const link = code ? `${window.location.origin}/?play=${code}` : '';
  return (
    <main className="center-screen" data-testid="invite-screen">
      <p className="kicker">Private table</p>
      <h2>Your room is open.</h2>
      <p className="code" data-testid="invite-code">
        {code ?? '······'}
      </p>
      {link ? <p className="linkish">{link}</p> : <p>Creating the link…</p>}
      <div className="row">
        <button type="button" className="primary" data-testid="copy-invite" onClick={onCopy} disabled={!code}>
          Copy invite link
        </button>
        <button type="button" className="ghost" data-testid="cancel-invite" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <p className="hint">They land in your voice game on the clock you picked. Rematch stays in this room. It closes when everyone leaves.</p>
    </main>
  );
}
