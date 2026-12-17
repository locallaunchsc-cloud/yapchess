import crypto from 'node:crypto';
import { checkoutMetadata } from '../shared/creator';
import {
  FOUNDING_MEMBER_LIMIT,
  isEntitlementId,
  LIFETIME_LIMIT,
  parsePlusPlan,
  PLUS_PRICE_LABEL,
  PLUS_TRIAL_DAYS,
  type PlusPlan,
  type PlusStatus,
} from '../shared/plus';
import type { PlusClaim } from './plus-cookie';
import type { Charge, Cust, StripeGateway, Sub } from './stripe-gateway';

const CACHE_MS = 20_000;
const NOT_ACTIVE = 'That code is not an active YapChess+ subscription.';
const COUNT_CACHE_MS = 60_000;
export const YEARLY_LOOKUP_KEY = 'yapchess_plus_yearly';
export const LIFETIME_LOOKUP_KEY = 'yapchess_plus_lifetime';

export type CheckoutStart = {
  url: string;
  claim: PlusClaim;
};

export type CheckoutFinish =
  | { kind: 'entitled'; claim: PlusClaim; status: PlusStatus }
  | { kind: 'processing'; claim: PlusClaim; status: PlusStatus }
  | { kind: 'mismatch' }
  | { kind: 'unpaid' };

export type WebhookResult = { status: 'ok' | 'invalid' | 'retry' };

type Listener = (entitlementId: string, entitled: boolean) => void;

type CreatorSink = {
  has: (code: string) => boolean;
  noteCheckout: (code: string, grossCents: number) => void;
};

export class PlusBilling {
  private readonly cache = new Map<string, { at: number; status: PlusStatus }>();
  private readonly done = new Set<string>();
  private readonly tails = new Map<string, Promise<unknown>>();
  private listener: Listener = () => {};
  private portalConfigId: string | null = null;
  private planPrices: { yearly: string | null; lifetime: string | null } | null = null;
  private planPricesAt = 0;
  private counts = new Map<string, { at: number; count: number }>();

  constructor(
    private readonly gateway: StripeGateway,
    private readonly priceId: string,
    private readonly webhookSecret: string,
    private readonly cookieSecret: string,
    private readonly commissionRate: number,
    private readonly creators: CreatorSink,
    private readonly now: () => number,
  ) {}

  get signingSecret(): string {
    return this.cookieSecret;
  }

  setListener(listener: Listener) {
    this.listener = listener;
  }

  anonymousStatus(): PlusStatus {
    return {
      entitled: false,
      checkout: true,
      priceLabel: PLUS_PRICE_LABEL,
      restoreCode: null,
      cancelAtPeriodEnd: false,
      currentPeriodEnd: null,
      founding: false,
      lifetime: false,
      trialing: false,
      trialEligible: true,
    };
  }

  /** Public offer info for a browser that is not Plus: which plans are open and trial eligibility. */
  async offerInfo(claim: PlusClaim | null): Promise<PlusStatus> {
    const base = claim ? await this.status(claim) : this.anonymousStatus();
    const prices = await this.prices();
    const lifetimeSold = prices.lifetime ? await this.countMeta('plus_lifetime', '1') : LIFETIME_LIMIT;
    const lifetimeLeft = Math.max(0, LIFETIME_LIMIT - lifetimeSold);
    let trialEligible = true;
    if (claim?.customerId || (claim && base.entitled)) {
      try {
        const customer = claim ? await this.customerFor(claim) : null;
        if (customer && !customer.deleted) {
          trialEligible = customer.metadata.trial_used !== '1' && (await this.gateway.listSubscriptions(customer.id)).length === 0;
        }
      } catch {
        trialEligible = true;
      }
    }
    return {
      ...base,
      trialEligible: !base.entitled && trialEligible,
      plans: { monthly: true, yearly: Boolean(prices.yearly), lifetime: Boolean(prices.lifetime) && lifetimeLeft > 0 },
      lifetimeLeft: prices.lifetime ? lifetimeLeft : null,
    };
  }

