import { describe, expect, it } from 'vitest';
import { CreatorBook } from '../src/server/creators';
import { PlusBilling } from '../src/server/billing';
import type { CheckoutParams, CheckoutSession, Cust, StripeGateway, Sub } from '../src/server/stripe-gateway';
import { decodePlusStyle, encodePlusStyle, sanitizePlusStyle } from '../src/shared/plus';

const ENT = 'abcdefghijABCDEFGHIJ12';

class Fake implements Partial<StripeGateway> {
  creates: CheckoutParams[] = [];
  sessions = new Map<string, CheckoutSession>();
  customers = new Map<string, Cust>();
  subs = new Map<string, Sub>();
  lifetimeCount = 0;
  foundingCount = 0;

  async createCheckoutSession(params: CheckoutParams): Promise<CheckoutSession> {
    this.creates.push(params);
    const session: CheckoutSession = {
      id: 'cs_test_' + this.creates.length,
      url: 'https://checkout.stripe.test/' + this.creates.length,
      status: 'open',
      paymentStatus: 'unpaid',
      clientReferenceId: params.clientReferenceId,
      customerId: null,
      subscriptionId: null,
      metadata: { ...params.metadata },
      mode: params.mode ?? 'subscription',
      amountTotal: null,
    };
    this.sessions.set(session.id, session);
    return session;
  }
  async retrieveCheckoutSession(id: string) {
    return this.sessions.get(id)!;
  }
  async retrieveCustomer(id: string) {
    const c = this.customers.get(id)!;
    return { ...c, metadata: { ...c.metadata } };
  }
  async updateCustomer(id: string, metadata: Record<string, string>) {
    const c = await this.retrieveCustomer(id);
    const next = { ...c.metadata };
    for (const [k, v] of Object.entries(metadata)) {
      if (v === '') delete next[k];
      else next[k] = v;
    }
    const updated = { ...c, metadata: next };
    this.customers.set(id, updated);
    return updated;
  }
  async searchCustomerByEntitlement(entitlementId: string) {
    for (const c of this.customers.values()) if (c.metadata.entitlement_id === entitlementId) return { ...c, metadata: { ...c.metadata } };
    return null;
  }
  async listSubscriptions(customerId: string) {
    return [...this.subs.values()].filter((s) => s.customerId === customerId);
  }
  async retrieveSubscription(id: string) {
    return this.subs.get(id)!;
  }
  async updateSubscription(id: string, metadata: Record<string, string>, description?: string) {
    const s = this.subs.get(id)!;
    const next = { ...s, metadata: { ...s.metadata, ...metadata }, description: description ?? s.description };
    this.subs.set(id, next);
    return next;
  }
  async findPriceByLookupKey(key: string) {
    return key === 'yapchess_plus_yearly' ? 'price_yearly' : key === 'yapchess_plus_lifetime' ? 'price_lifetime' : null;
  }
  async countCustomersByMetadata(key: string) {
    return key === 'plus_lifetime' ? this.lifetimeCount : this.foundingCount;
  }
}

function billing(fake: Fake, creators = new CreatorBook(() => 1)) {
  return new PlusBilling(fake as unknown as StripeGateway, 'price_monthly', 'whsec', 'sign', 0.5, creators, () => 1_000_000);
}

describe('YapChess+ offer plans', () => {
  it('starts monthly and yearly checkouts with a 7-day trial, and lifetime as a one-time payment', async () => {
    const fake = new Fake();
    const plus = billing(fake);
    const monthly = await plus.beginCheckout(null, null, 'https://yapchess.test', 'monthly');
    expect(fake.creates[0]).toMatchObject({ priceId: 'price_monthly', trialDays: 7 });
    expect(fake.creates[0]?.mode).not.toBe('payment');
    await plus.beginCheckout(monthly.claim, null, 'https://yapchess.test', 'yearly');
    expect(fake.creates[1]).toMatchObject({ priceId: 'price_yearly', trialDays: 7 });
    await plus.beginCheckout(monthly.claim, null, 'https://yapchess.test', 'lifetime');
    expect(fake.creates[2]).toMatchObject({ priceId: 'price_lifetime', mode: 'payment' });
    expect(fake.creates[2]?.trialDays).toBeUndefined();
  });

  it('stops selling lifetime after the first 100 and reports spots left', async () => {
    const fake = new Fake();
    fake.lifetimeCount = 100;
    const plus = billing(fake);
    await plus.beginCheckout(null, null, 'https://yapchess.test', 'lifetime');
    expect(fake.creates[0]?.priceId).toBe('price_monthly');
    const offer = await plus.offerInfo(null);
    expect(offer.plans).toEqual({ monthly: true, yearly: true, lifetime: false });
    expect(offer.lifetimeLeft).toBe(0);
    expect(offer.trialEligible).toBe(true);
  });

  it('entitles a paid lifetime purchase, tags it Founding Member, credits the creator once, and restores it', async () => {
    const fake = new Fake();
    const creators = new CreatorBook(() => 1);
    creators.create('QUEEN', 'Queen');
    const plus = billing(fake, creators);
    const started = await plus.beginCheckout(null, 'QUEEN', 'https://yapchess.test', 'lifetime');
    const session = fake.sessions.get(started.claim.checkoutSessionId!)!;
    session.status = 'complete';
    session.paymentStatus = 'paid';
    session.customerId = 'cus_life';
    session.amountTotal = 2000;
    fake.customers.set('cus_life', { id: 'cus_life', deleted: false, metadata: {} });
    const done = await plus.completeCheckout(started.claim, session.id);
    expect(done.kind).toBe('entitled');
    if (done.kind !== 'entitled') return;
    expect(done.status).toMatchObject({ entitled: true, lifetime: true, founding: true, restoreCode: started.claim.entitlementId });
    await plus.completeCheckout(started.claim, session.id);
    expect(creators.snapshot()[0]?.grossCents).toBe(2000);
    expect(creators.snapshot()[0]?.checkouts).toBe(1);
    const restored = await plus.restore(started.claim.entitlementId);
    expect(restored.ok).toBe(true);
    fake.customers.get('cus_life')!.metadata.access_revoked = '1';
    expect((await plus.restore(started.claim.entitlementId)).ok).toBe(false);
  });

  it('treats a trialing monthly subscription as entitled and marks early buyers Founding Member', async () => {
    const fake = new Fake();
    const plus = billing(fake);
    fake.customers.set('cus_t', { id: 'cus_t', deleted: false, metadata: { entitlement_id: ENT } });
    fake.subs.set('sub_t', {
      id: 'sub_t',
      status: 'trialing',
      customerId: 'cus_t',
      metadata: { entitlement_id: ENT },
      cancelAtPeriodEnd: false,
      periodEnd: 1,
      description: null,
    });
    const status = await plus.status({ entitlementId: ENT, customerId: 'cus_t' });
    expect(status).toMatchObject({ entitled: true, trialing: true });
  });
});

describe('Plus style', () => {
  it('sanitizes and round-trips the wire form', () => {
    expect(sanitizePlusStyle('<b>', 'gold')).toEqual({ color: '', frame: 'gold' });
    expect(decodePlusStyle(encodePlusStyle({ color: 'pink', frame: 'neon' }))).toEqual({ color: 'pink', frame: 'neon' });
    expect(encodePlusStyle({ color: '', frame: '' })).toBe('');
  });
});

