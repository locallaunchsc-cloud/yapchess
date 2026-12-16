type ClipFile = { blob: Blob; mime: string; ext: string };

type Props = {
  intro: boolean;
  clipsOn: boolean;
  opponentOnly: boolean;
  /** `null` is unlimited. A number is how many free saves are left on this device. */
  freeLeft: number | null;
  confirm: { message: string; file: ClipFile | null; actions: boolean } | null;
  onClip: () => void;
  onDismissIntro: () => void;
  onDownload: () => void;
  onShare: () => void;
  onCloseConfirm: () => void;
};

export function ClipDock(props: Props) {
  return (
    <>
      <div className="clip-dock" data-testid="clip-dock">
        {props.intro ? (
          <p className="clip-tip" id="clip-tip" data-testid="clip-tip">
            Save the last 30 seconds
            <button type="button" className="clip-tip-x" onClick={props.onDismissIntro} aria-label="Dismiss tip">
              ×
            </button>
          </p>
        ) : null}
        {props.clipsOn || props.opponentOnly ? (
          <p className="clips-flag" data-testid="clips-on">
            Clips on
            <span>
              {props.opponentOnly && !props.clipsOn
                ? 'Their clip can include your voice.'
                : 'The last 30 seconds include the board and both voices.'}
            </span>
          </p>
        ) : null}
        {props.confirm ? (
          <div className="clip-confirm" data-testid="clip-confirm" role="status">
            <p>{props.confirm.message}</p>
            {props.confirm.actions ? (
              <div className="clip-confirm-actions">
                <button type="button" data-testid="clip-download" onClick={props.onDownload}>
                  Download
                </button>
                <button type="button" data-testid="clip-share" onClick={props.onShare}>
                  Share
                </button>
              </div>
            ) : null}
            <button type="button" className="clip-tip-x" data-testid="clip-confirm-close" onClick={props.onCloseConfirm} aria-label="Close">
              ×
            </button>
          </div>
        ) : null}
        <button
          type="button"
          className={props.intro ? 'clip-it fresh' : props.freeLeft == null ? 'clip-it' : 'clip-it metered'}
          data-testid="clip-it"
          data-free-left={props.freeLeft == null ? 'unlimited' : String(props.freeLeft)}
          title="Save the last 30 seconds"
          aria-label={props.freeLeft == null ? 'Clip it, save the last 30 seconds' : `Clip it, ${props.freeLeft} free left`}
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
          <span data-testid="clip-label">{props.freeLeft == null ? 'Clip it' : `Clip it · ${props.freeLeft} free left`}</span>
          {props.freeLeft == null ? <span className="clip-secs">30s</span> : null}
        </button>
      </div>
    </>
  );
}