  private async prices(): Promise<{ yearly: string | null; lifetime: string | null }> {
    if (this.planPrices && this.now() - this.planPricesAt < 10 * 60_000) return this.planPrices;
    const find = this.gateway.findPriceByLookupKey?.bind(this.gateway);
    if (!find) return { yearly: null, lifetime: null };
    try {
      const [yearly, lifetime] = await Promise.all([find(YEARLY_LOOKUP_KEY), find(LIFETIME_LOOKUP_KEY)]);
      this.planPrices = { yearly, lifetime };
      this.planPricesAt = this.now();
    } catch {
      this.planPrices = this.planPrices ?? { yearly: null, lifetime: null };
    }
    return this.planPrices;
  }

  private async countMeta(key: string, value: string): Promise<number> {
    const cached = this.counts.get(key);
    if (cached && this.now() - cached.at < COUNT_CACHE_MS) return cached.count;
    const counter = this.gateway.countCustomersByMetadata?.bind(this.gateway);
    if (!counter) return 0;
    try {
      const count = await counter(key, value);
      this.counts.set(key, { at: this.now(), count });
      return count;
    } catch {
      return cached?.count ?? 0;
    }
  }

  async beginCheckout(
    claim: PlusClaim | null,
    ref: string | null,
    origin: string,
    requestedPlan: PlusPlan = 'monthly',
  ): Promise<CheckoutStart> {
    const entitlementId = claim?.entitlementId ?? crypto.randomBytes(16).toString('base64url');
    const prior = claim?.checkoutSessionId;
    let plan: PlusPlan = requestedPlan;
    if (prior) {
      const existing = await this.gateway.retrieveCheckoutSession(prior);
      const samePlan = parsePlusPlan(existing.metadata.plan) === plan || !existing.metadata.plan && plan === 'monthly' && existing.mode !== 'payment';
      if (existing.clientReferenceId === entitlementId && existing.status === 'open' && existing.url && samePlan) {
        return { url: existing.url, claim: { entitlementId, customerId: claim?.customerId, checkoutSessionId: existing.id } };
      }
      if (existing.clientReferenceId === entitlementId && existing.status === 'complete') {
        const current = await this.status({ entitlementId, customerId: claim?.customerId, checkoutSessionId: existing.id });
        if (current.entitled) {
          return {
            url: `${origin}/plus/success?session_id=${existing.id}`,
            claim: { entitlementId, customerId: claim?.customerId, checkoutSessionId: existing.id },
          };
        }
      }
    }
    const prices = await this.prices();
    if (plan === 'yearly' && !prices.yearly) plan = 'monthly';
    if (plan === 'lifetime') {
      const sold = prices.lifetime ? await this.countMeta('plus_lifetime', '1') : LIFETIME_LIMIT;
      if (!prices.lifetime || sold >= LIFETIME_LIMIT) plan = 'monthly';
    }
    const priceId = plan === 'yearly' ? prices.yearly! : plan === 'lifetime' ? prices.lifetime! : this.priceId;
    let trialDays = 0;
    if (plan !== 'lifetime') {
      trialDays = PLUS_TRIAL_DAYS;
      const customerId = claim?.customerId;
      if (customerId) {
        try {
          const customer = await this.gateway.retrieveCustomer(customerId);
          const subs = customer.deleted ? [] : await this.gateway.listSubscriptions(customer.id);
          if (customer.deleted || customer.metadata.trial_used === '1' || subs.length > 0) trialDays = 0;
        } catch {
          trialDays = 0;
        }
      }
    }
    const code = ref && this.creators.has(ref) ? ref : null;
    const metadata = { entitlement_id: entitlementId, plan, ...checkoutMetadata(code, this.commissionRate) };
    const session = await this.gateway.createCheckoutSession(
      {
        priceId,
        mode: plan === 'lifetime' ? 'payment' : 'subscription',
        ...(trialDays ? { trialDays } : {}),
        successUrl: `${origin}/plus/success?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${origin}/?plus=closed`,
        clientReferenceId: entitlementId,
        description: `YapChess+ restore code ${entitlementId}`,
        metadata,
      },
      `yap-co-${entitlementId}-${code ?? 'none'}-${prior ?? 'first'}-${plan}-${trialDays}`,
    );
    if (!session.url) throw new Error('checkout_url_missing');
    return {
      url: session.url,
      claim: { entitlementId, customerId: claim?.customerId, checkoutSessionId: session.id },
    };
  }

