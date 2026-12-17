import { useState, type FormEvent } from 'react';
import { CLIP_MARK_MAX, cleanClipMark } from './storage';
import { copyText } from './share';
import { hasMessageKey, type MessageKey } from '../shared/i18n';
import { PLUS_PRICE_LABEL, type PlusStatus } from '../shared/plus';
import { useI18n, useT } from './i18n';

type Props = {
  reason: MessageKey;
  status: PlusStatus;
  onClose: () => void;
  clipMark?: string;
  onClipMark?: (value: string) => void;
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

  return (
    <div className="plus-prompt" data-testid="plus-prompt" role="dialog" aria-modal="true" aria-labelledby="plus-title">
      <div className="plus-card">
        <p className="kicker">{tr('plus.kicker')}</p>
        <h2 id="plus-title">{props.status.entitled ? tr('plus.on') : tr(props.reason)}</h2>
        {props.status.entitled ? (
          <>
            <p>{tr('plus.unlocked')}</p>
            {until ? <p>{until}</p> : null}
            {props.status.restoreCode ? <RestoreCodeBox code={props.status.restoreCode} copied={copiedCode} onCopied={() => setCopiedCode(true)} /> : null}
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
            <form method="post" action="/api/plus/portal">
              <button type="submit" className="primary" data-testid="plus-portal">
                {tr('plus.manage')}
              </button>
            </form>
          </>
        ) : (
          <>
            <p className="plus-lead" data-testid="plus-lead">
              <strong>{tr('plus.clipsFirst')}</strong>
              <span>{tr('plus.clipsFirstBody')}</span>
            </p>
            <p>{tr('plus.pitch', { price: PLUS_PRICE_LABEL })}</p>
            {props.status.checkout ? (
              <form method="post" action="/api/plus/checkout">
                <button type="submit" className="primary" data-testid="plus-checkout">
                  {tr('plus.get', { price: props.status.priceLabel })}
                </button>
              </form>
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
