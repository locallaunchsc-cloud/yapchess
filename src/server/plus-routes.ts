import express from 'express';
import { normalizeCreatorCode } from '../shared/creator';
import { PLUS_PRICE_LABEL } from '../shared/plus';
import type { PlusBilling } from './billing';
import type { AppConfig } from './config';
import type { Logger } from './logger';
import { plusCookieHeader, readPlusCookie } from './plus-cookie';
import { renderPlusPage } from './plus-page';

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
    if (!claim) {
      res.json(billing.anonymousStatus());
      return;
    }
    try {
      res.json(await billing.status(claim));
    } catch (error) {
      log.warn('plus_status', { code: stripeCode(error) });
      res.json(billing.anonymousStatus());
    }
  });

  if (!billing) return;

  app.post('/api/plus/checkout', express.urlencoded({ extended: false, limit: '1kb' }), async (req, res) => {
    if (!sameOrigin(req, config)) {
      res.status(403).type('text/plain').send('Forbidden');
      return;
    }
    if (!allow(checkoutHits, clientIp(req), 20, 60 * 60_000)) {
      res.status(429).type('html').send(renderPlusPage({ title: 'Slow down', body: 'Wait a minute, then try YapChess+ again.' }));
      return;
    }
    const claim = readPlusCookie(req.headers.cookie, billing.signingSecret);
    const ref = normalizeCreatorCode(cookieValue(req.headers.cookie, 'yapchess-ref'));
    try {
      const started = await billing.beginCheckout(claim, ref, originOf(req, config));
      res.setHeader('Set-Cookie', plusCookieHeader(started.claim, billing.signingSecret, secure(req, config)));
      res.redirect(303, started.url);
    } catch (error) {
      log.warn('plus_checkout', { code: stripeCode(error) });
      res.status(502).type('html').send(renderPlusPage({ title: 'Checkout unavailable', body: 'Stripe did not start a session. The free board is still here.' }));
    }
  });

  app.post('/api/plus/restore', express.json({ limit: '1kb' }), async (req, res) => {
    if (!sameOrigin(req, config)) {
      res.status(403).json({ message: 'Forbidden' });
      return;
    }
    if (!allow(restoreHits, clientIp(req), 8, 60 * 60_000)) {
      res.status(429).json({ message: 'Too many restore attempts. Wait an hour.' });
      return;
    }
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    try {
      const result = await billing.restore(code);
      if (!result.ok) {
        res.status(404).json({ message: result.message });
        return;
      }
      res.setHeader('Set-Cookie', plusCookieHeader(result.claim, billing.signingSecret, secure(req, config)));
      res.json({ entitled: true });
    } catch (error) {
      log.warn('plus_restore', { code: stripeCode(error) });
      res.status(502).json({ message: 'Stripe is unavailable. Try the restore code again in a minute.' });
    }
  });

  app.post('/api/plus/portal', express.urlencoded({ extended: false, limit: '1kb' }), async (req, res) => {
    if (!sameOrigin(req, config)) {
      res.status(403).type('text/plain').send('Forbidden');
      return;
    }
    const claim = readPlusCookie(req.headers.cookie, billing.signingSecret);
    if (!claim) {
      res.status(401).type('html').send(renderPlusPage({ title: 'No subscription here', body: 'Subscribe on this browser, or restore with your code, before managing billing.' }));
      return;
    }
    try {
      const url = await billing.portalUrl(claim, `${originOf(req, config)}/`);
      if (!url) {
        res.status(409).type('html').send(renderPlusPage({ title: 'No subscription yet', body: 'Get YapChess+ first, then you can update the card or cancel.' }));
        return;
      }
      res.redirect(303, url);
    } catch (error) {
      log.warn('plus_portal', { code: stripeCode(error) });
      res.status(502).type('html').send(renderPlusPage({ title: 'Portal unavailable', body: 'Stripe did not open the billing portal. The free board is still here.' }));
    }
  });

  app.get('/plus/success', async (req, res) => {
    const sessionId = typeof req.query.session_id === 'string' ? req.query.session_id : '';
    if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
      res.status(400).type('html').send(renderPlusPage({ title: 'Missing checkout', body: 'Start YapChess+ from the board so the browser and the payment stay paired.' }));
      return;
    }
    const claim = readPlusCookie(req.headers.cookie, billing.signingSecret);
    if (!claim) {
      res.status(401).type('html').send(renderPlusPage({ title: 'Open it on the same browser', body: 'This payment is tied to the browser that started checkout. Use the restore code from the receipt page on that browser.' }));
      return;
    }
    try {
      const result = await billing.completeCheckout(claim, sessionId);
      if (result.kind === 'mismatch') {
        res.status(403).type('html').send(renderPlusPage({ title: 'Wrong browser', body: 'This checkout belongs to a different YapChess browser.' }));
        return;
      }
      if (result.kind === 'unpaid') {
        res.status(402).type('html').send(renderPlusPage({ title: 'Payment not finished', body: 'Stripe has not confirmed the subscription.' }));
        return;
      }
      res.setHeader('Set-Cookie', plusCookieHeader(result.claim, billing.signingSecret, secure(req, config)));
      if (result.kind === 'processing') {
        res.type('html').send(renderPlusPage({ title: 'Confirming payment', body: 'Stripe is still confirming the subscription. Refresh this page in a moment.', status: result.status }));
        return;
      }
      res.type('html').send(
        renderPlusPage({
          title: 'YapChess+ is on',
          body: 'Skill matching, private rooms, clips, review, and flair are unlocked on this browser.',
          restoreCode: result.status.restoreCode,
          status: result.status,
          portal: true,
        }),
      );
    } catch (error) {
      log.warn('plus_success', { code: stripeCode(error) });
      res.status(502).type('html').send(renderPlusPage({ title: 'Still confirming', body: 'Stripe did not answer. Refresh this page in a moment.' }));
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
