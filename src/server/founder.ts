import crypto from 'node:crypto';

/**
 * SHA-256 of the private founder claim secret. The secret itself is never in
 * the repo or the client bundle; the founder opens /?founder=<secret>.
 */
export const FOUNDER_SECRET_SHA256 = '0ef5c1e9e1ab61e7ced86ec98525c3513fc8c81285c2f6c71810a68d7126b312';

export function isFounderSecret(value: unknown): boolean {
  if (typeof value !== 'string' || value.length < 16 || value.length > 200) return false;
  const got = crypto.createHash('sha256').update(value).digest();
  const want = Buffer.from(FOUNDER_SECRET_SHA256, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
