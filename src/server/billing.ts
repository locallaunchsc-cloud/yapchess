import crypto from 'node:crypto';
import { checkoutMetadata } from '../shared/creator';
import { isEntitlementId, PLUS_PRICE_LABEL, type PlusStatus } from '../shared/plus';
import type { PlusClaim } from './plus-cookie';
import type { Charge, Cust, StripeGateway, Sub } from './stripe-gateway';

const CACHE_MS = 20_000;
const NOT_ACTIVE = 'That code is not an active YapChess+ subscription.';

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
    };
  }

  async beginCheckout(claim: PlusClaim | null, ref: string | null, origin: string): Promise<CheckoutStart> {
    const entitlementId = claim?.entitlementId ?? crypto.randomBytes(16).toString('base64url');
    const prior = claim?.checkoutSessionId;
    if (prior) {
      const existing = await this.gateway.retrieveCheckoutSession(prior);
      if (existing.clientReferenceId === entitlementId && existing.status === 'open' && existing.url) {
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
    const code = ref && this.creators.has(ref) ? ref : null;
    const metadata = { entitlement_id: entitlementId, ...checkoutMetadata(code, this.commissionRate) };
    const session = await this.gateway.createCheckoutSession(
      {
        priceId: this.priceId,
        successUrl: `${origin}/plus/success?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${origin}/?plus=closed`,
        clientReferenceId: entitlementId,
        description: `YapChess+ restore code ${entitlementId}`,
        metadata,
      },
      `yap-co-${entitlementId}-${code ?? 'none'}-${prior ?? 'first'}`,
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
    if (!sub) return this.remember(claim.entitlementId, this.anonymousStatus());
    return this.remember(claim.entitlementId, this.judge(customer, sub, claim.entitlementId));
  }

  async restore(code: string): Promise<{ ok: true; claim: PlusClaim; status: PlusStatus } | { ok: false; message: string }> {
    if (!isEntitlementId(code)) return { ok: false, message: NOT_ACTIVE };
    const customer = await this.gateway.searchCustomerByEntitlement(code);
    if (!customer || customer.deleted || customer.metadata.entitlement_id !== code) return { ok: false, message: NOT_ACTIVE };
    const sub = pickSub(await this.gateway.listSubscriptions(customer.id));
    if (!sub) return { ok: false, message: NOT_ACTIVE };
    const status = this.judge(customer, sub, code);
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
      const nextMeta = attribution(metadata, entitlementId);
      let nextCustomer = customer;
      if (customer.metadata.entitlement_id !== entitlementId) {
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
    const entitled = sub.status === 'active' && !revoked && customer.metadata.entitlement_id === entitlementId;
    return {
      entitled,
      checkout: true,
      priceLabel: PLUS_PRICE_LABEL,
      restoreCode: entitled ? entitlementId : null,
      cancelAtPeriodEnd: entitled && sub.cancelAtPeriodEnd,
      currentPeriodEnd: entitled ? sub.periodEnd : null,
    };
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
