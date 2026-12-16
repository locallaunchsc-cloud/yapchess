import { useState, type FormEvent } from 'react';
import { hasMessageKey, type MessageKey } from '../shared/i18n';
import { PLUS_PRICE_LABEL, type PlusStatus } from '../shared/plus';
import { useI18n, useT } from './i18n';

type Props = {
  reason: MessageKey;
  status: PlusStatus;
  onClose: () => void;
};

export function PlusOffer(props: Props) {
  const tr = useT();
  const { locale } = useI18n();
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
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
            {props.status.restoreCode ? (
              <p>
                {tr('plus.restoreLabel')} <code data-testid="restore-code-value">{props.status.restoreCode}</code>
              </p>
            ) : null}
            <form method="post" action="/api/plus/portal">
              <button type="submit" className="primary" data-testid="plus-portal">
                {tr('plus.manage')}
              </button>
            </form>
          </>
        ) : (
          <>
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
