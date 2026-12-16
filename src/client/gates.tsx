import { useState } from 'react';
import { BRAND } from '../shared/brand';
import type { MessageKey } from '../shared/i18n';
import { useT } from './i18n';
import { micHelpKey, type MicBlock } from './mic';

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

function micDetail(block: MicBlock | null, tr: (key: MessageKey, vars?: Record<string, string | number>) => string): string {
  if (block === 'denied') return `${tr('mic.deniedLead')} ${tr(micHelpKey(navigator.userAgent))}`;
  if (block === 'missing') return tr('mic.noDevice');
  if (block === 'insecure') return tr('mic.https');
  return tr('mic.gateBody');
}

export function MicGate({ block, onAllow, onBack }: { block: MicBlock | null; onAllow: () => void; onBack: () => void }) {
  const tr = useT();
  return (
    <div className="overlay mic-gate" data-testid="mic-gate">
      <section className="sheet">
        <p className="kicker">{tr('mic.kicker')}</p>
        <h2>{tr('mic.gateTitle')}</h2>
        <p data-testid="mic-help">{micDetail(block, tr)}</p>
        <button type="button" className="primary xl" data-testid="enable-mic" onClick={onAllow}>
          {block ? tr('mic.retry') : tr('mic.allow')}
        </button>
        <button type="button" className="ghost" data-testid="mic-back" onClick={onBack}>
          {tr('mic.back')}
        </button>
      </section>
    </div>
  );
}

export function MicRestore({
  seconds,
  block,
  onAllow,
}: {
  seconds: number;
  block: MicBlock | null;
  onAllow: () => void;
}) {
  const tr = useT();
  return (
    <div className="overlay mic-gate" data-testid="mic-restore">
      <section className="sheet">
        <p className="kicker">{tr('mic.kicker')}</p>
        <h2>{tr('mic.restoreTitle')}</h2>
        <p>{tr('mic.restoreBody')}</p>
        <p className="mic-count" data-testid="mic-restore-countdown">
          {tr('mic.restoreCountdown', { seconds })}
        </p>
        <p data-testid="mic-help">{block ? micDetail(block, tr) : tr('mic.gateBody')}</p>
        <button type="button" className="primary xl" data-testid="mic-restore-allow" onClick={onAllow}>
          {tr('mic.retry')}
        </button>
      </section>
    </div>
  );
}
