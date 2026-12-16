import { createContext, useContext, type ReactNode } from 'react';
import { useT } from './i18n';
import { micHelpKey, type MicKind } from './mic';

const MicUi = createContext<{ kind: MicKind | null; turnOn: () => void; opponentOff: boolean }>({
  kind: null,
  turnOn: () => undefined,
  opponentOff: false,
});

export function MicUiProvider({
  kind,
  opponentOff,
  turnOn,
  children,
}: {
  kind: MicKind | null;
  opponentOff: boolean;
  turnOn: () => void;
  children: ReactNode;
}) {
  return <MicUi.Provider value={{ kind, opponentOff, turnOn }}>{children}</MicUi.Provider>;
}

export function MicBannerSlot() {
  const { kind, turnOn } = useContext(MicUi);
  const tr = useT();
  if (!kind) return null;
  const detail =
    kind === 'denied'
      ? `${tr('mic.deniedLead')} ${tr(micHelpKey(navigator.userAgent))}`
      : kind === 'missing'
        ? tr('mic.noDevice')
        : kind === 'insecure'
          ? tr('mic.https')
          : tr('mic.turnOnHint');
  return (
    <div className="mic-banner" data-testid="mic-banner" data-mic-kind={kind}>
      <button type="button" className="primary xl" data-testid="enable-mic" onClick={turnOn}>
        {tr('mic.turnOn')}
      </button>
      <p className="mic-help" data-testid="mic-help">
        {detail}
      </p>
    </div>
  );
}

export function OpponentMicSlot() {
  const { opponentOff } = useContext(MicUi);
  const tr = useT();
  if (!opponentOff) return null;
  return (
    <p className="mic-off-note" data-testid="opponent-mic-off">
      {tr('mic.oppOff')}
    </p>
  );
}
