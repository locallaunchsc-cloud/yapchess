import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { CreatorBook } from '../src/server/creators';
import { PlusBilling } from '../src/server/billing';
import { readPlusCookie, signPlusCookie } from '../src/server/plus-cookie';
import { startServer } from '../src/server/create-server';
import type { CheckoutParams, CheckoutSession, Cust, Inv, StripeGateway, Sub } from '../src/server/stripe-gateway';

const SECRET = 'whsec_test_secret';
const SIGNING = 'sk_test_signing';
const ENTITLEMENT = 'abcdefghijABCDEFGHIJ12';

class FakeStripe implements StripeGateway {
  creates = 0;
  checkouts: CheckoutParams[] = [];
  readonly sessions = new Map<string, CheckoutSession>();
  readonly subs = new Map<string, Sub>();
  readonly customers = new Map<string, Cust>();
  readonly invoices = new Map<string, Inv>();
  readonly idem = new Map<string, { params: string; session: CheckoutSession }>();
  private readonly stripe = new Stripe('sk_test_placeholder');

  async createCheckoutSession(params: CheckoutParams, idempotencyKey: string): Promise<CheckoutSession> {
    const encoded = JSON.stringify(params);
    const prev = this.idem.get(idempotencyKey);
    if (prev) {
      if (prev.params !== encoded) throw Object.assign(new Error('idempotency'), { code: 'idempotency_error' });
      return prev.session;
    }
    this.creates += 1;
    const session: CheckoutSession = {
      id: `cs_test_${this.creates}`,
      url: `https://checkout.stripe.test/${this.creates}`,
      status: 'open',
      paymentStatus: 'unpaid',
      clientReferenceId: params.clientReferenceId,
      customerId: null,
      subscriptionId: null,
      metadata: { ...params.metadata },
    };
    this.sessions.set(session.id, session);
    this.idem.set(idempotencyKey, { params: encoded, session });
    this.checkouts.push(params);
    return session;
  }

  async retrieveCheckoutSession(id: string) {
    const session = this.sessions.get(id);
    if (!session) throw Object.assign(new Error('missing'), { code: 'resource_missing' });
    return session;
  }

  async retrieveSubscription(id: string) {
    const sub = this.subs.get(id);
    if (!sub) throw Object.assign(new Error('missing'), { code: 'resource_missing' });
    return { ...sub, metadata: { ...sub.metadata } };
  }

  async updateSubscription(id: string, metadata: Record<string, string>, description?: string) {
    const sub = await this.retrieveSubscription(id);
    const nextMeta = mergeMeta(sub.metadata, metadata);
    const next = { ...sub, metadata: nextMeta, description: description ?? sub.description };
    this.subs.set(id, next);
    return next;
  }

  async retrieveCustomer(id: string) {
    const customer = this.customers.get(id);
    if (!customer) throw Object.assign(new Error('missing'), { code: 'resource_missing' });
    return { ...customer, metadata: { ...customer.metadata } };
  }

  async updateCustomer(id: string, metadata: Record<string, string>) {
    const customer = await this.retrieveCustomer(id);
    const next = { ...customer, metadata: mergeMeta(customer.metadata, metadata) };
    this.customers.set(id, next);
    return next;
  }

  async searchCustomerByEntitlement(entitlementId: string) {
    for (const customer of this.customers.values()) {
      if (customer.metadata.entitlement_id === entitlementId) return { ...customer, metadata: { ...customer.metadata } };
    }
    return null;
  }

  async listSubscriptions(customerId: string) {
    return [...this.subs.values()].filter((sub) => sub.customerId === customerId).map((sub) => ({ ...sub, metadata: { ...sub.metadata } }));
  }

  async ensurePortalConfiguration() {
    return 'bpc_test';
  }

  async createPortalSession() {
    return 'https://billing.stripe.test/session';
  }

  async retrieveInvoice(id: string) {
    const invoice = this.invoices.get(id);
    if (!invoice) throw Object.assign(new Error('missing'), { code: 'resource_missing' });
    return invoice;
  }

  async retrieveCharge(id: string) {
    return { id, refunded: true, customerId: 'cus_test' };
  }

