import type { TimeControlId } from './types';

export const TIME_CONTROLS: { id: TimeControlId; label: string; ms: number; blurb: string }[] = [
  { id: '1', label: '1', ms: 60_000, blurb: '1+0' },
  { id: '3', label: '3', ms: 180_000, blurb: '3+0' },
  { id: '5', label: '5', ms: 300_000, blurb: '5+0' },
  { id: '10', label: '10', ms: 600_000, blurb: '10+0' },
];

export function isTimeControl(id: unknown): id is TimeControlId {
  return id === '1' || id === '3' || id === '5' || id === '10';
}

export function timeControlMs(id: TimeControlId): number {
  const found = TIME_CONTROLS.find((entry) => entry.id === id);
  if (!found) throw new Error(`Unknown time control ${id}`);
  return found.ms;
}

export function timeControlBlurb(id: TimeControlId): string {
  return TIME_CONTROLS.find((entry) => entry.id === id)?.blurb ?? `${id}+0`;
}

/** When two different clocks meet after the flex wait, play the shorter one. */
export function shorterTime(a: TimeControlId, b: TimeControlId): TimeControlId {
  return timeControlMs(a) <= timeControlMs(b) ? a : b;
}
