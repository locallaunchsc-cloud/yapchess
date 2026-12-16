import { normalizeCreatorCode } from '../shared/creator';

const KEY = 'yapchess-ref';

/** Remember ?ref= for this browser. The code is what Checkout metadata will send. */
export function captureCreatorRef(): string | null {
  if (typeof window === 'undefined') return null;
  const incoming = normalizeCreatorCode(new URLSearchParams(window.location.search).get('ref') ?? '');
  if (incoming) {
    try {
      localStorage.setItem(KEY, incoming);
    } catch {
      /* private mode still has the cookie below */
    }
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${KEY}=${incoming}; Path=/; Max-Age=15552000; SameSite=Lax${secure}`;
    const url = new URL(window.location.href);
    url.searchParams.delete('ref');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }
  return loadCreatorRef();
}

export function loadCreatorRef(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = normalizeCreatorCode(localStorage.getItem(KEY) ?? '');
    if (stored) return stored;
  } catch {
    /* fall through to the cookie */
  }
  const match = document.cookie.match(/(?:^|; )yapchess-ref=([^;]*)/);
  return normalizeCreatorCode(match ? decodeURIComponent(match[1]) : '');
}
