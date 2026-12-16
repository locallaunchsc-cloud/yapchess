/** Free saves on one device before Clip it asks for YapChess+. Plus is unlimited. */
export const FREE_CLIPS = 2;

export const LAST_FREE_CLIP = 'That was your last free clip, get YapChess+ for unlimited';

/** `null` means unlimited. */
export function freeClipsLeft(used: number, entitled: boolean): number | null {
  if (entitled) return null;
  return Math.max(0, FREE_CLIPS - clampClipUsed(used));
}

export function clipButtonLabel(freeLeft: number | null): string {
  if (freeLeft == null) return 'Clip it';
  const left = Math.max(0, Math.floor(freeLeft));
  return `Clip it · ${left} free left`;
}

export function clampClipUsed(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(10_000, Math.floor(value));
}
