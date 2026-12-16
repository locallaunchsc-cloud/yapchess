/** Letters and digits only, so a link cannot smuggle a path or a query. */
export function normalizeCreatorCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length < 3 || code.length > 16) return null;
  return code;
}

/**
 * Metadata for a future Stripe Checkout session. Empty when the browser
 * has no creator code. CS-10 should pass this object through unchanged.
 */
export function checkoutMetadata(ref: string | null | undefined): Record<string, string> {
  const code = normalizeCreatorCode(ref ?? '');
  return code ? { ref: code } : {};
}
