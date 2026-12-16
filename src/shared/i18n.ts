import ar from './locales/ar.json';
import de from './locales/de.json';
import en from './locales/en.json';
import es from './locales/es.json';
import fr from './locales/fr.json';
import hi from './locales/hi.json';
import id from './locales/id.json';
import it from './locales/it.json';
import nl from './locales/nl.json';
import pl from './locales/pl.json';
import ptBR from './locales/pt-BR.json';
import ptPT from './locales/pt-PT.json';
import ru from './locales/ru.json';
import tr from './locales/tr.json';

export const LOCALES = ['en', 'pt-PT', 'pt-BR', 'es', 'fr', 'de', 'it', 'ru', 'tr', 'pl', 'nl', 'hi', 'id', 'ar'] as const;
export type Locale = (typeof LOCALES)[number];
export type MessageKey = keyof typeof en;
export type Vars = Record<string, string | number>;

export const LOCALE_LABELS: Record<Locale, string> = {
  en: 'English',
  'pt-PT': 'Português (Portugal)',
  'pt-BR': 'Português (Brasil)',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  it: 'Italiano',
  ru: 'Русский',
  tr: 'Türkçe',
  pl: 'Polski',
  nl: 'Nederlands',
  hi: 'हिन्दी',
  id: 'Bahasa Indonesia',
  ar: 'العربية',
};

export const LANG_STORAGE_KEY = 'yapchess-lang';

const catalogs = {
  en,
  'pt-PT': ptPT,
  'pt-BR': ptBR,
  es,
  fr,
  de,
  it,
  ru,
  tr,
  pl,
  nl,
  hi,
  id,
  ar,
} satisfies Record<Locale, Record<MessageKey, string>>;

export const dictionaries: Record<Locale, Record<MessageKey, string>> = catalogs;

const ALIAS: Record<string, Locale> = {
  en: 'en',
  pt: 'pt-PT',
  'pt-pt': 'pt-PT',
  'pt-br': 'pt-BR',
  es: 'es',
  fr: 'fr',
  de: 'de',
  it: 'it',
  ru: 'ru',
  tr: 'tr',
  pl: 'pl',
  nl: 'nl',
  hi: 'hi',
  id: 'id',
  ar: 'ar',
};

let active: Locale = 'en';

export function setActiveLocale(locale: Locale): void {
  active = locale;
}

export function getActiveLocale(): Locale {
  return active;
}

export function isRtl(locale: Locale): boolean {
  return locale === 'ar';
}

export function matchLocale(tag: string | null | undefined): Locale | null {
  if (!tag) return null;
  const norm = tag.trim().replace(/_/g, '-').toLowerCase();
  if (!norm || norm === '*') return null;
  if (ALIAS[norm]) return ALIAS[norm];
  const primary = norm.split('-')[0];
  return primary ? (ALIAS[primary] ?? null) : null;
}

export function pickLocale(input: { override?: string | null; saved?: string | null; languages?: readonly string[] }): Locale {
  const override = matchLocale(input.override);
  if (override) return override;
  const saved = matchLocale(input.saved);
  if (saved) return saved;
  for (const language of input.languages ?? []) {
    const hit = matchLocale(language);
    if (hit) return hit;
  }
  return 'en';
}

export function parseAcceptLanguage(header: string | null | undefined): string[] {
  if (!header) return [];
  return header
    .split(',')
    .map((part) => {
      const [tag, ...params] = part.trim().split(';');
      const qParam = params.find((item) => item.trim().toLowerCase().startsWith('q='));
      const q = qParam ? Number(qParam.trim().slice(2)) : 1;
      return { tag: tag?.trim() ?? '', q: Number.isFinite(q) ? q : 0 };
    })
    .filter((item) => item.tag && item.q > 0)
    .sort((a, b) => b.q - a.q)
    .map((item) => item.tag);
}

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const raw = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

export function localeFromHints(input: { query?: string | null; cookie?: string | null; accept?: string | null }): Locale {
  return pickLocale({
    override: input.query,
    saved: input.cookie,
    languages: parseAcceptLanguage(input.accept),
  });
}

export function interpolate(template: string, vars?: Vars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (full, name: string) => {
    const value = vars[name];
    return value == null ? full : String(value);
  });
}

export function hasMessageKey(key: string): key is MessageKey {
  return Object.prototype.hasOwnProperty.call(en, key);
}

export function tLocale(locale: Locale, key: MessageKey, vars?: Vars): string {
  const dict = catalogs[locale];
  const template = dict[key] || catalogs.en[key] || key;
  return interpolate(template, vars);
}

export function t(key: MessageKey, vars?: Vars): string {
  return tLocale(active, key, vars);
}

export function translateKey(key: string | undefined, fallback: MessageKey): string {
  if (key && hasMessageKey(key)) return t(key);
  return t(fallback);
}