  async retrieveDispute() {
    return { id: 'dp_test', chargeId: 'ch_test' };
  }

  constructEvent(raw: Buffer, signature: string, secret: string) {
    const event = this.stripe.webhooks.constructEvent(raw, signature, secret);
    const object = event.data.object as { id?: string };
    return { id: event.id, type: event.type, objectId: typeof object.id === 'string' ? object.id : '' };
  }

  pay(sessionId: string) {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error('no session');
    session.status = 'complete';
    session.paymentStatus = 'paid';
    session.customerId = 'cus_test';
    session.subscriptionId = 'sub_test';
    this.customers.set('cus_test', { id: 'cus_test', deleted: false, metadata: {} });
    this.subs.set('sub_test', {
      id: 'sub_test',
      status: 'active',
      customerId: 'cus_test',
      metadata: {},
      cancelAtPeriodEnd: false,
      periodEnd: 1_900_000_000,
      description: null,
    });
  }
}

function mergeMeta(current: Record<string, string>, patch: Record<string, string>) {
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value === '') delete next[key];
    else next[key] = value;
  }
  return next;
}

function signedEvent(type: string, objectId: string, eventId: string) {
  const payload = JSON.stringify({
    id: eventId,
    object: 'event',
    type,
    data: { object: { id: objectId, object: 'subscription' } },
  });
  const header = Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return { payload, header };
}

function billing(fake: FakeStripe, creators = new CreatorBook(() => Date.parse('2026-12-16T00:00:00Z'))) {
  return new PlusBilling(fake, 'price_test', SECRET, SIGNING, 0.5, creators, () => 1_000);
}

