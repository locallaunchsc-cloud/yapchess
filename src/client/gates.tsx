import { useState } from 'react';
import { BRAND } from '../shared/brand';

export function AgeGate({ onAccept }: { onAccept: () => void }) {
  const [checked, setChecked] = useState(false);
  return (
    <div className="overlay" data-testid="age-gate">
      <section className="sheet">
        <p className="kicker">{BRAND.name}</p>
        <h2>This is an 18+ voice hangout.</h2>
        <p>You will hear a stranger. Be decent, skip anyone, and report the rest.</p>
        <label className="check">
          <input
            data-testid="age-checkbox"
            type="checkbox"
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
          />
          <span>I’m 18 or older and I’ll keep it kind.</span>
        </label>
        <button type="button" className="primary" data-testid="age-continue" disabled={!checked} onClick={onAccept}>
          Continue
        </button>
      </section>
    </div>
  );
}

const SLIDES = [
  {
    title: 'Mic on, random opponent, talk while you play.',
    body: 'No accounts. No elo. A 2000 can sit across from a 400, and you both hear it.',
  },
  {
    title: 'Real chess. Drag, tap, or premove.',
    body: 'Clocks, castling, promotion — the server checks every move. Next finds a new stranger.',
  },
  {
    title: 'Skip freely. Report the rude ones.',
    body: 'If they vanish, you get a moment to reconnect. Then the game is yours.',
  },
];

export function Explainer({ onDone }: { onDone: () => void }) {
  const [slide, setSlide] = useState(0);
  const current = SLIDES[slide] ?? SLIDES[0];
  const last = slide >= SLIDES.length - 1;
  return (
    <div className="overlay" data-testid="explainer">
      <section className="sheet">
        <p className="kicker">
          {slide + 1} / {SLIDES.length}
        </p>
        <h2>{current?.title}</h2>
        <p>{current?.body}</p>
        <div className="row">
          <button type="button" className="ghost" data-testid="explainer-skip" onClick={onDone}>
            Skip
          </button>
          <button
            type="button"
            className="primary"
            data-testid="explainer-next"
            onClick={() => (last ? onDone() : setSlide((value) => value + 1))}
          >
            {last ? "I'm in" : 'Next'}
          </button>
        </div>
      </section>
    </div>
  );
}

export function MicPrompt({
  error,
  onEnable,
  onSilent,
}: {
  error: string | null;
  onEnable: () => void;
  onSilent: () => void;
}) {
  return (
    <div className="overlay" data-testid="mic-prompt">
      <section className="sheet">
        <p className="kicker">Voice</p>
        <h2>Turn the mic on so they can hear you.</h2>
        <p>Chess still works if you skip this. You can listen, or talk once the browser allows it.</p>
        {error ? <p className="warn">{error}</p> : null}
        <div className="row">
          <button type="button" className="primary" data-testid="enable-mic" onClick={onEnable}>
            Enable mic
          </button>
          <button type="button" className="ghost" data-testid="play-silent" onClick={onSilent}>
            Play listen-only
          </button>
        </div>
        {error ? (
          <button type="button" className="texty" data-testid="mic-retry" onClick={onEnable}>
            Try the mic again
          </button>
        ) : null}
      </section>
    </div>
  );
}
