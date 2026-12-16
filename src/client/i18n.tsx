import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  getActiveLocale,
  isRtl,
  LANG_STORAGE_KEY,
  LOCALE_LABELS,
  LOCALES,
  pickLocale,
  setActiveLocale,
  t,
  type Locale,
  type MessageKey,
  type Vars,
} from '../shared/i18n';

const I18nContext = createContext<{ locale: Locale; setLocale: (locale: Locale) => void }>({
  locale: 'en',
  setLocale: () => undefined,
});

function detectInitial(): Locale {
  const params = new URLSearchParams(window.location.search);
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(LANG_STORAGE_KEY);
  } catch {
    saved = null;
  }
  const languages = navigator.languages?.length ? [...navigator.languages] : [navigator.language];
  return pickLocale({ override: params.get('lang'), saved, languages });
}

function persist(locale: Locale) {
  try {
    localStorage.setItem(LANG_STORAGE_KEY, locale);
  } catch {
    /* private mode */
  }
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${LANG_STORAGE_KEY}=${encodeURIComponent(locale)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

function setMeta(attr: 'name' | 'property', key: string, content: string) {
  const node = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (node) node.setAttribute('content', content);
}

function applyDocument(locale: Locale) {
  document.documentElement.lang = locale;
  document.documentElement.dir = isRtl(locale) ? 'rtl' : 'ltr';
  document.title = t('meta.title');
  setMeta('name', 'description', t('meta.description'));
  setMeta('property', 'og:title', t('meta.title'));
  setMeta('name', 'twitter:title', t('meta.title'));
  setMeta('property', 'og:description', t('meta.ogDescription'));
  setMeta('name', 'twitter:description', t('meta.ogDescription'));
  setMeta('property', 'og:image:alt', t('meta.ogAlt'));
  setMeta('name', 'twitter:image:alt', t('meta.ogAlt'));
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => {
    const initial = detectInitial();
    setActiveLocale(initial);
    return initial;
  });
  if (getActiveLocale() !== locale) setActiveLocale(locale);

  useEffect(() => {
    persist(locale);
    applyDocument(locale);
  }, [locale]);

  const setLocale = (next: Locale) => {
    setActiveLocale(next);
    setLocaleState(next);
    const url = new URL(window.location.href);
    url.searchParams.set('lang', next);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  };

  const value = useMemo(() => ({ locale, setLocale }), [locale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}

export function useT() {
  const { locale } = useContext(I18nContext);
  return (key: MessageKey, vars?: Vars) => {
    void locale;
    return t(key, vars);
  };
}

export function LanguagePicker() {
  const { locale, setLocale } = useI18n();
  const tr = useT();
  const [open, setOpen] = useState(false);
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
    <div className="lang-dock" ref={wrapRef}>
      <button
        type="button"
        className="lang-open"
        data-testid="lang-open"
        aria-label={tr('lang.choose')}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((value) => !value)}
      >
        <Globe />
      </button>
      {open ? (
        <div className="lang-menu" role="listbox" aria-label={tr('lang.menu')} data-testid="lang-menu">
          {LOCALES.map((code) => (
            <button
              key={code}
              type="button"
              role="option"
              aria-selected={code === locale}
              className={code === locale ? 'on' : undefined}
              data-testid={`lang-${code}`}
              onClick={() => {
                setLocale(code);
                setOpen(false);
              }}
            >
              {LOCALE_LABELS[code]}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Globe() {
  return (
    <svg className="globe-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8.25" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <ellipse cx="12" cy="12" rx="3.4" ry="8.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M4 12h16M5.2 8.2h13.6M5.2 15.8h13.6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
