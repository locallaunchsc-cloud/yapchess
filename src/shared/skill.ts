export type SkillSeek = { rating: number; min: number; max: number };

const MIN_RATING = 100;
const MAX_RATING = 3500;

function whole(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isInteger(number) || number < MIN_RATING || number > MAX_RATING) return null;
  return number;
}

/** Opt-in window. The player's own rating has to sit inside the range they set. */
export function parseSkill(value: unknown): SkillSeek | null {
  if (!value || typeof value !== 'object') return null;
  const body = value as Record<string, unknown>;
  const rating = whole(body.rating);
  const min = whole(body.min);
  const max = whole(body.max);
  if (rating == null || min == null || max == null) return null;
  if (min > max || rating < min || rating > max) return null;
  return { rating, min, max };
}

/** Both ratings have to land inside the other player's window. */
export function skillCompatible(a: SkillSeek, b: SkillSeek): boolean {
  return b.rating >= a.min && b.rating <= a.max && a.rating >= b.min && a.rating <= b.max;
}