  async completeCheckout(claim: PlusClaim, sessionId: string): Promise<CheckoutFinish> {
    const session = await this.gateway.retrieveCheckoutSession(sessionId);
    if (session.clientReferenceId !== claim.entitlementId) return { kind: 'mismatch' };
    if (session.metadata.entitlement_id && session.metadata.entitlement_id !== claim.entitlementId) return { kind: 'mismatch' };
    if (isLifetimeSession(session)) {
      if (!session.customerId || session.paymentStatus !== 'paid') {
        return session.status === 'open' || session.paymentStatus === 'unpaid'
          ? { kind: 'processing', claim, status: this.anonymousStatus() }
          : { kind: 'unpaid' };
      }
      try {
        const status = await this.provisionLifetime(session.customerId, claim.entitlementId, session.metadata, session.amountTotal ?? 0, session.id);
        const next: PlusClaim = { entitlementId: claim.entitlementId, customerId: session.customerId, checkoutSessionId: session.id };
        if (!status.entitled) return { kind: 'processing', claim: next, status };
        return { kind: 'entitled', claim: next, status };
      } catch (error) {
        if (error instanceof EntitlementMismatch) return { kind: 'mismatch' };
        throw error;
      }
    }
    if (!session.customerId || !session.subscriptionId) {
      return session.paymentStatus === 'unpaid' || session.status === 'open' ? { kind: 'processing', claim, status: this.anonymousStatus() } : { kind: 'unpaid' };
    }
    try {
      const status = await this.provision(session.customerId, session.subscriptionId, claim.entitlementId, session.metadata);
      const next: PlusClaim = { entitlementId: claim.entitlementId, customerId: session.customerId, checkoutSessionId: session.id };
      if (!status.entitled) return { kind: 'processing', claim: next, status };
      return { kind: 'entitled', claim: next, status };
    } catch (error) {
      if (error instanceof EntitlementMismatch) return { kind: 'mismatch' };
      throw error;
    }
  }

  async status(claim: PlusClaim): Promise<PlusStatus> {
    const cached = this.cache.get(claim.entitlementId);
    if (cached && this.now() - cached.at < CACHE_MS) return cached.status;
    const customer = await this.customerFor(claim);
    if (!customer || customer.deleted) return this.remember(claim.entitlementId, this.anonymousStatus());
    if (customer.metadata.entitlement_id && customer.metadata.entitlement_id !== claim.entitlementId) {
      return this.remember(claim.entitlementId, this.anonymousStatus());
    }
    const subs = await this.gateway.listSubscriptions(customer.id);
    const sub = pickSub(subs);
    if (!sub) return this.remember(claim.entitlementId, this.judgeLifetime(customer, claim.entitlementId));
    const judged = this.judge(customer, sub, claim.entitlementId);
    if (judged.entitled) return this.remember(claim.entitlementId, judged);
    const life = this.judgeLifetime(customer, claim.entitlementId);
    return this.remember(claim.entitlementId, life.entitled ? life : judged);
  }

  async restore(code: string): Promise<{ ok: true; claim: PlusClaim; status: PlusStatus } | { ok: false; message: string }> {
    if (!isEntitlementId(code)) return { ok: false, message: NOT_ACTIVE };
    const customer = await this.gateway.searchCustomerByEntitlement(code);
    if (!customer || customer.deleted || customer.metadata.entitlement_id !== code) return { ok: false, message: NOT_ACTIVE };
    const sub = pickSub(await this.gateway.listSubscriptions(customer.id));
    let status = sub ? this.judge(customer, sub, code) : this.judgeLifetime(customer, code);
    if (!status.entitled) {
      const life = this.judgeLifetime(customer, code);
      if (life.entitled) status = life;
    }
    if (!status.entitled) return { ok: false, message: NOT_ACTIVE };
    this.remember(code, status);
    return { ok: true, claim: { entitlementId: code, customerId: customer.id }, status };
  }

  async portalUrl(claim: PlusClaim, returnUrl: string): Promise<string | null> {
    const customer = await this.customerFor(claim);
    if (!customer || customer.deleted) return null;
    if (customer.metadata.entitlement_id && customer.metadata.entitlement_id !== claim.entitlementId) return null;
    if (!this.portalConfigId) this.portalConfigId = await this.gateway.ensurePortalConfiguration();
    return this.gateway.createPortalSession(customer.id, this.portalConfigId, returnUrl);
  }

