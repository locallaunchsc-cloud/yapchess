import { useEffect, useRef, useState } from 'react';
import type { MessageKey } from '../shared/i18n';
import { BOARD_THEMES, type BoardThemeId } from './board-theme';
import { useT } from './i18n';
import { PIECE_SETS, type PieceSetId } from './pieces';
import { LAYOUTS, loadLayout, saveLayout, type LayoutId } from './layout';

type Props = {
  theme: BoardThemeId;
  pieceSet: PieceSetId;
  soundOn: boolean;
  onTheme: (id: BoardThemeId) => void;
  onPieceSet: (id: PieceSetId) => void;
  onSound: () => void;
  entitled: boolean;
  onLocked: () => void;
};

export function Settings({ theme, pieceSet, soundOn, onTheme, onPieceSet, onSound, entitled, onLocked }: Props) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const [layout, setLayout] = useState<LayoutId>(() => loadLayout());
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="settings-wrap" ref={wrapRef}>
      <button
        type="button"
        className="texty gear"
        data-testid="btn-settings"
        aria-expanded={open}
        aria-controls="board-settings"
        onClick={() => setOpen((value) => !value)}
      >
        <Gear />
        {tr('settings.label')}
      </button>
      {open ? (
        <div className="settings" id="board-settings" data-testid="settings-panel" role="dialog" aria-label={tr('settings.label')}>
          <p className="settings-label">{tr('settings.layout')}</p>
          <div className="layout-grid" role="group" aria-label={tr('settings.layout')}>
            {LAYOUTS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={layout === entry.id ? 'theme layout-choice on' : 'theme layout-choice'}
                data-testid={`layout-${entry.id}`}
                aria-pressed={layout === entry.id}
                onClick={() => {
                  saveLayout(entry.id);
                  setLayout(entry.id);
                }}
              >
                <span className="layout-swatch" aria-hidden="true" style={{ background: entry.swatch[0] }}>
                  <i style={{ background: entry.swatch[1] }} />
                </span>
                {tr(`layout.${entry.id}` as MessageKey)}
              </button>
            ))}
          </div>
          <p className="settings-label">{tr('settings.board')}</p>
          <div className="theme-grid" role="group" aria-label={tr('settings.theme')}>
            {BOARD_THEMES.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={theme === entry.id ? 'theme on' : 'theme'}
                data-testid={`theme-${entry.id}`}
                aria-pressed={theme === entry.id}
                onClick={() => onTheme(entry.id)}
              >
                <span className="checker" aria-hidden="true">
                  <i style={{ background: entry.light }} />
                  <i style={{ background: entry.dark }} />
                  <i style={{ background: entry.dark }} />
                  <i style={{ background: entry.light }} />
                </span>
                {tr(`theme.${entry.id}` as MessageKey)}
              </button>
            ))}
          </div>
          <p className="settings-label">{tr('settings.pieces')}</p>
          <div className="theme-grid" role="group" aria-label={tr('settings.pieceSet')}>
            {PIECE_SETS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={pieceSet === entry.id ? 'theme on' : 'theme'}
                data-testid={`pieces-${entry.id}`}
                aria-pressed={pieceSet === entry.id}
                onClick={() => {
                  if (!entitled && entry.id !== pieceSet) {
                    onLocked();
                    return;
                  }
                  onPieceSet(entry.id);
                }}
              >
                {tr(`pieces.${entry.id}` as MessageKey)}
              </button>
            ))}
          </div>
          <button type="button" className="texty sound-toggle" data-testid="btn-sound" aria-pressed={soundOn} onClick={onSound}>
            {tr(soundOn ? 'settings.soundsOn' : 'settings.soundsOff')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Gear() {
  return (
    <svg className="gear-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M10.8 2.6h2.4l.4 2.2a7.6 7.6 0 0 1 1.8.8l2-1.1 1.7 1.7-1.1 2c.3.6.6 1.2.8 1.8l2.2.4v2.4l-2.2.4a7.6 7.6 0 0 1-.8 1.8l1.1 2-1.7 1.7-2-1.1a7.6 7.6 0 0 1-1.8.8l-.4 2.2h-2.4l-.4-2.2a7.6 7.6 0 0 1-1.8-.8l-2 1.1-1.7-1.7 1.1-2a7.6 7.6 0 0 1-.8-1.8l-2.2-.4V9.8l2.2-.4c.2-.6.5-1.2.8-1.8l-1.1-2 1.7-1.7 2 1.1c.6-.3 1.2-.6 1.8-.8l.4-2.2Zm1.2 6.1a3.3 3.3 0 1 0 0 6.6 3.3 3.3 0 0 0 0-6.6Z"
      />
    </svg>
  );
}
