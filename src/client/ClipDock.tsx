type ClipFile = { blob: Blob; mime: string; ext: string };

type Props = {
  intro: boolean;
  clipsOn: boolean;
  opponentOnly: boolean;
  confirm: { message: string; file: ClipFile | null; actions: boolean } | null;
  upgrade: boolean;
  onClip: () => void;
  onDismissIntro: () => void;
  onDownload: () => void;
  onShare: () => void;
  onCloseConfirm: () => void;
  onCloseUpgrade: () => void;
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
          className={props.intro ? 'clip-it fresh' : 'clip-it'}
          data-testid="clip-it"
          title="Save the last 30 seconds"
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
          <span>Clip it</span>
          <span className="clip-secs">30s</span>
        </button>
      </div>
      {props.upgrade ? (
        <div className="plus-prompt" data-testid="plus-prompt" role="dialog" aria-modal="true" aria-labelledby="plus-title">
          <div className="plus-card">
            <p className="kicker">YapChess+</p>
            <h2 id="plus-title">Clips are part of Plus</h2>
            <p>Clip it saves the last 30 seconds of the board and both voices. That feature sits behind YapChess+.</p>
            <button type="button" className="primary" data-testid="plus-close" onClick={props.onCloseUpgrade}>
              Not now
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
