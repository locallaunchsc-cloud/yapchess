import { useEffect, useState } from 'react';
import { BRAND } from '../shared/brand';
import { TIME_CONTROLS } from '../shared/time';
import type { LobbyStats, TimeControlId, VoiceMode } from '../shared/types';
import type { BoardThemeId } from './board-theme';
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
  onTime: (id: TimeControlId) => void;
  onVoice: (mode: VoiceMode) => void;
  onNick: (nickname: string) => void;
  onSound: () => void;
  onTheme: (id: BoardThemeId) => void;
  onFind: () => void;
  onInvite: () => void;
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
        <MiniBoard fen={START} className="preview" />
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
          <Settings theme={props.theme} soundOn={props.soundOn} onTheme={props.onTheme} onSound={props.onSound} />
          <a href={BRAND.handleUrl} target="_blank" rel="noreferrer">
            {BRAND.handle}
          </a>
          <a href={BRAND.bookUrl} target="_blank" rel="noreferrer" data-testid="book-link">
            {BRAND.bookTitle}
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
}: {
  label: string;
  detail: string;
  onCancel: () => void;
}) {
  return (
    <main className="center-screen" data-testid="queue-screen">
      <div className="pulse" aria-hidden="true" />
      <h2>{label}</h2>
      <p>{detail}</p>
      <button type="button" className="ghost" data-testid="cancel-queue" onClick={onCancel}>
        Cancel
      </button>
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
      <h2>Send this to one person.</h2>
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
      <p className="hint">They’ll land in your voice game. Your clock is the one you picked.</p>
    </main>
  );
}