describe('YapChess+ billing', () => {
  it('reuses an open checkout and starts a new one only after it is no longer entitled', async () => {
    const fake = new FakeStripe();
    let now = 1_000;
    const plus = new PlusBilling(fake, 'price_test', SECRET, SIGNING, 0.5, new CreatorBook(() => now), () => now);
    const first = await plus.beginCheckout(null, null, 'https://yapchess.test');
    const second = await plus.beginCheckout(first.claim, null, 'https://yapchess.test');
    expect(second.url).toBe(first.url);
    expect(fake.creates).toBe(1);
    fake.pay(first.claim.checkoutSessionId!);
    const done = await plus.completeCheckout(first.claim, first.claim.checkoutSessionId!);
    expect(done.kind).toBe('entitled');
    if (done.kind !== 'entitled') return;
    expect(done.status.restoreCode).toBe(first.claim.entitlementId);
    expect(fake.subs.get('sub_test')?.description).toContain(first.claim.entitlementId);
    const again = await plus.beginCheckout(done.claim, null, 'https://yapchess.test');
    expect(again.url).toContain('/plus/success');
    expect(fake.creates).toBe(1);
    const sub = fake.subs.get('sub_test');
    if (sub) sub.status = 'canceled';
    now += 30_000;
    const renew = await plus.beginCheckout(done.claim, 'QUEEN', 'https://yapchess.test');
    expect(renew.url).toContain('checkout.stripe.test');
    expect(fake.creates).toBe(2);
    expect(fake.checkouts[0]?.metadata.commission_rate).toBeUndefined();
  });

  it('counts a paid invoice once, ignores a duplicate, and waits when metadata is not ready', async () => {
    const fake = new FakeStripe();
    const creators = new CreatorBook(() => Date.parse('2026-12-16T00:00:00Z'));
    creators.create('QUEEN', 'Queen');
    const plus = billing(fake, creators);
    fake.subs.set('sub_test', {
      id: 'sub_test',
      status: 'active',
      customerId: 'cus_test',
      metadata: {},
      cancelAtPeriodEnd: false,
      periodEnd: 1_900_000_000,
      description: null,
    });
    fake.invoices.set('in_1', { id: 'in_1', amountPaid: 500, subscriptionId: 'sub_test', customerId: 'cus_test' });
    const early = signedEvent('invoice.paid', 'in_1', 'evt_early');
    expect((await plus.handleWebhook(Buffer.from(early.payload), early.header)).status).toBe('retry');
    fake.subs.get('sub_test')!.metadata = {
      entitlement_id: ENTITLEMENT,
      ref: 'QUEEN',
      commission_rate: '0.5',
    };
    fake.customers.set('cus_test', { id: 'cus_test', deleted: false, metadata: { entitlement_id: ENTITLEMENT } });
    const paid = signedEvent('invoice.paid', 'in_1', 'evt_paid');
    expect((await plus.handleWebhook(Buffer.from(paid.payload), paid.header)).status).toBe('ok');
    expect((await plus.handleWebhook(Buffer.from(paid.payload), paid.header)).status).toBe('ok');
    expect(creators.snapshot()[0]?.checkouts).toBe(1);
    expect(creators.snapshot()[0]?.grossCents).toBe(500);
    const stale = signedEvent('customer.subscription.deleted', 'sub_test', 'evt_stale');
    fake.subs.get('sub_test')!.status = 'active';
    const heard: boolean[] = [];
    plus.setListener((_id, entitled) => heard.push(entitled));
    expect((await plus.handleWebhook(Buffer.from(stale.payload), stale.header)).status).toBe('ok');
    expect(heard.at(-1)).toBe(true);
    fake.subs.get('sub_test')!.status = 'canceled';
    const ended = signedEvent('customer.subscription.deleted', 'sub_test', 'evt_ended');
    expect((await plus.handleWebhook(Buffer.from(ended.payload), ended.header)).status).toBe('ok');
    expect(heard.at(-1)).toBe(false);
    expect((await plus.handleWebhook(Buffer.from('{}'), 'bad')).status).toBe('invalid');
  });

  it('restores another browser from the code and rejects a tampered cookie', async () => {
    const fake = new FakeStripe();
    const plus = billing(fake);
    fake.customers.set('cus_test', { id: 'cus_test', deleted: false, metadata: { entitlement_id: ENTITLEMENT } });
    fake.subs.set('sub_test', {
      id: 'sub_test',
      status: 'active',
      customerId: 'cus_test',
      metadata: { entitlement_id: ENTITLEMENT },
      cancelAtPeriodEnd: true,
      periodEnd: 1_900_000_000,
      description: null,
    });
    const restored = await plus.restore(ENTITLEMENT);
    expect(restored.ok).toBe(true);
    expect(await plus.restore('nope')).toMatchObject({ ok: false });
    const claim = { entitlementId: ENTITLEMENT, customerId: 'cus_test' };
    const cookie = `yap_plus=${signPlusCookie(claim, SIGNING)}`;
    expect(readPlusCookie(cookie, SIGNING)?.entitlementId).toBe(ENTITLEMENT);
    expect(readPlusCookie(cookie.slice(0, -1) + (cookie.endsWith('a') ? 'b' : 'a'), SIGNING)).toBeNull();
    const running = await startServer({
      port: 0,
      host: '127.0.0.1',
      publicUrl: 'http://127.0.0.1',
      logLevel: 'error',
      stripeSecretKey: SIGNING,
      stripePriceId: 'price_test',
      stripeWebhookSecret: SECRET,
      stripe: fake,
      meteredDomain: '',
      meteredSecretKey: '',
      turnUrls: [],
      turnUsername: '',
      turnCredential: '',
    });
    try {
      const anon = await fetch(`${running.url}/api/plus`);
      expect(await anon.json()).toMatchObject({ entitled: false, checkout: true });
      const checkout = await fetch(`${running.url}/api/plus/checkout`, { method: 'POST', redirect: 'manual' });
      expect(checkout.status).toBe(303);
      const setCookie = checkout.headers.get('set-cookie') ?? '';
      expect(setCookie).toContain('yap_plus=');
      expect(setCookie).toContain('HttpOnly');
      const again = await fetch(`${running.url}/api/plus/checkout`, {
        method: 'POST',
        redirect: 'manual',
        headers: { cookie: setCookie.split(';')[0] ?? '' },
      });
      expect(again.headers.get('location')).toBe(checkout.headers.get('location'));
      expect(fake.creates).toBe(1);
      const forged = await fetch(`${running.url}/api/plus`, { headers: { cookie: 'yap_plus=forged.token' } });
      expect(await forged.json()).toMatchObject({ entitled: false, restoreCode: null });
    } finally {
      await running.close();
    }
  });
});
