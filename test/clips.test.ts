import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { clipParts, pickCapturedClip, pickClipMime, readClipUsed } from '../src/client/clips';
import { ClipAllowance } from '../src/server/clip-allowance';
import { FREE_CLIPS, LAST_FREE_CLIP, clipButtonLabel, freeClipsLeft } from '../src/shared/clips';

describe('clips', () => {
  it('labels the free saves and keeps the limit at two', () => {
    expect(FREE_CLIPS).toBe(2);
    expect(freeClipsLeft(0, false)).toBe(2);
    expect(freeClipsLeft(1, false)).toBe(1);
    expect(freeClipsLeft(2, false)).toBe(0);
    expect(freeClipsLeft(2, true)).toBeNull();
    expect(clipButtonLabel(2)).toBe('Clip it · 2 free left');
    expect(clipButtonLabel(null)).toBe('Clip it');
    expect(LAST_FREE_CLIP).toBe('That was your last free clip, get YapChess+ for unlimited');
    const device = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    expect(readClipUsed(JSON.stringify({ id: device, used: 1 }), device)).toBe(1);
    expect(readClipUsed(JSON.stringify({ id: device, used: 1 }), 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')).toBe(0);
    expect(readClipUsed('nope', device)).toBe(0);
  });

  it('mirrors the higher count and does not store the device id', async () => {
    const anon = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'yap-clips-')), 'clips.json');
    const book = new ClipAllowance(file);
    expect(book.note(anon, 1)).toBe(1);
    expect(book.note(anon, 0)).toBe(1);
    expect(book.increment(anon)).toBe(2);
    await book.flush();
    const again = new ClipAllowance(file);
    expect(again.note(anon, 0)).toBe(2);
    expect(fs.readFileSync(file, 'utf8')).not.toContain(anon);
  });

  it('prefers mp4, then webm', () => {
    expect(pickClipMime((mime) => mime === 'video/mp4')).toEqual({ mime: 'video/mp4', ext: 'mp4' });
    expect(pickClipMime((mime) => mime === 'video/webm')).toEqual({ mime: 'video/webm', ext: 'webm' });
    expect(pickClipMime(() => false)).toBeNull();
  });

  it('keeps the header chunk and the last 30 seconds', () => {
    const header = new Blob(['head']);
    const old = new Blob(['old']);
    const fresh = new Blob(['fresh']);
    const parts = clipParts(
      [
        { at: 0, blob: header },
        { at: 1_000, blob: old },
        { at: 40_000, blob: fresh },
      ],
      50_000,
    );
    expect(parts).toEqual([header, fresh]);
  });
});

describe('clip capture choice', () => {
  it('keeps the previous segment when the current one is under 1.5 seconds', () => {
    expect(pickCapturedClip('short', 400, 'full', 30_000)).toBe('full');
    expect(pickCapturedClip('long', 8_000, 'full', 30_000)).toBe('long');
    expect(pickCapturedClip('short', 400, null, 0)).toBe('short');
    expect(pickCapturedClip(null, 400, 'full', 30_000)).toBe('full');
  });
});

