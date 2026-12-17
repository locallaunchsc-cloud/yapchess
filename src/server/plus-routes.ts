import express from 'express';
import { normalizeCreatorCode } from '../shared/creator';
import { LANG_STORAGE_KEY, localeFromHints, readCookie, tLocale, type Locale, type MessageKey } from '../shared/i18n';
import { parsePlusPlan, PLUS_PRICE_LABEL, type PlusStatus } from '../shared/plus';
import type { PlusBilling } from './billing';
import type { AppConfig } from './config';
import type { Logger } from './logger';
import { plusCookieHeader, readPlusCookie } from './plus-cookie';
import { renderPlusPage } from './plus-page';

function localeOf(req: express.Request): Locale {
  return localeFromHints({
    query: typeof req.query.lang === 'string' ? req.query.lang : null,
    cookie: readCookie(req.headers.cookie, LANG_STORAGE_KEY),
    accept: req.get('accept-language'),
  });
}

function page(
  req: express.Request,
  title: MessageKey,
  body: MessageKey,
  extra?: { restoreCode?: string | null; status?: PlusStatus | null; portal?: boolean },
) {
  const locale = localeOf(req);
  return renderPlusPage({ locale, title: tLocale(locale, title), body: tLocale(locale, body), ...extra });
}

function jsonMessage(req: express.Request, key: MessageKey) {
  return { message: tLocale(localeOf(req), key), key };
}

const checkoutHits = new Map<string, number[]>();
const restoreHits = new Map<string, number[]>();