  async handleWebhook(raw: Buffer, signature: string): Promise<WebhookResult> {
    let event;
    try {
      event = this.gateway.constructEvent(raw, signature, this.webhookSecret);
    } catch {
      return { status: 'invalid' };
    }
    if (!event.id || !event.objectId) return { status: 'invalid' };
    return this.exclusive(`evt:${event.id}`, async () => {
      if (this.done.has(event.id)) return { status: 'ok' };
      const result = await this.dispatch(event.type, event.objectId);
      if (result.status === 'ok') {
        this.done.add(event.id);
        if (this.done.size > 2000) {
          const oldest = this.done.values().next().value;
          if (oldest) this.done.delete(oldest);
        }
      }
      return result;
    });
  }

  private async dispatch(type: string, objectId: string): Promise<WebhookResult> {
    if (type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded') {
      return this.onCheckout(objectId);
    }
    if (type === 'invoice.paid') return this.onInvoicePaid(objectId);
    if (type === 'invoice.payment_failed') return this.onInvoiceFailed(objectId);
    if (type === 'customer.subscription.updated' || type === 'customer.subscription.deleted') {
      return this.onSubscription(objectId);
    }
    if (type === 'charge.refunded') return this.onCharge(objectId, false);
    if (type === 'charge.dispute.created') return this.onDispute(objectId);
    return { status: 'ok' };
  }

  private async onCheckout(sessionId: string): Promise<WebhookResult> {
    const session = await this.gateway.retrieveCheckoutSession(sessionId);
    const entitlementId = session.clientReferenceId;
    if (!entitlementId || !isEntitlementId(entitlementId)) return { status: 'retry' };
    if (isLifetimeSession(session)) {
      if (!session.customerId) return session.paymentStatus === 'unpaid' ? { status: 'ok' } : { status: 'retry' };
      if (session.paymentStatus !== 'paid') return { status: 'ok' };
      try {
        await this.provisionLifetime(session.customerId, entitlementId, session.metadata, session.amountTotal ?? 0, session.id);
      } catch (error) {
        if (error instanceof EntitlementMismatch) return { status: 'ok' };
        throw error;
      }
      return { status: 'ok' };
    }
    if (!session.customerId || !session.subscriptionId) {
      return session.paymentStatus === 'unpaid' ? { status: 'ok' } : { status: 'retry' };
    }
    try {
      await this.provision(session.customerId, session.subscriptionId, entitlementId, session.metadata);
    } catch (error) {
      if (error instanceof EntitlementMismatch) return { status: 'ok' };
      throw error;
    }
    return { status: 'ok' };
  }

  private async onInvoicePaid(invoiceId: string): Promise<WebhookResult> {
    const invoice = await this.gateway.retrieveInvoice(invoiceId);
    if (!invoice.subscriptionId) return { status: 'ok' };
    const sub = await this.gateway.retrieveSubscription(invoice.subscriptionId);
    const entitlementId = sub.metadata.entitlement_id ?? '';
    if (!isEntitlementId(entitlementId)) return { status: 'retry' };
    return this.exclusive(`sub:${sub.id}`, async () => {
      const fresh = await this.gateway.retrieveSubscription(sub.id);
      if (fresh.metadata.last_paid_invoice !== invoice.id) {
        const metadata = { ...fresh.metadata, last_paid_invoice: invoice.id, access_revoked: '' };
        const updated = await this.gateway.updateSubscription(fresh.id, metadata);
        const ref = updated.metadata.ref ?? fresh.metadata.ref;
        if (ref && this.creators.has(ref)) this.creators.noteCheckout(ref, invoice.amountPaid);
        await this.refresh(updated.customerId, updated.id, entitlementId);
        return { status: 'ok' };
      }
      await this.refresh(fresh.customerId, fresh.id, entitlementId);
      return { status: 'ok' };
    });
  }

  private async onInvoiceFailed(invoiceId: string): Promise<WebhookResult> {
    const invoice = await this.gateway.retrieveInvoice(invoiceId);
    if (!invoice.subscriptionId) return { status: 'ok' };
    const sub = await this.gateway.retrieveSubscription(invoice.subscriptionId);
    const entitlementId = sub.metadata.entitlement_id ?? '';
    if (!isEntitlementId(entitlementId)) return { status: 'retry' };
    await this.refresh(sub.customerId, sub.id, entitlementId);
    return { status: 'ok' };
  }

