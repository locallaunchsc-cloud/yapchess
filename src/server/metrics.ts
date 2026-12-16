import crypto from 'node:crypto';
import fs from 'node:fs';
import { commissionPercentLabel, creatorEarnings } from '../shared/creator';
import type { CreatorRow } from './creators';
import { DebouncedFile } from './persist';

export const FEATURES = ['skill', 'rooms', 'clips', 'review'] as const;
export type FeatureName = (typeof FEATURES)[number];

type Day = {
  date: string;
  started: number;
  finished: number;
  lengthMs: number;
  returned: number;
  features: Record<FeatureName, number>;
  unique: number;
};

export type StatsSnapshot = {
  today: string;
  gamesStarted: number;
  gamesFinished: number;
  uniquePlayers: number;
  averageGameSec: number | null;
  returned: number;
  yesterdayUnique: number;
  returnRate: number | null;
  features: Record<FeatureName, number>;
  history: Day[];
  persisted: boolean;
};

const EMPTY_FEATURES = (): Record<FeatureName, number> => ({ skill: 0, rooms: 0, clips: 0, review: 0 });

function dayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function hashId(salt: string, anon: string): string {
  return crypto.createHash('sha256').update(salt).update('\0').update(anon).digest('hex');
}

export function tokenMatches(provided: string, expected: string): boolean {
  if (!expected || !provided) return false;
  const left = crypto.createHash('sha256').update(provided).digest();
  const right = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(left, right);
}

/** HttpOnly cookie value. It is not the token. */
export function statsSeal(token: string): string {
  return crypto.createHmac('sha256', token).update('yapchess-stats-v1').digest('base64url');
}

export function sealMatches(provided: string, token: string): boolean {
  if (!provided || !token) return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(statsSeal(token));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

export class DailyMetrics {
  private today = '';
  private saltToday = '';
  private saltYesterday = '';
  private seenToday = new Set<string>();
  private seenYesterday = new Set<string>();
  private started = 0;
  private finished = 0;
  private lengthMs = 0;
  private returned = 0;
  private features = EMPTY_FEATURES();
  private history: Day[] = [];
  private persisted = false;

  private readonly disk: DebouncedFile | null;

  constructor(
    private readonly now: () => number,
    private readonly file?: string,
  ) {
    this.disk = file ? new DebouncedFile(file) : null;
    this.saltToday = crypto.randomBytes(16).toString('hex');
    this.saltYesterday = crypto.randomBytes(16).toString('hex');
    this.today = dayKey(this.now());
    this.load();
  }

  flush(): Promise<void> {
    return this.disk?.flush() ?? Promise.resolve();
  }

  visit(anon: string) {
    const id = anon.trim().slice(0, 80);
    if (id.length < 8) return;
    this.roll();
    const todayHash = hashId(this.saltToday, id);
    if (this.seenToday.has(todayHash)) return;
    this.seenToday.add(todayHash);
    if (this.seenYesterday.has(hashId(this.saltYesterday, id))) this.returned += 1;
    this.save();
  }

  gameStarted() {
    this.roll();
    this.started += 1;
    this.save();
  }

  gameFinished(durationMs: number) {
    this.roll();
    this.finished += 1;
    if (Number.isFinite(durationMs) && durationMs > 0) this.lengthMs += durationMs;
    this.save();
  }

  use(feature: FeatureName) {
    this.roll();
    this.features[feature] += 1;
    this.save();
  }

  snapshot(): StatsSnapshot {
    this.roll();
    const yesterday = this.history.at(-1);
    return {
      today: this.today,
      gamesStarted: this.started,
      gamesFinished: this.finished,
      uniquePlayers: this.seenToday.size,
      averageGameSec: this.finished > 0 ? Math.round(this.lengthMs / this.finished / 1000) : null,
      returned: this.returned,
      yesterdayUnique: this.seenYesterday.size,
      returnRate: this.seenYesterday.size > 0 ? this.returned / this.seenYesterday.size : null,
      features: { ...this.features },
      history: yesterday ? [...this.history] : [...this.history],
      persisted: this.persisted,
    };
  }

  private roll() {
    const day = dayKey(this.now());
    if (day === this.today) return;
    this.history.push({
      date: this.today,
      started: this.started,
      finished: this.finished,
      lengthMs: this.lengthMs,
      returned: this.returned,
      features: { ...this.features },
      unique: this.seenToday.size,
    });
    this.history = this.history.slice(-14);
    this.saltYesterday = this.saltToday;
    this.seenYesterday = this.seenToday;
    this.today = day;
    this.saltToday = crypto.randomBytes(16).toString('hex');
    this.seenToday = new Set();
    this.started = 0;
    this.finished = 0;
    this.lengthMs = 0;
    this.returned = 0;
    this.features = EMPTY_FEATURES();
    this.save();
  }

  private load() {
    if (!this.file) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<Stored>;
      if (!raw?.today || !raw.saltToday) return;
      this.history = Array.isArray(raw.history) ? raw.history.slice(-14) : [];
      const today = dayKey(this.now());
      if (raw.today === today && raw.saltYesterday) {
        this.today = raw.today;
        this.saltToday = raw.saltToday;
        this.saltYesterday = raw.saltYesterday;
        this.seenToday = new Set(raw.seenToday ?? []);
        this.seenYesterday = new Set(raw.seenYesterday ?? []);
        this.started = raw.started ?? 0;
        this.finished = raw.finished ?? 0;
        this.lengthMs = raw.lengthMs ?? 0;
        this.returned = raw.returned ?? 0;
        this.features = { ...EMPTY_FEATURES(), ...raw.features };
        this.persisted = true;
        return;
      }
      const previous = new Date(this.now());
      previous.setUTCDate(previous.getUTCDate() - 1);
      const yesterday = previous.toISOString().slice(0, 10);
      if (!this.history.some((day) => day.date === raw.today)) {
        this.history.push({
          date: raw.today,
          started: raw.started ?? 0,
          finished: raw.finished ?? 0,
          lengthMs: raw.lengthMs ?? 0,
          returned: raw.returned ?? 0,
          features: { ...EMPTY_FEATURES(), ...raw.features },
          unique: raw.seenToday?.length ?? 0,
        });
        this.history = this.history.slice(-14);
      }
      if (raw.today === yesterday) {
        this.saltYesterday = raw.saltToday;
        this.seenYesterday = new Set(raw.seenToday ?? []);
      }
      this.persisted = true;
    } catch {
      this.persisted = false;
    }
  }

  private save() {
    if (!this.file) return;
    const stored: Stored = {
      today: this.today,
      saltToday: this.saltToday,
      saltYesterday: this.saltYesterday,
      seenToday: [...this.seenToday],
      seenYesterday: [...this.seenYesterday],
      started: this.started,
      finished: this.finished,
      lengthMs: this.lengthMs,
      returned: this.returned,
      features: this.features,
      history: this.history,
    };
    this.disk?.write(JSON.stringify(stored), (ok) => {
      this.persisted = ok;
    });
  }
}

