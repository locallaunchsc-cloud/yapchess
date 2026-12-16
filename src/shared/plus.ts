/** Features that require YapChess+. The random voice-chat game is not in this list. */
export const PLUS_FEATURES = ['skill', 'rooms', 'clips', 'review', 'flair'] as const;
export type PlusFeature = (typeof PLUS_FEATURES)[number];

export const PLUS_PRICE_LABEL = '$5/month';

export type PlusStatus = {
  entitled: boolean;
  checkout: boolean;
  priceLabel: string;
  restoreCode: string | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: number | null;
};

/**
 * The one entitlement check. `entitled` comes from the server, which reads
 * the signed cookie and the Stripe subscription. Callers name the feature
 * so a later plan can split them without a second gate.
 */
export function hasPlus(feature: PlusFeature, entitled: boolean): boolean {
  return entitled && (PLUS_FEATURES as readonly string[]).includes(feature);
}

/** 16 random bytes, base64url. This is the restore code. */
export function isEntitlementId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{22}$/.test(value);
}
