import { useState } from 'react';
import { BRAND } from '../shared/brand';
import type { MessageKey } from '../shared/i18n';
import { hasMessageKey, t } from '../shared/i18n';
import { useT } from './i18n';

export function AgeGate({ onAccept }: { onAccept: () => void }) {
  const tr = useT();
  const [checked, setChecked] = useState(false);
  return (
    <div className="overlay" data-testid="age-gate">
      <section className="sheet">
        <p className="kicker">{BRAND.name}</p>
        <h2>{tr('age.title')}</h2>
        <p>{tr('age.body')}</p>
        <label className="check">
          <input
            data-testid="age-checkbox"
            type="checkbox"
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
          />
          <span>{tr('age.check')}</span>
        </label>
        <button type="button" className="primary" data-testid="age-continue" disabled={!checked} onClick={onAccept}>
          {tr('age.continue')}
        </button>
      </section>
    </div>
  );
}

const SLIDES: { title: MessageKey; body: MessageKey }[] = [
  { title: 'intro.1.title', body: 'intro.1.body' },
  { title: 'intro.2.title', body: 'intro.2.body' },
  { title: 'intro.3.title', body: 'intro.3.body' },
];

export function Explainer({ onDone }: { onDone: () => void }) {
  const tr = useT();
  const [slide, setSlide] = useState(0);
  const current = SLIDES[slide] ?? SLIDES[0];
  const last = slide >= SLIDES.length - 1;
  return (
    <div className="overlay" data-testid="explainer">
      <section className="sheet">
        <p className="kicker">
          {slide + 1} / {SLIDES.length}
        </p>
        <h2>{current ? tr(current.title) : ''}</h2>
        <p>{current ? tr(current.body) : ''}</p>
        <div className="row">
          <button type="button" className="ghost" data-testid="explainer-skip" onClick={onDone}>
            {tr('intro.skip')}
          </button>
          <button
            type="button"
            className="primary"
            data-testid="explainer-next"
            onClick={() => (last ? onDone() : setSlide((value) => value + 1))}
          >
            {last ? tr('intro.in') : tr('intro.next')}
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
  const tr = useT();
  const detail = error && hasMessageKey(error) ? t(error) : error;
  return (
    <div className="overlay" data-testid="mic-prompt">
      <section className="sheet">
        <p className="kicker">{tr('mic.kicker')}</p>
        <h2>{tr('mic.title')}</h2>
        <p>{tr('mic.body')}</p>
        {detail ? <p className="warn">{detail}</p> : null}
        <div className="row">
          <button type="button" className="primary" data-testid="enable-mic" onClick={onEnable}>
            {tr('mic.enable')}
          </button>
          <button type="button" className="ghost" data-testid="play-silent" onClick={onSilent}>
            {tr('mic.listen')}
          </button>
        </div>
        {detail ? (
          <button type="button" className="texty" data-testid="mic-retry" onClick={onEnable}>
            {tr('mic.retry')}
          </button>
        ) : null}
      </section>
    </div>
  );
}
