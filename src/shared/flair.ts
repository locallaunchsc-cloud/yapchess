/** Fixed set so a badge is an emoji, not free-form markup. */
export const BADGES = ['', '🔥', '👑', '🎤', '♟️', '⭐', '🎯'] as const;
export type Badge = (typeof BADGES)[number];

export function sanitizeBadge(value: unknown, fallback: Badge = ''): Badge {
  return typeof value === 'string' && (BADGES as readonly string[]).includes(value) ? (value as Badge) : fallback;
}
