import { isRtl, tLocale, type Locale } from './i18n';

export function fillIndexHtml(html: string, locale: Locale, publicUrl: string): string {
  return html
    .replaceAll('__LANG__', escapeHtml(locale))
    .replaceAll('__DIR__', isRtl(locale) ? 'rtl' : 'ltr')
    .replaceAll('__TITLE__', escapeHtml(tLocale(locale, 'meta.title')))
    .replaceAll('__DESCRIPTION__', escapeHtml(tLocale(locale, 'meta.description')))
    .replaceAll('__OG_DESCRIPTION__', escapeHtml(tLocale(locale, 'meta.ogDescription')))
    .replaceAll('__OG_ALT__', escapeHtml(tLocale(locale, 'meta.ogAlt')))
    .replaceAll('__PUBLIC_URL__', publicUrl);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] ?? ch);
}
