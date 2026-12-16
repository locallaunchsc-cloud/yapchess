import { useState, type FormEvent } from 'react';
import { PLUS_PRICE_LABEL, type PlusStatus } from '../shared/plus';

type Props = {
  reason: string;
  status: PlusStatus;
  onClose: () => void;
};

export function PlusOffer(props: Props) {
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const until =
    props.status.cancelAtPeriodEnd && props.status.currentPeriodEnd
      ? `YapChess+ stays on until ${new Date(props.status.currentPeriodEnd * 1000).toUTCString()}.`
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
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) {
      setMessage(body.message || 'That code is not an active YapChess+ subscription.');
      return;
    }
    window.location.assign('/');
  }

  return (
    <div className="plus-prompt" data-testid="plus-prompt" role="dialog" aria-modal="true" aria-labelledby="plus-title">
      <div className="plus-card">
        <p className="kicker">YapChess+</p>
        <h2 id="plus-title">{props.status.entitled ? 'YapChess+ is on' : props.reason}</h2>
        {props.status.entitled ? (
          <>
            <p>Skill matching, private rooms, clips, review, and flair are unlocked on this browser.</p>
            {until ? <p>{until}</p> : null}
            {props.status.restoreCode ? (
              <p>
                Restore code <code data-testid="restore-code-value">{props.status.restoreCode}</code>
              </p>
            ) : null}
            <form method="post" action="/api/plus/portal">
              <button type="submit" className="primary" data-testid="plus-portal">
                Manage subscription
              </button>
            </form>
          </>
        ) : (
          <>
            <p>
              {PLUS_PRICE_LABEL}, billed until you cancel. It unlocks skill matching, private rooms, clips, review, and flair.
              The random board stays free.
            </p>
            {props.status.checkout ? (
              <form method="post" action="/api/plus/checkout">
                <button type="submit" className="primary" data-testid="plus-checkout">
                  Get YapChess+ · {props.status.priceLabel}
                </button>
              </form>
            ) : (
              <p>Payments are not set up on this server.</p>
            )}
            {props.status.checkout ? (
              <form className="restore-row" onSubmit={(event) => void restore(event)}>
                <label>
                  Restore code
                  <input
                    data-testid="restore-code"
                    value={code}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => setCode(event.target.value.trim())}
                  />
                </label>
                <button type="submit" data-testid="restore-submit">
                  Restore
                </button>
              </form>
            ) : null}
          </>
        )}
        {message ? <p role="status">{message}</p> : null}
        <button type="button" className="ghost" data-testid="plus-close" onClick={props.onClose}>
          Not now
        </button>
      </div>
    </div>
  );
}
