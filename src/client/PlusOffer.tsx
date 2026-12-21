import { useEffect, useState, type FormEvent } from 'react';
import { CLIP_MARK_MAX, cleanClipMark } from './storage';
import { copyText } from './share';
import { hasMessageKey, type MessageKey } from '../shared/i18n';
import {
  LIFETIME_LIMIT,
  PLUS_FRAMES,
  PLUS_LIFETIME_LABEL,
  PLUS_NAME_COLORS,
  PLUS_PRICE_LABEL,
  PLUS_TRIAL_DAYS,
  PLUS_YEARLY_LABEL,
  type PlusFrame,
  type PlusNameColor,
  type PlusStatus,
  type PlusStyle,
} from '../shared/plus';
import { useI18n, useT } from './i18n';

type Props = {
  reason: MessageKey;
  status: PlusStatus;
  onClose: () => void;
  clipMark?: string;
  onClipMark?: (value: string) => void;
  style?: PlusStyle;
  onStyle?: (style: PlusStyle) => void;
};

export function PlusOffer(props: Props) {
  const tr = useT();
  const { locale } = useI18n();
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [mark, setMark] = useState(props.clipMark ?? '');
  const [markSaved, setMarkSaved] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const until =
    props.status.cancelAtPeriodEnd && props.status.currentPeriodEnd
      ? tr('plus.until', {
          date: new Date(props.status.currentPeriodEnd * 1000).toLocaleString(locale, {
            timeZone: 'UTC',
            dateStyle: 'medium',
            timeStyle: 'short',
          }),
        })
      : '';
  const trial = props.status.trialEligible !== false;
  const plans = props.status.plans ?? { monthly: true, yearly: false, lifetime: false };
  const heading = tr(props.reason);

  async function restore(event: FormEvent) {
    event.preventDefault();
    setMessage('');
    const res = await fetch('/api/plus/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ code }),
    });
    const body = (await res.json().catch(() => ({}))) as { message?: string; key?: string };
    if (!res.ok) {
      setMessage(body.key && hasMessageKey(body.key) ? tr(body.key) : body.message || tr('plus.restoreFail'));
      return;
    }
    window.location.assign('/');
  }

  const style = props.style ?? { color: '' as PlusNameColor, frame: '' as PlusFrame };
  const { onClose } = props;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="plus-prompt" data-testid="plus-prompt" role="dialog" aria-modal="true" aria-labelledby="plus-title">
      <div className="plus-card">
        <button
          type="button"
          className="plus-x"
          data-testid="plus-x"
          aria-label={tr('clip.close')}
          onClick={props.onClose}
        >
          <span aria-hidden="true">&times;</span>
        </button>
        <p className="kicker">{tr('plus.kicker')}</p>
        <h2 id="plus-title">{props.status.entitled ? tr('plus.on') : heading}</h2>
        {props.status.entitled ? (
          <>
            <p>{tr('plus.unlocked')}</p>
            {props.status.founding ? (
              <p>
                <span className="founding-tag" data-testid="plus-founding-own">
                  {tr('plus.foundingTag')}
                </span>
              </p>
            ) : null}
            {until ? <p>{until}</p> : null}
            {props.status.restoreCode ? <RestoreCodeBox code={props.status.restoreCode} copied={copiedCode} onCopied={() => setCopiedCode(true)} /> : null}
            {props.onStyle ? (
              <div className="plus-style" data-testid="plus-style">
                <strong>{tr('plus.styleTitle')}</strong>
                <div className="style-row" role="group" aria-label={tr('plus.nameColor')}>
                  <span>{tr('plus.nameColor')}</span>
                  {PLUS_NAME_COLORS.map((color) => (
                    <button
                      key={color || 'default'}
                      type="button"
                      className={'swatch-btn name-' + (color || 'default') + (style.color === color ? ' on' : '')}
                      data-testid={'plus-color-' + (color || 'default')}
                      aria-pressed={style.color === color}
                      onClick={() => props.onStyle?.({ ...style, color })}
                    >
                      {color ? 'Aa' : tr('plus.styleDefault')}
                    </button>
                  ))}
                </div>
                <div className="style-row" role="group" aria-label={tr('plus.frame')}>
                  <span>{tr('plus.frame')}</span>
                  {PLUS_FRAMES.map((frame) => (
                    <button
                      key={frame || 'default'}
                      type="button"
                      className={'swatch-btn frame-pick-' + (frame || 'default') + (style.frame === frame ? ' on' : '')}
                      data-testid={'plus-frame-' + (frame || 'default')}
                      aria-pressed={style.frame === frame}
                      onClick={() => props.onStyle?.({ ...style, frame })}
                    >
                      {frame ? frame[0]!.toUpperCase() + frame.slice(1) : tr('plus.styleDefault')}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            {props.onClipMark ? (
              <form
                className="restore-row"
                data-testid="clip-mark-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const next = cleanClipMark(mark);
                  setMark(next);
                  props.onClipMark?.(next);
                  setMarkSaved(true);
                }}
              >
                <label>
                  {tr('plus.markLabel')}
                  <input
                    data-testid="clip-mark"
                    value={mark}
                    maxLength={CLIP_MARK_MAX}
                    autoComplete="off"
                    onChange={(event) => {
                      setMark(event.target.value);
                      setMarkSaved(false);
                    }}
                  />
                </label>
                <small>{tr('plus.markHint')}</small>
                <button type="submit" data-testid="clip-mark-save">
                  {markSaved ? tr('plus.markSaved') : tr('plus.markSave')}
                </button>
              </form>
            ) : null}
            {props.status.lifetime ? null : (
              <form method="post" action="/api/plus/portal">
                <button type="submit" className="primary" data-testid="plus-portal">
                  {tr('plus.manage')}
                </button>
              </form>
            )}
          </>
        ) : (
          <>
            <div className="plus-lead" data-testid="plus-lead">
              <strong>{tr('plus.standOut')}</strong>
              <span>{tr('plus.standOutBody')}</span>
              <span className="plus-preview" aria-hidden="true">
                <span className="plus-preview-name name-gold">
                  You<span className="plus-mark">+</span>
                  <span className="founding-tag">{tr('plus.foundingTag')}</span>
                </span>
                <span className="supporter-chip">{tr('plus.supporter')}</span>
              </span>
            </div>
            <ul className="plus-perks" data-testid="plus-perks">
              <li data-testid="plus-perk-clips">{tr('plus.perkClips')}</li>
              <li>{tr('plus.perkSupporter')}</li>
              <li>{tr('plus.perkFounding')}</li>
              <li>{tr('plus.perkMore')}</li>
              <li>{tr('plus.perkEarly')}</li>
            </ul>
            <p className="plus-supports">{tr('plus.supports')}</p>
            {props.status.checkout ? (
              <>
                {trial ? (
                  <p className="plus-trial" data-testid="plus-trial-note">
                    {tr('plus.trialNote', { days: PLUS_TRIAL_DAYS })}
                  </p>
                ) : null}
                <form method="post" action="/api/plus/checkout">
                  <input type="hidden" name="plan" value="monthly" />
                  <button type="submit" className="primary" data-testid="plus-checkout">
                    {trial
                      ? tr('plus.trialMonthly', { days: PLUS_TRIAL_DAYS, price: PLUS_PRICE_LABEL })
                      : tr('plus.get', { price: props.status.priceLabel })}
                  </button>
                </form>
                {plans.yearly ? (
                  <form method="post" action="/api/plus/checkout">
                    <input type="hidden" name="plan" value="yearly" />
                    <button type="submit" data-testid="plus-checkout-yearly">
                      {trial
                        ? tr('plus.yearlyTrial', { price: PLUS_YEARLY_LABEL, days: PLUS_TRIAL_DAYS })
                        : tr('plus.yearly', { price: PLUS_YEARLY_LABEL })}
                    </button>
                  </form>
                ) : null}
                {plans.lifetime ? (
                  <form method="post" action="/api/plus/checkout">
                    <input type="hidden" name="plan" value="lifetime" />
                    <button type="submit" className="lifetime-btn" data-testid="plus-checkout-lifetime">
                      {tr('plus.lifetime', { price: PLUS_LIFETIME_LABEL })}
                    </button>
                    {typeof props.status.lifetimeLeft === 'number' ? (
                      <small data-testid="plus-lifetime-left">{tr('plus.lifetimeLeft', { n: props.status.lifetimeLeft, limit: LIFETIME_LIMIT })}</small>
                    ) : null}
                  </form>
                ) : null}
              </>
            ) : (
              <p>{tr('plus.noPayments')}</p>
            )}
            {props.status.checkout ? (
              <form className="restore-row" onSubmit={(event) => void restore(event)}>
                <label>
                  {tr('plus.restoreLabel')}
                  <input
                    data-testid="restore-code"
                    value={code}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => setCode(event.target.value.trim())}
                  />
                </label>
                <button type="submit" data-testid="restore-submit">
                  {tr('plus.restore')}
                </button>
              </form>
            ) : null}
          </>
        )}
        {message ? <p role="status">{message}</p> : null}
        <button type="button" className="ghost" data-testid="plus-close" onClick={props.onClose}>
          {tr('plus.notNow')}
        </button>
      </div>
    </div>
  );
}

function RestoreCodeBox(props: { code: string; copied: boolean; onCopied: () => void }) {
  const tr = useT();
  return (
    <div className="restore-box" data-testid="restore-box">
      <strong>{tr('plus.saveCode')}</strong>
      <code data-testid="restore-code-value">{props.code}</code>
      <small>{tr('plus.saveCodeBody')}</small>
      <button
        type="button"
        data-testid="restore-copy"
        onClick={() => {
          void copyText(props.code).then(() => props.onCopied());
        }}
      >
        {props.copied ? tr('plus.copiedCode') : tr('plus.copyCode')}
      </button>
    </div>
  );
}