  private async onSubscription(subscriptionId: string): Promise<WebhookResult> {
    const sub = await this.gateway.retrieveSubscription(subscriptionId);
    const entitlementId = sub.metadata.entitlement_id ?? '';
    if (!isEntitlementId(entitlementId)) return { status: 'ok' };
    await this.refresh(sub.customerId, sub.id, entitlementId);
    return { status: 'ok' };
  }

  private async onDispute(disputeId: string): Promise<WebhookResult> {
    const dispute = await this.gateway.retrieveDispute(disputeId);
    if (!dispute.chargeId) return { status: 'ok' };
    return this.onCharge(dispute.chargeId, true);
  }

  private async onCharge(chargeId: string, force: boolean): Promise<WebhookResult> {
    const charge = await this.gateway.retrieveCharge(chargeId);
    if (!force && !charge.refunded) return { status: 'ok' };
    await this.revoke(charge);
    return { status: 'ok' };
  }

  private async revoke(charge: Charge) {
    if (!charge.customerId) return;
    const customer = await this.gateway.retrieveCustomer(charge.customerId);
    if (customer.deleted) return;
    const entitlementId = customer.metadata.entitlement_id ?? '';
    await this.gateway.updateCustomer(customer.id, { ...customer.metadata, access_revoked: '1' });
    const subs = await this.gateway.listSubscriptions(customer.id);
    for (const sub of subs) {
      await this.gateway.updateSubscription(sub.id, { ...sub.metadata, access_revoked: '1' });
    }
    if (isEntitlementId(entitlementId)) {
      const status = this.anonymousStatus();
      this.cache.set(entitlementId, { at: this.now(), status });
      this.listener(entitlementId, false);
    }
  }

  private async provision(customerId: string, subscriptionId: string, entitlementId: string, metadata: Record<string, string>) {
    return this.exclusive(`sub:${subscriptionId}`, async () => {
      const customer = await this.gateway.retrieveCustomer(customerId);
      const sub = await this.gateway.retrieveSubscription(subscriptionId);
      if (customer.deleted) throw new EntitlementMismatch();
      if (customer.metadata.entitlement_id && customer.metadata.entitlement_id !== entitlementId) throw new EntitlementMismatch();
      if (sub.metadata.entitlement_id && sub.metadata.entitlement_id !== entitlementId) throw new EntitlementMismatch();
      const nextMeta = { ...attribution(metadata, entitlementId), ...(await this.foundingPatch(customer)), trial_used: '1' };
      let nextCustomer = customer;
      if (customer.metadata.entitlement_id !== entitlementId || !customer.metadata.founding_member) {
        nextCustomer = await this.gateway.updateCustomer(customer.id, { ...customer.metadata, ...nextMeta });
      }
      const description = `YapChess+ restore code ${entitlementId}`;
      let nextSub = sub;
      if (sub.metadata.entitlement_id !== entitlementId || sub.description !== description) {
        nextSub = await this.gateway.updateSubscription(sub.id, { ...sub.metadata, ...nextMeta }, description);
      }
      const status = this.judge(nextCustomer, nextSub, entitlementId);
      this.cache.set(entitlementId, { at: this.now(), status });
      this.listener(entitlementId, status.entitled);
      return status;
    });
  }

  private async refresh(customerId: string, subscriptionId: string, entitlementId: string) {
    const customer = await this.gateway.retrieveCustomer(customerId);
    const sub = await this.gateway.retrieveSubscription(subscriptionId);
    if (customer.deleted) {
      this.cache.set(entitlementId, { at: this.now(), status: this.anonymousStatus() });
      this.listener(entitlementId, false);
      return;
    }
    const status = this.judge(customer, sub, entitlementId);
    this.cache.set(entitlementId, { at: this.now(), status });
    this.listener(entitlementId, status.entitled);
  }

  private async customerFor(claim: PlusClaim): Promise<Cust | null> {
    if (claim.customerId) return this.gateway.retrieveCustomer(claim.customerId);
    return this.gateway.searchCustomerByEntitlement(claim.entitlementId);
  }