type Stored = {
  today: string;
  saltToday: string;
  saltYesterday: string;
  seenToday: string[];
  seenYesterday: string[];
  started: number;
  finished: number;
  lengthMs: number;
  returned: number;
  features: Record<FeatureName, number>;
  history: Day[];
};

function pct(rate: number | null): string {
  if (rate == null) return '—';
  return `${Math.round(rate * 100)}%`;
}

export function renderStatsPage(
  stats: StatsSnapshot,
  opts: { error?: string; notice?: string; creators?: CreatorRow[]; publicUrl?: string; commissionRate?: number } = {},
): string {
  const error = opts.error ?? '';
  const notice = opts.notice ?? '';
  const origin = (opts.publicUrl ?? '').replace(/\/$/, '');
  const creators = opts.creators ?? [];
  const rateLabel = commissionPercentLabel(opts.commissionRate);
  const creatorRows = creators.map((row) => {
    const link = `${origin}/?ref=${encodeURIComponent(row.code)}`;
    const earnings = creatorEarnings(row.grossCents, opts.commissionRate);
    return `<tr><td>${esc(row.code)}</td><td>${esc(row.label)}</td><td>${row.visits}</td><td>${row.players}</td><td>${row.games}</td><td>${row.checkouts}</td><td>${money(row.grossCents)}</td><td>${money(earnings)}</td><td><a href="${esc(link)}">${esc(link)}</a></td></tr>`;
  });
  const rows = [...stats.history].reverse().map((day) => {
    const avg = day.finished > 0 ? `${Math.round(day.lengthMs / day.finished / 1000)}s` : '—';
    return `<tr><td>${day.date}</td><td>${day.started}</td><td>${day.finished}</td><td>${day.unique}</td><td>${day.returned}</td><td>${avg}</td><td>${day.features.skill}/${day.features.rooms}/${day.features.clips}/${day.features.review}</td></tr>`;
  });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>YapChess stats</title>
<style>
  body { margin: 0; background: #0e0b12; color: #f6f1ea; font: 16px/1.45 Outfit, sans-serif; }
  main { max-width: 880px; margin: 0 auto; padding: 28px 18px 64px; }
  h1 { font-family: Syne, sans-serif; letter-spacing: -0.04em; }
  h1 span { color: #d6ff4a; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; }
  .card { background: #211a2e; border: 1px solid rgba(246,241,234,.12); border-radius: 16px; padding: 14px; }
  .card strong { display: block; font-size: 28px; }
  .card span { color: #b7abbf; font-size: 13px; }
  table { width: 100%; border-collapse: collapse; margin-top: 18px; }
  th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid rgba(246,241,234,.12); }
  p { color: #b7abbf; }
  .err { color: #ff4d8d; }
  .ok { color: #d6ff4a; }
  form.inline { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; margin: 12px 0 20px; }
  form.inline input { font: inherit; padding: 10px; border-radius: 12px; border: 1px solid rgba(246,241,234,.2); background: #120e18; color: inherit; }
  form.inline button, a.csv { font: inherit; padding: 10px 14px; border: 0; border-radius: 999px; background: #d6ff4a; color: #14100c; font-weight: 700; text-decoration: none; }
  a { color: #d6ff4a; }
</style></head><body><main>
<h1>Yap<span>Chess</span> stats</h1>
<p>${stats.today} UTC. No names, no ratings, no raw ids. Counts reset when this server gets a new disk.</p>
${error ? `<p class="err">${esc(error)}</p>` : ''}
${notice ? `<p class="ok">${esc(notice)}</p>` : ''}
<div class="grid">
  <div class="card"><strong>${stats.gamesStarted}</strong><span>games started</span></div>
  <div class="card"><strong>${stats.gamesFinished}</strong><span>games finished</span></div>
  <div class="card"><strong>${stats.uniquePlayers}</strong><span>unique players today</span></div>
  <div class="card"><strong>${stats.averageGameSec == null ? '—' : `${stats.averageGameSec}s`}</strong><span>average game</span></div>
  <div class="card"><strong>${pct(stats.returnRate)}</strong><span>came back from yesterday (${stats.returned}/${stats.yesterdayUnique})</span></div>
  <div class="card"><strong>${stats.features.skill}</strong><span>skill searches</span></div>
  <div class="card"><strong>${stats.features.rooms}</strong><span>room opens and joins</span></div>
  <div class="card"><strong>${stats.features.clips}</strong><span>clip recording on</span></div>
  <div class="card"><strong>${stats.features.review}</strong><span>reviews opened</span></div>
</div>
<table><thead><tr><th>Day</th><th>Started</th><th>Finished</th><th>Players</th><th>Returned</th><th>Avg</th><th>Skill/rooms/clips/review</th></tr></thead>
<tbody>${rows.join('') || '<tr><td colspan="7">No earlier days on this server yet.</td></tr>'}</tbody></table>
<h2>Creator codes</h2>
<p>Share <code>/?ref=CODE</code>. The browser stores it for Stripe Checkout. Creators earn ${rateLabel} of the gross subscription, and that share recurs on renewal.</p>
<form class="inline" method="post" action="/stats/codes" autocomplete="off">
  <label>Code <input name="code" required minlength="3" maxlength="16" pattern="[A-Za-z0-9]+" placeholder="QUEEN"></label>
  <label>Name <input name="label" maxlength="40" placeholder="Creator name"></label>
  <button type="submit">Create code</button>
  <a class="csv" href="/stats/creators.csv">Download CSV</a>
</form>
<table><thead><tr><th>Code</th><th>Name</th><th>Visits</th><th>Players</th><th>Games</th><th>Checkouts</th><th>Gross</th><th>Earnings (${rateLabel})</th><th>Link</th></tr></thead>
<tbody>${creatorRows.join('') || '<tr><td colspan="9">No creator codes yet.</td></tr>'}</tbody></table>
</main></body></html>`;
}

function money(cents: number): string {
  const abs = Math.abs(cents);
  return `$${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch);
}

export function renderStatsLogin(message = ''): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>YapChess stats</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0e0b12; color: #f6f1ea; font: 16px sans-serif; }
  form { display: grid; gap: 12px; width: min(360px, 92vw); background: #211a2e; padding: 22px; border-radius: 20px; }
  input { font: inherit; padding: 12px; border-radius: 12px; border: 1px solid rgba(246,241,234,.2); background: #120e18; color: inherit; }
  button { font: inherit; padding: 12px; border: 0; border-radius: 999px; background: #d6ff4a; color: #14100c; font-weight: 700; }
  p { color: #ff4d8d; margin: 0; }
</style></head><body>
<form method="post" action="/stats" autocomplete="off">
  <h1>Stats</h1>
  ${message ? `<p>${message}</p>` : ''}
  <label>Token <input name="token" type="password" autofocus required></label>
  <button type="submit">Show stats</button>
</form></body></html>`;
}
