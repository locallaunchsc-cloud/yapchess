/** Share of the gross subscription paid to the creator, recurring. Override with CREATOR_COMMISSION_RATE. */
export const CREATOR_COMMISSION_RATE = 0.5;

/** Accepts 0 through 1. Anything else keeps the default rate. */
export function parseCreatorCommissionRate(value: unknown, fallback = CREATOR_COMMISSION_RATE): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) return fallback;
  return parsed;
}

/** Creator earnings on the gross amount, in the same units as `gross` (cents). */
export function creatorEarnings(gross: number, rate: number = CREATOR_COMMISSION_RATE): number {
  if (!Number.isFinite(gross) || gross <= 0) return 0;
  return Math.round(gross * parseCreatorCommissionRate(rate));
}

export function commissionPercentLabel(rate: number = CREATOR_COMMISSION_RATE): string {
  const pct = parseCreatorCommissionRate(rate) * 100;
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(1)}%`;
}

/** Letters and digits only, so a link cannot smuggle a path or a query. */
export function normalizeCreatorCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length < 3 || code.length > 16) return null;
  return code;
}

/**
 * Metadata for a Stripe Checkout session. Empty when there is no creator code.
 * `commission_rate` is the share of the gross subscription, and it recurs.
 * Pass `config.creatorCommissionRate` so the env override is what Checkout stores.
 */
export function checkoutMetadata(ref: string | null | undefined, rate: number = CREATOR_COMMISSION_RATE): Record<string, string> {
  const code = normalizeCreatorCode(ref ?? '');
  if (!code) return {};
  const commission = parseCreatorCommissionRate(rate);
  return {
    ref: code,
    commission_rate: String(commission),
    commission_recurring: 'true',
    commission_basis: 'gross',
  };
}
