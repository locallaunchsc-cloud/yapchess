import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { applyBoardTheme, loadBoardTheme } from './board-theme';
import { applyLayout, loadLayout } from './layout';

applyBoardTheme(loadBoardTheme());
applyLayout(loadLayout());
import '@fontsource/syne/700.css';
import '@fontsource/syne/800.css';
import '@fontsource/outfit/400.css';
import '@fontsource/outfit/500.css';
import '@fontsource/outfit/700.css';
import { App } from './App';
import { CrashBoundary } from './crash';
import { I18nProvider, LanguagePicker } from './i18n';
import './styles.css';
import './layouts.css';
import './plus-offer.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');

createRoot(root).render(
  <StrictMode>
    <I18nProvider>
      <LanguagePicker />
      <CrashBoundary>
        <App />
      </CrashBoundary>
    </I18nProvider>
  </StrictMode>,
);
