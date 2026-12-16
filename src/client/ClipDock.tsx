import type { MessageKey } from '../shared/i18n';
import { useT } from './i18n';

type ClipFile = { blob: Blob; mime: string; ext: string };

type Props = {
  intro: boolean;
  clipsOn: boolean;
  opponentOnly: boolean;
  /** `null` is unlimited. A number is how many free saves are left on this device. */
  freeLeft: number | null;
  confirm: { message: MessageKey; file: ClipFile | null; actions: boolean } | null;
  onClip: () => void;
  onDismissIntro: () => void;
  onDownload: () => void;
  onShare: () => void;
  onCloseConfirm: () => void;
};

export function ClipDock(props: Props) {
  const tr = useT();
  const label = props.freeLeft == null ? tr('clip.label') : props.freeLeft === 1 ? tr('clip.freeOne') : tr('clip.freeMany', { n: props.freeLeft });
  const aria =
    props.freeLeft == null ? tr('clip.aria') : props.freeLeft === 1 ? tr('clip.ariaOne') : tr('clip.ariaMany', { n: props.freeLeft });
  return (
    <>
      <div className="clip-dock" data-testid="clip-dock">
        {props.intro ? (
          <p className="clip-tip" id="clip-tip" data-testid="clip-tip">
            {tr('clip.tip')}
            <button type="button" className="clip-tip-x" onClick={props.onDismissIntro} aria-label={tr('clip.dismiss')}>
              ×
            </button>
          </p>
        ) : null}
        {props.clipsOn || props.opponentOnly ? (
          <p className="clips-flag" data-testid="clips-on">
            {tr('clip.on')}
            <span>{props.opponentOnly && !props.clipsOn ? tr('clip.theirs') : tr('clip.both')}</span>
          </p>
        ) : null}
        {props.confirm ? (
          <div className="clip-confirm" data-testid="clip-confirm" role="status">
            <p>{tr(props.confirm.message)}</p>
            {props.confirm.actions ? (
              <div className="clip-confirm-actions">
                <button type="button" data-testid="clip-download" onClick={props.onDownload}>
                  {tr('clip.download')}
                </button>
                <button type="button" data-testid="clip-share" onClick={props.onShare}>
                  {tr('clip.share')}
                </button>
              </div>
            ) : null}
            <button type="button" className="clip-tip-x" data-testid="clip-confirm-close" onClick={props.onCloseConfirm} aria-label={tr('clip.close')}>
              ×
            </button>
          </div>
        ) : null}
        <button
          type="button"
          className={props.intro ? 'clip-it fresh' : props.freeLeft == null ? 'clip-it' : 'clip-it metered'}
          data-testid="clip-it"
          data-free-left={props.freeLeft == null ? 'unlimited' : String(props.freeLeft)}
          title={tr('clip.title')}
          aria-label={aria}
          aria-describedby={props.intro ? 'clip-tip' : undefined}
          onClick={props.onClip}
        >
          <span className="clip-mark" aria-hidden="true">
            <i className="clip-dot" />
            <svg viewBox="0 0 24 24" width="22" height="22">
              <circle cx="6" cy="7" r="2.6" fill="none" stroke="currentColor" strokeWidth="2" />
              <circle cx="6" cy="17" r="2.6" fill="none" stroke="currentColor" strokeWidth="2" />
              <path d="M8.6 8.8 20 19.2M8.6 15.2 20 4.8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </span>
          <span data-testid="clip-label">{label}</span>
          {props.freeLeft == null ? <span className="clip-secs">30s</span> : null}
        </button>
      </div>
    </>
  );
}
