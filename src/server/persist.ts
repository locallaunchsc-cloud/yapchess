import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const DELAY_MS = 750;

/** Coalesce a burst of JSON snapshots into one async write. The hot path never blocks on disk. */
export class DebouncedFile {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private latest: string | null = null;
  private onResult: ((ok: boolean) => void) | null = null;
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly file: string) {}

  write(body: string, onResult?: (ok: boolean) => void) {
    this.latest = body;
    if (onResult) this.onResult = onResult;
    this.arm();
  }

  private arm() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, DELAY_MS);
  }

  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.chain = this.chain.then(() => this.drain());
    return this.chain;
  }

  private async drain(): Promise<void> {
    const body = this.latest;
    if (body == null) return;
    this.latest = null;
    let ok = false;
    try {
      await mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      await writeFile(tmp, body);
      await rename(tmp, this.file);
      ok = true;
    } catch {
      if (this.latest == null) this.latest = body;
    }
    this.onResult?.(ok);
    if (this.latest == null) return;
    if (ok) {
      await this.drain();
      return;
    }
    this.arm();
  }
}
