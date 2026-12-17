import { useT } from './i18n';

export function HomeIcon() {
  return (
    <svg className="home-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1v-9.5Z" fill="currentColor" />
    </svg>
  );
}

/** Logo and Home share one tap handler so a live-game confirm arms both. */
export function HomeBar(props: { armed: boolean; onHome: () => void }) {
  const tr = useT();
  const label = props.armed ? tr('game.homeConfirm') : tr('game.home');
  return (
    <div className="home-bar">
      <button type="button" className="brand-home" data-testid="home-logo" onClick={props.onHome}>
        Yap<span>Chess</span>
      </button>
      <button
        type="button"
        className={props.armed ? 'home-btn armed' : 'home-btn'}
        data-testid="btn-home"
        data-confirm={props.armed ? '1' : '0'}
        aria-label={label}
        onClick={props.onHome}
      >
        <HomeIcon />
        <span>{label}</span>
      </button>
    </div>
  );
}

export function HomeButton(props: { testId: string; onHome: () => void }) {
  const tr = useT();
  return (
    <button type="button" className="home-btn" data-testid={props.testId} onClick={props.onHome}>
      <HomeIcon />
      <span>{tr('game.home')}</span>
    </button>
  );
}