export function mountPlusRoutes(
  app: express.Express,
  deps: { billing: PlusBilling | null; config: AppConfig; log: Logger },
) {
  const { billing, config, log } = deps;

  app.get('/api/plus', async (req, res) => {
    if (!billing) {
      res.json({
        entitled: false,
        checkout: false,
        priceLabel: PLUS_PRICE_LABEL,
        restoreCode: null,
        cancelAtPeriodEnd: false,
        currentPeriodEnd: null,
      });
      return;
    }
    const claim = readPlusCookie(req.headers.cookie, billing.signingSecret);
    try {
      res.json(await billing.offerInfo(claim));
    } catch (error) {
      log.warn('plus_status', { code: stripeCode(error) });
      res.json(billing.anonymousStatus());
    }
  });

  if (!billing) return;

  app.post('/api/plus/checkout', express.urlencoded({ extended: false, limit: '1kb' }), async (req, res) => {
    if (!sameOrigin(req, config)) {
      res.status(403).type('text/plain').send(tLocale(localeOf(req), 'plus.forbidden'));
      return;
    }
    if (!allow(checkoutHits, clientIp(req), 20, 60 * 60_000)) {
      res.status(429).type('html').send(page(req, 'plus.slowTitle', 'plus.slowBody'));
      return;
    }
    const claim = readPlusCookie(req.headers.cookie, billing.signingSecret);
    const ref = normalizeCreatorCode(cookieValue(req.headers.cookie, 'yapchess-ref'));
    const plan = parsePlusPlan(typeof req.body?.plan === 'string' ? req.body.plan : 'monthly');
    try {
      const started = await billing.beginCheckout(claim, ref, originOf(req, config), plan);
      res.setHeader('Set-Cookie', plusCookieHeader(started.claim, billing.signingSecret, secure(req, config)));
      res.redirect(303, started.url);
    } catch (error) {
      log.warn('plus_checkout', { code: stripeCode(error) });
      res.status(502).type('html').send(page(req, 'plus.checkoutTitle', 'plus.checkoutBody'));
    }
  });

  app.post('/api/plus/restore', express.json({ limit: '1kb' }), async (req, res) => {
    if (!sameOrigin(req, config)) {
      res.status(403).json(jsonMessage(req, 'plus.forbidden'));
      return;
    }
    if (!allow(restoreHits, clientIp(req), 8, 60 * 60_000)) {
      res.status(429).json(jsonMessage(req, 'plus.rateLimit'));
      return;
    }
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    try {
      const result = await billing.restore(code);
      if (!result.ok) {
        res.status(404).json(jsonMessage(req, 'plus.restoreFail'));
        return;
      }
      res.setHeader('Set-Cookie', plusCookieHeader(result.claim, billing.signingSecret, secure(req, config)));
      res.json({ entitled: true });
    } catch (error) {
      log.warn('plus_restore', { code: stripeCode(error) });
      res.status(502).json(jsonMessage(req, 'plus.stripeDown'));
    }
  });

  app.post('/api/plus/portal', express.urlencoded({ extended: false, limit: '1kb' }), async (req, res) => {
    if (!sameOrigin(req, config)) {
      res.status(403).type('text/plain').send(tLocale(localeOf(req), 'plus.forbidden'));
      return;
    }
    const claim = readPlusCookie(req.headers.cookie, billing.signingSecret);
    if (!claim) {
      res.status(401).type('html').send(page(req, 'plus.noSubTitle', 'plus.noSubBody'));
      return;
    }
    try {
      const url = await billing.portalUrl(claim, `${originOf(req, config)}/`);
      if (!url) {
        res.status(409).type('html').send(page(req, 'plus.needPlusTitle', 'plus.needPlusBody'));
        return;
      }
      res.redirect(303, url);
    } catch (error) {
      log.warn('plus_portal', { code: stripeCode(error) });
      res.status(502).type('html').send(page(req, 'plus.portalTitle', 'plus.portalBody'));
    }
  });

  app.get('/plus/success', async (req, res) => {
    const sessionId = typeof req.query.session_id === 'string' ? req.query.session_id : '';
    if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
      res.status(400).type('html').send(page(req, 'plus.missingTitle', 'plus.missingBody'));
      return;
    }
    const claim = readPlusCookie(req.headers.cookie, billing.signingSecret);
    if (!claim) {
      res.status(401).type('html').send(page(req, 'plus.sameBrowserTitle', 'plus.sameBrowserBody'));
      return;
    }
    try {
      const result = await billing.completeCheckout(claim, sessionId);
      if (result.kind === 'mismatch') {
        res.status(403).type('html').send(page(req, 'plus.wrongBrowserTitle', 'plus.wrongBrowserBody'));
        return;
      }
      if (result.kind === 'unpaid') {
        res.status(402).type('html').send(page(req, 'plus.unpaidTitle', 'plus.unpaidBody'));
        return;
      }
      res.setHeader('Set-Cookie', plusCookieHeader(result.claim, billing.signingSecret, secure(req, config)));
      if (result.kind === 'processing') {
        res.type('html').send(page(req, 'plus.confirmingTitle', 'plus.confirmingBody', { status: result.status }));
        return;
      }
      res.type('html').send(
        page(req, 'plus.on', 'plus.unlocked', {
          restoreCode: result.status.restoreCode,
          status: result.status,
          portal: true,
        }),
      );
    } catch (error) {
      log.warn('plus_success', { code: stripeCode(error) });
      res.status(502).type('html').send(page(req, 'plus.stillTitle', 'plus.stillBody'));
    }
  });

  app.post('/stripe/webhook', express.raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    try {
      const result = await billing.handleWebhook(raw, req.get('stripe-signature') ?? '');
      if (result.status === 'invalid') {
        res.status(400).type('text/plain').send('invalid');
        return;
      }
      if (result.status === 'retry') {
        res.status(500).type('text/plain').send('retry');
        return;
      }
      res.json({ received: true });
    } catch (error) {
      log.warn('plus_webhook', { code: stripeCode(error) });
      res.status(500).type('text/plain').send('retry');
    }
  });
}

function originOf(req: express.Request, config: AppConfig): string {
  if (config.publicUrl) return config.publicUrl;
  return `${req.protocol}://${req.get('host') ?? 'localhost'}`;
}

function secure(req: express.Request, config: AppConfig): boolean {
  return config.publicUrl.startsWith('https://') || req.protocol === 'https';
}

function sameOrigin(req: express.Request, config: AppConfig): boolean {
  const origin = req.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(originOf(req, config)).origin;
  } catch {
    return false;
  }
}

function allow(bucket: Map<string, number[]>, key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (bucket.get(key) ?? []).filter((at) => now - at < windowMs);
  if (recent.length >= limit) {
    bucket.set(key, recent);
    return false;
  }
  recent.push(now);
  bucket.set(key, recent);
  if (bucket.size > 5000) bucket.clear();
  return true;
}

function clientIp(req: express.Request): string {
  const forwarded = req.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0]?.trim() || req.ip || 'unknown';
  return req.ip || 'unknown';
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

function stripeCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') return error.code;
  if (error && typeof error === 'object' && 'type' in error && typeof error.type === 'string') return error.type;
  return 'stripe';
}