  private judge(customer: Cust, sub: Sub, entitlementId: string): PlusStatus {
    const revoked = customer.metadata.access_revoked === '1' || sub.metadata.access_revoked === '1';
    const entitled =
      (sub.status === 'active' || sub.status === 'trialing') && !revoked && customer.metadata.entitlement_id === entitlementId;
    return {
      entitled,
      checkout: true,
      priceLabel: PLUS_PRICE_LABEL,
      restoreCode: entitled ? entitlementId : null,
      cancelAtPeriodEnd: entitled && sub.cancelAtPeriodEnd,
      currentPeriodEnd: entitled ? sub.periodEnd : null,
      founding: entitled && customer.metadata.founding_member === '1',
      lifetime: false,
      trialing: entitled && sub.status === 'trialing',
    };
  }

  private judgeLifetime(customer: Cust, entitlementId: string): PlusStatus {
    const entitled =
      customer.metadata.plus_lifetime === '1' &&
      customer.metadata.access_revoked !== '1' &&
      customer.metadata.entitlement_id === entitlementId;
    return {
      ...this.anonymousStatus(),
      entitled,
      restoreCode: entitled ? entitlementId : null,
      founding: entitled,
      lifetime: entitled,
    };
  }

  private async provisionLifetime(
    customerId: string,
    entitlementId: string,
    metadata: Record<string, string>,
    amountTotal: number,
    sessionId: string,
  ): Promise<PlusStatus> {
    return this.exclusive(`life:${customerId}`, async () => {
      const customer = await this.gateway.retrieveCustomer(customerId);
      if (customer.deleted) throw new EntitlementMismatch();
      if (customer.metadata.entitlement_id && customer.metadata.entitlement_id !== entitlementId) throw new EntitlementMismatch();
      let next = customer;
      if (customer.metadata.plus_lifetime !== '1' || customer.metadata.entitlement_id !== entitlementId) {
        next = await this.gateway.updateCustomer(customer.id, {
          ...customer.metadata,
          ...attribution(metadata, entitlementId),
          plus_lifetime: '1',
          founding_member: '1',
          plus_plan: 'lifetime',
        });
        this.counts.delete('plus_lifetime');
        this.counts.delete('founding_member');
      }
      const ref = next.metadata.ref ?? metadata.ref;
      if (ref && this.creators.has(ref) && next.metadata.lifetime_credited !== sessionId && amountTotal > 0) {
        next = await this.gateway.updateCustomer(next.id, { ...next.metadata, lifetime_credited: sessionId });
        this.creators.noteCheckout(ref, amountTotal);
      }
      const status = this.judgeLifetime(next, entitlementId);
      this.cache.set(entitlementId, { at: this.now(), status });
      this.listener(entitlementId, status.entitled);
      return status;
    });
  }

  /** Marks an early buyer as a Founding Member, within the first-batch limit. */
  private async foundingPatch(customer: Cust): Promise<Record<string, string>> {
    if (customer.metadata.founding_member === '1') return {};
    if (customer.metadata.founding_member === '0') return {};
    const count = await this.countMeta('founding_member', '1');
    if (count >= FOUNDING_MEMBER_LIMIT) return { founding_member: '0' };
    this.counts.delete('founding_member');
    return { founding_member: '1' };
  }

  private remember(entitlementId: string, status: PlusStatus): PlusStatus {
    this.cache.set(entitlementId, { at: this.now(), status });
    return status;
  }

  private exclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    this.tails.set(key, run.then(() => undefined, () => undefined));
    return run;
  }
}

class EntitlementMismatch extends Error {}

function isLifetimeSession(session: { mode?: string | null; metadata: Record<string, string>; subscriptionId: string | null }): boolean {
  return session.mode === 'payment' || (session.metadata.plan === 'lifetime' && !session.subscriptionId);
}

function pickSub(subs: Sub[]): Sub | null {
  return subs.find((sub) => sub.status === 'active') ?? subs.find((sub) => sub.status === 'past_due') ?? subs[0] ?? null;
}

function attribution(metadata: Record<string, string>, entitlementId: string): Record<string, string> {
  const next: Record<string, string> = { entitlement_id: entitlementId };
  if (metadata.ref) {
    next.ref = metadata.ref;
    if (metadata.commission_rate) next.commission_rate = metadata.commission_rate;
    if (metadata.commission_recurring) next.commission_recurring = metadata.commission_recurring;
    if (metadata.commission_basis) next.commission_basis = metadata.commission_basis;
  }
  return next;
}
