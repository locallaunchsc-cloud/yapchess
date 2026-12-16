import { Component, type ReactNode } from 'react';
import { t } from '../shared/i18n';

type State = { failed: boolean };

/** Last resort when a render throws. A reload is the whole recovery. */
export class CrashBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="center-screen crash" data-testid="crash">
        <h1>{t('crash.title')}</h1>
        <button type="button" className="primary" data-testid="crash-reload" onClick={() => window.location.reload()}>
          {t('crash.reload')}
        </button>
      </main>
    );
  }
}
