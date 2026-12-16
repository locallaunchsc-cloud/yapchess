import { describe, expect, it } from 'vitest';
import { clipParts, pickClipMime } from '../src/client/clips';

describe('clips', () => {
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