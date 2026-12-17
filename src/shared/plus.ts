/** Features that require YapChess+. The random voice-chat game is not in this list. */
export const PLUS_FEATURES = ['skill', 'rooms', 'clips', 'review', 'flair'] as const;
export type PlusFeature = (typeof PLUS_FEATURES)[number];

export const PLUS_PRICE_LABEL = '$5/month';
export const PLUS_YEARLY_LABEL = '$30/year';
export const PLUS_LIFETIME_LABEL = '$20 once';

/** Free trial on monthly and yearly subscriptions. Lifetime has no trial. */
export const PLUS_TRIAL_DAYS = 7;
/** Founding Member lifetime deal: only the first batch can buy it. */
export const LIFETIME_LIMIT = 100;
/** Early Plus buyers (any plan) up to this many customers get the Founding Member tag. */
export const FOUNDING_MEMBER_LIMIT = 100;

export const PLUS_PLANS = ['monthly', 'yearly', 'lifetime'] as const;
export type PlusPlan = (typeof PLUS_PLANS)[number];

export function parsePlusPlan(value: unknown): PlusPlan {
  return typeof value === 'string' && (PLUS_PLANS as readonly string[]).includes(value) ? (value as PlusPlan) : 'monthly';
}

export type PlusStatus = {
  entitled: boolean;
  checkout: boolean;
  priceLabel: string;
  restoreCode: string | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: number | null;
  /** Founding Member tag (early buyers and lifetime founders). */
  founding?: boolean;
  /** Bought the one-time lifetime deal. */
  lifetime?: boolean;
  /** Subscription is inside its free trial. */
  trialing?: boolean;
  /** This browser can still start a free trial. */
  trialEligible?: boolean;
  plans?: { monthly: boolean; yearly: boolean; lifetime: boolean };
  lifetimeLeft?: number | null;
};

/** Plus name colors and board frames that the opponent sees. Empty means the default. */
export const PLUS_NAME_COLORS = ['', 'lime', 'gold', 'pink', 'cyan', 'orange'] as const;
export type PlusNameColor = (typeof PLUS_NAME_COLORS)[number];
export const PLUS_FRAMES = ['', 'gold', 'neon', 'royal'] as const;
export type PlusFrame = (typeof PLUS_FRAMES)[number];

export type PlusStyle = { color: PlusNameColor; frame: PlusFrame };

export function sanitizePlusStyle(color: unknown, frame: unknown): PlusStyle {
  return {
    color: typeof color === 'string' && (PLUS_NAME_COLORS as readonly string[]).includes(color) ? (color as PlusNameColor) : '',
    frame: typeof frame === 'string' && (PLUS_FRAMES as readonly string[]).includes(frame) ? (frame as PlusFrame) : '',
  };
}

/** Wire form "color.frame"; empty when both are default. */
export function encodePlusStyle(style: PlusStyle): string {
  return style.color || style.frame ? `${style.color}.${style.frame}` : '';
}

export function decodePlusStyle(value: unknown): PlusStyle {
  if (typeof value !== 'string') return { color: '', frame: '' };
  const [color, frame] = value.split('.');
  return sanitizePlusStyle(color ?? '', frame ?? '');
}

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
