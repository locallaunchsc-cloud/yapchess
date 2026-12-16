import crypto from 'node:crypto';
import { isEntitlementId } from '../shared/plus';

export type PlusClaim = {
  entitlementId: string;
  customerId?: string;
  checkoutSessionId?: string;
};

const CUSTOMER = /^cus_[A-Za-z0-9]+$/;
const SESSION = /^cs_[A-Za-z0-9_]+$/;

export function signPlusCookie(claim: PlusClaim, secret: string): string {
  const body = Buffer.from(
    JSON.stringify({
      v: 1,
      e: claim.entitlementId,
      c: claim.customerId ?? '',
      s: claim.checkoutSessionId ?? '',
    }),
  ).toString('base64url');
  const mac = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}

export function readPlusCookie(header: string | undefined, secret: string): PlusClaim | null {
  if (!secret) return null;
  const raw = cookieValue(header, 'yap_plus');
  const dot = raw.indexOf('.');
  if (dot <= 0) return null;
  const body = raw.slice(0, dot);
  const mac = raw.slice(dot + 1);
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const left = Buffer.from(mac);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) return null;
  let parsed: { v?: unknown; e?: unknown; c?: unknown; s?: unknown };
  try {
    parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as typeof parsed;
  } catch {
    return null;
  }
  if (parsed.v !== 1 || !isEntitlementId(parsed.e)) return null;
  const customerId = typeof parsed.c === 'string' && CUSTOMER.test(parsed.c) ? parsed.c : undefined;
  const checkoutSessionId = typeof parsed.s === 'string' && SESSION.test(parsed.s) ? parsed.s : undefined;
  return { entitlementId: parsed.e, customerId, checkoutSessionId };
}

export function plusCookieHeader(claim: PlusClaim, secret: string, secure: boolean): string {
  const value = signPlusCookie(claim, secret);
  return `yap_plus=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=34560000${secure ? '; Secure' : ''}`;
}

function cookieValue(header: string | undefined, name: string): string {
  if (!header) return '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) {
      try {
        return decodeURIComponent(rest.join('='));
      } catch {
        return '';
      }
    }
  }
  return '';
}
