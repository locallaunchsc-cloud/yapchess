import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { clampClipUsed } from '../shared/clips';

type Stored = { salt: string; used: Record<string, number> };

/**
 * How many free clips a device has saved. The key is a hash of the anonymous
 * device id, never the id itself. The file is optional and the counts stay in
 * memory when the disk is read-only.
 */
export class ClipAllowance {
  private salt = crypto.randomBytes(16).toString('hex');
  private used = new Map<string, number>();

  constructor(private readonly file?: string) {
    this.load();
  }

  /** Keep the higher of the stored count and the count this browser reported. */
  note(anon: string, reported: number): number {
    const hash = this.hash(anon);
    if (!hash) return clampClipUsed(reported);
    const prev = this.used.get(hash) ?? 0;
    const next = Math.max(prev, clampClipUsed(reported));
    if (next === prev) return prev;
    this.used.set(hash, next);
    this.save();
    return next;
  }

  increment(anon: string): number {
    const hash = this.hash(anon);
    if (!hash) return 0;
    const next = (this.used.get(hash) ?? 0) + 1;
    this.used.set(hash, next);
    this.save();
    return next;
  }

  private hash(anon: string): string {
    const id = anon.trim();
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(id)) return '';
    return crypto.createHash('sha256').update(this.salt).update('\0').update(id).digest('hex');
  }

  private load() {
    if (!this.file) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<Stored>;
      if (typeof raw.salt === 'string' && raw.salt.length >= 8) this.salt = raw.salt;
      if (raw.used && typeof raw.used === 'object') {
        for (const [key, value] of Object.entries(raw.used)) {
          if (!/^[0-9a-f]{64}$/i.test(key)) continue;
          this.used.set(key, clampClipUsed(value));
        }
      }
    } catch {
      /* a missing file is a new book */
    }
  }

  private save() {
    if (!this.file) return;
    const used: Record<string, number> = {};
    for (const [key, value] of this.used) used[key] = value;
    const stored: Stored = { salt: this.salt, used };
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
