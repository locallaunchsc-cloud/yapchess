import { normalizeCreatorCode } from '../shared/creator';
import { sanitizeCreatorLabel, type CreatorBook } from './creators';

export type ClaimResult =
  | { ok: true; code: string; link: string; status: 'created' | 'reused' | 'suffixed'; name: string }
  | { ok: false; reason: string };

function labelKey(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Turn a creator's name into a code: letters and digits, uppercase, at most 16 characters. */
export function codeFromName(name: string): string | null {
  const folded = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const raw = folded.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (raw.length < 3) return null;
  return raw.slice(0, 16);
}

/**
 * Self-serve claim. Reuses an existing code only when its label is the same name;
 * otherwise appends a short numeric suffix. Uses CreatorBook.create so the code
 * is attributed exactly like codes made on /stats.
 */
export function claimCreatorCode(book: CreatorBook, rawName: unknown, origin: string): ClaimResult {
  const name = sanitizeCreatorLabel(rawName);
  if (!name) return { ok: false, reason: 'Enter your name.' };
  const base = codeFromName(name);
  if (!base) return { ok: false, reason: 'Use a name with at least 3 letters or numbers.' };
  const link = (code: string) => origin.replace(/\/$/, '') + '/?ref=' + code;
  const rows = book.snapshot();
  const existing = rows.find((row) => row.code === base);
  if (!existing) {
    const made = book.create(base, name);
    if (!made.ok) return { ok: false, reason: made.reason };
    return { ok: true, code: made.code, link: link(made.code), status: 'created', name };
  }
  if (existing.label && labelKey(existing.label) === labelKey(name)) {
    return { ok: true, code: base, link: link(base), status: 'reused', name };
  }
  for (let n = 2; n < 1000; n += 1) {
    const suffix = String(n);
    const candidate = normalizeCreatorCode(base.slice(0, 16 - suffix.length) + suffix);
    if (!candidate) continue;
    const taken = rows.find((row) => row.code === candidate);
    if (taken) {
      if (taken.label && labelKey(taken.label) === labelKey(name)) {
        return { ok: true, code: candidate, link: link(candidate), status: 'reused', name };
      }
      continue;
    }
    const made = book.create(candidate, name);
    if (made.ok) return { ok: true, code: made.code, link: link(made.code), status: 'suffixed', name };
  }
  return { ok: false, reason: 'That name is taken. Try a different name or your channel handle.' };
}

/** True when claiming this name would add a new code (used to cap new codes). */
export function wouldCreateCreatorCode(book: CreatorBook, rawName: unknown): boolean {
  const name = sanitizeCreatorLabel(rawName);
  const base = codeFromName(name);
  if (!name || !base) return false;
  const rows = book.snapshot();
  const same = (label: string) => Boolean(label) && labelKey(label) === labelKey(name);
  const existing = rows.find((row) => row.code === base);
  if (!existing || same(existing.label)) return !existing;
  for (let n = 2; n < 1000; n += 1) {
    const suffix = String(n);
    const candidate = normalizeCreatorCode(base.slice(0, 16 - suffix.length) + suffix);
    if (!candidate) continue;
    const taken = rows.find((row) => row.code === candidate);
    if (!taken) return true;
    if (same(taken.label)) return false;
  }
  return false;
}

/** Simple in-memory sliding-window limiter. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  allow(key: string): boolean {
    const t = this.now();
    const recent = (this.hits.get(key) ?? []).filter((at) => t - at < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(t);
    this.hits.set(key, recent);
    if (this.hits.size > 5000) {
      for (const [k, v] of this.hits) if (!v.some((at) => t - at < this.windowMs)) this.hits.delete(k);
    }
    return true;
  }
}

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch);
}

export function renderCreatorPage(opts: { result?: ClaimResult; name?: string } = {}): string {
  const result = opts.result;
  let panel = '';
  if (result?.ok) {
    const note =
      result.status === 'reused'
        ? '<p class="note">Welcome back. This is the link already made for ' + esc(result.name) + '.</p>'
        : result.status === 'suffixed'
          ? '<p class="note">That name was already taken by another creator, so we added a number to the end. Your code is <strong>' + esc(result.code) + '</strong>.</p>'
          : '';
    panel = '<section class="result" data-testid="creator-result">' + note +
      '<p class="lead">Hey ' + esc(result.name) + ', post this as your YapChess link:</p>' +
      '<div class="linkrow"><input id="creator-link" data-testid="creator-link" readonly value="' + esc(result.link) + '" aria-label="Your YapChess link"><button type="button" id="copy-link" data-testid="copy-link">Copy</button></div>' +
      '<p class="small">Anyone who opens YapChess from this link and later subscribes to YapChess+ counts for you.</p>' +
      '</section>';
  } else if (result && !result.ok) {
    panel = '<p class="error" data-testid="creator-error">' + esc(result.reason) + '</p>';
  }
  const form = result?.ok
    ? ''
    : '<form method="post" action="/creator" class="claim">' +
      '<label for="name">What\'s your name?</label>' +
      '<div class="linkrow"><input id="name" name="name" maxlength="40" required autocomplete="nickname" placeholder="Your creator name" value="' + esc(opts.name ?? '') + '"><button type="submit">Get my link</button></div>' +
      '</form>';
  return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n' +
'<title>YapChess Creators: earn 50% of YapChess+</title>\n' +
'<meta name="description" content="Chess creators: share your YapChess link and earn 50% of YapChess+ every month, about $2.50 per subscriber per month.">\n' +
'<meta name="theme-color" content="#0e0b12">\n<link rel="icon" href="/favicon.svg" type="image/svg+xml">\n' +
'<meta property="og:title" content="YapChess Creators: earn 50% of YapChess+">\n' +
'<meta property="og:description" content="Share your YapChess link and earn 50% of YapChess+ every month they stay subscribed.">\n' +
'<meta property="og:image" content="https://yapchess.onrender.com/og-v2.png">\n' +
'<style>\n' +
"@font-face{font-family:Outfit;src:url(/outfit-400.woff2) format('woff2');font-weight:400;font-display:swap}\n" +
"@font-face{font-family:Outfit;src:url(/outfit-700.woff2) format('woff2');font-weight:700;font-display:swap}\n" +
"@font-face{font-family:Syne;src:url(/syne-800.woff2) format('woff2');font-weight:800;font-display:swap}\n" +
'*{box-sizing:border-box}\n' +
'body{margin:0;background:#0e0b12;color:#f6f1ea;font-family:Outfit,"Noto Sans",sans-serif;line-height:1.5}\n' +
'main{width:min(560px,calc(100% - 32px));margin:0 auto;padding:28px 0 48px}\n' +
'.brand{font-family:Syne,Outfit,sans-serif;font-weight:800;font-size:26px;letter-spacing:-0.04em}\n' +
'.brand span{color:#d6ff4a}\n' +
'.kicker{color:#ff4d8d;font-weight:700;margin:22px 0 4px;text-transform:uppercase;letter-spacing:.08em;font-size:13px}\n' +
'h1,h2{font-family:Syne,Outfit,sans-serif;font-weight:800;letter-spacing:-0.04em;margin:0}\n' +
'h1{font-size:34px;line-height:1.08}\n' +
'h2{font-size:20px;margin-bottom:8px}\n' +
'.sub{color:#b7abbf;font-size:17px}\n' +
'.card{background:#211a2e;border:1px solid #3a2e4d;border-radius:20px;padding:20px;margin-top:18px}\n' +
'.deal{border-color:#d6ff4a}\n' +
'.big{font-family:Syne,sans-serif;font-weight:800;font-size:44px;color:#d6ff4a;line-height:1;margin:4px 0}\n' +
'ol{padding-left:22px;margin:8px 0 0}li{margin:6px 0}\n' +
'label{display:block;font-weight:700;margin-bottom:8px}\n' +
'.linkrow{display:flex;gap:8px;flex-wrap:wrap}\n' +
'input{flex:1 1 200px;min-width:0;background:#0e0b12;color:#f6f1ea;border:1px solid #3a2e4d;border-radius:12px;padding:12px 14px;font:inherit;font-size:16px}\n' +
'input:focus{outline:2px solid #d6ff4a}\n' +
'button{background:#d6ff4a;color:#172000;border:0;border-radius:999px;padding:12px 18px;font:inherit;font-weight:700;cursor:pointer}\n' +
'.result .lead{font-size:19px;font-weight:700;margin-top:0}\n' +
'.result input{font-family:ui-monospace,monospace;font-size:15px}\n' +
'.note{background:#140e1c;border-left:3px solid #8b7cff;padding:8px 12px;border-radius:8px}\n' +
'.error{color:#ff4d8d;font-weight:700}\n' +
'.small,footer{color:#b7abbf;font-size:14px}\n' +
'a{color:#d6ff4a}\n' +
'footer{margin-top:28px;text-align:center}\n' +
'</style></head>\n<body><main>\n' +
'  <div class="brand">Yap<span>Chess</span> <span style="color:#b7abbf">Creators</span></div>\n' +
'  <p class="kicker">Creator program</p>\n' +
'  <h1>Share YapChess. Earn 50% of YapChess+.</h1>\n' +
'  <p class="sub">YapChess matches you with a random chess player and lets you talk to them by voice while you play. No account, no Elo.</p>\n' +
'  <section class="card deal">\n    <h2>The deal</h2>\n    <div class="big">50%</div>\n' +
"    <p>When someone signs up for YapChess+ through your link, you get <strong>50% of it every month they stay subscribed</strong>. This is recurring, not a one-time payment.</p>\n" +
"    <p>YapChess+ is $5/month, so that's <strong>about $2.50 per subscriber every month</strong>.</p>\n  </section>\n" +
'  <section class="card">\n    <h2>How it works</h2>\n    <ol>\n' +
'      <li>Enter your name below to get your personal YapChess link.</li>\n' +
'      <li>Post it as your YapChess link: in your bio, videos, streams, or posts.</li>\n' +
'      <li>Earn 50% for every YapChess+ subscriber who came through your link, every month.</li>\n' +
'    </ol>\n  </section>\n' +
'  <section class="card" id="claim">\n    ' + panel + '\n    ' + form + '\n  </section>\n' +
'  <footer><a href="/">Play YapChess</a></footer>\n</main>\n' +
"<script>\n(function(){var b=document.getElementById('copy-link');if(!b)return;b.addEventListener('click',function(){var i=document.getElementById('creator-link');var done=function(){b.textContent='Copied!';setTimeout(function(){b.textContent='Copy'},1800)};if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(i.value).then(done,function(){i.select();document.execCommand('copy');done()})}else{i.select();document.execCommand('copy');done()}})})();\n<\/script>\n</body></html>";
}
