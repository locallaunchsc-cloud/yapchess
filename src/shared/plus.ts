/** Features that can later require YapChess+. Payments are not wired up. */
export const PLUS_FEATURES = ['skill', 'rooms', 'clips', 'review', 'flair'] as const;
export type PlusFeature = (typeof PLUS_FEATURES)[number];

/**
 * The one entitlement check. Everything returns allowed until a paid
 * YapChess+ flag exists — flip this function, not each feature.
 */
export function hasPlus(_feature: PlusFeature): boolean {
  return true;
}
