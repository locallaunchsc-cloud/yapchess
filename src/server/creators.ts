import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { creatorEarnings, normalizeCreatorCode, parseCreatorCommissionRate } from '../shared/creator';

export type CreatorRow = {
  code: string;
  label: string;
  createdAt: string;
  visits: number;
  players: number;
  games: number;
  checkouts: number;
  /** Gross subscription amount attributed to this code, in cents. */
  grossCents: number;
};

type StoredCode = CreatorRow & { playerHashes: string[]; seenToday: string[] };

type Stored = {
  salt: string;
  day: string;
  codes: StoredCode[];
};

function dayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function hashAnon(salt: string, anon: string): string {
  return crypto.createHash('sha256').update(salt).update('\0').update(anon).digest('hex');
}

export function sanitizeCreatorLabel(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40);
}

export class CreatorBook {
  private salt = crypto.randomBytes(16).toString('hex');
  private day = '';
  private codes: StoredCode[] = [];

  constructor(
    private readonly now: () => number,
    private readonly file?: string,
  ) {
    this.day = dayKey(this.now());
    this.load();
  }

  has(code: string): boolean {
    const normalized = normalizeCreatorCode(code);
    return normalized != null && this.codes.some((entry) => entry.code === normalized);
  }

  create(rawCode: unknown, rawLabel: unknown): { ok: true; created: boolean; code: string } | { ok: false; reason: string } {
    const code = normalizeCreatorCode(rawCode);
    if (!code) return { ok: false, reason: 'Use 3 to 16 letters or numbers.' };
    const existing = this.codes.find((entry) => entry.code === code);
    if (existing) return { ok: true, created: false, code };
    this.codes.push({
      code,
      label: sanitizeCreatorLabel(rawLabel),
      createdAt: new Date(this.now()).toISOString(),
      visits: 0,
      players: 0,
      games: 0,
      checkouts: 0,
      grossCents: 0,
      playerHashes: [],
      seenToday: [],
    });
    this.save();
    return { ok: true, created: true, code };
  }

  /** One visit per browser per code per UTC day. The raw id is not stored. */
  visit(rawCode: string, anon: string) {
    const entry = this.entry(rawCode);
    const id = anon.trim().slice(0, 80);
    if (!entry || id.length < 8) return;
    this.roll();
    const hash = hashAnon(this.salt, id);
    if (!entry.playerHashes.includes(hash)) {
      entry.playerHashes.push(hash);
      entry.players += 1;
    }
    const mark = `${this.day}:${hash}`;
    if (entry.seenToday.includes(mark)) return;
    entry.seenToday.push(mark);
    entry.visits += 1;
    this.save();
  }

  game(rawCode: string) {
    const entry = this.entry(rawCode);
    if (!entry) return;
    entry.games += 1;
    this.save();
  }

  /** Called when a subscription payment lands. `grossCents` is the full charge, before the commission. */
  noteCheckout(rawCode: string, grossCents: number) {
    const entry = this.entry(rawCode);
    if (!entry || !Number.isInteger(grossCents) || grossCents < 0) return;
    entry.checkouts += 1;
    entry.grossCents += grossCents;
    this.save();
  }

  snapshot(): CreatorRow[] {
    this.roll();
    return this.codes.map((entry) => ({
      code: entry.code,
      label: entry.label,
      createdAt: entry.createdAt,
      visits: entry.visits,
      players: entry.players,
      games: entry.games,
      checkouts: entry.checkouts,
      grossCents: entry.grossCents,
    }));
  }

  csv(publicUrl: string, rate: number): string {
    const origin = publicUrl.replace(/\/$/, '');
    const lines = ['code,label,visits,players,games,checkouts,gross,commission_rate,earnings,created,link'];
    for (const row of this.snapshot()) {
      const link = `${origin}/?ref=${row.code}`;
      const earnings = creatorEarnings(row.grossCents, rate);
      lines.push(
        [
          row.code,
          row.label,
          String(row.visits),
          String(row.players),
          String(row.games),
          String(row.checkouts),
          money(row.grossCents),
          String(parseCreatorCommissionRate(rate)),
          money(earnings),
          row.createdAt,
          link,
        ]
          .map(csvCell)
          .join(','),
      );
    }
    return `${lines.join('\n')}\n`;
  }

  private entry(rawCode: string): StoredCode | undefined {
    const code = normalizeCreatorCode(rawCode);
    if (!code) return undefined;
    return this.codes.find((item) => item.code === code);
  }

  private roll() {
    const today = dayKey(this.now());
    if (today === this.day) return;
    this.day = today;
    for (const entry of this.codes) entry.seenToday = [];
    this.save();
  }

  private load() {
    if (!this.file) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<Stored>;
      if (typeof raw.salt === 'string' && raw.salt.length >= 8) this.salt = raw.salt;
      if (typeof raw.day === 'string') this.day = raw.day;
      if (Array.isArray(raw.codes)) {
        this.codes = raw.codes.flatMap((item) => {
          const code = normalizeCreatorCode(item?.code);
          if (!code) return [];
          return [{
            code,
            label: sanitizeCreatorLabel(item.label),
            createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date(this.now()).toISOString(),
            visits: numberOrZero(item.visits),
            players: numberOrZero(item.players),
            games: numberOrZero(item.games),
            checkouts: numberOrZero(item.checkouts),
            grossCents: numberOrZero(item.grossCents),
            playerHashes: stringList(item.playerHashes),
            seenToday: stringList(item.seenToday),
          }];
        });
      }
    } catch {
      /* a missing file is a new book */
    }
    this.roll();
  }

  private save() {
    if (!this.file) return;
    const stored: Stored = { salt: this.salt, day: this.day, codes: this.codes };
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(stored));
      fs.renameSync(tmp, this.file);
    } catch {
      /* the counts stay in memory when the disk is read-only */
    }
  }
}

function numberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string').slice(0, 20_000);
}

function money(cents: number): string {
  return (cents / 100).toFixed(2);
}

function csvCell(value: string): string {
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}
