import Stripe from 'stripe';

export type CheckoutParams = {
  priceId: string;
  successUrl: string;
  cancelUrl: string;
  clientReferenceId: string;
  description: string;
  metadata: Record<string, string>;
  /** 'subscription' (default) or a one-time 'payment' for lifetime. */
  mode?: 'subscription' | 'payment';
  /** Free trial days for a subscription checkout. */
  trialDays?: number;
};

export type CheckoutSession = {
  id: string;
  url: string | null;
  status: string | null;
  paymentStatus: string | null;
  clientReferenceId: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  metadata: Record<string, string>;
  mode?: string | null;
  amountTotal?: number | null;
};

export type Sub = {
  id: string;
  status: string;
  customerId: string;
  metadata: Record<string, string>;
  cancelAtPeriodEnd: boolean;
  periodEnd: number | null;
  description: string | null;
};

export type Cust = {
  id: string;
  deleted: boolean;
  metadata: Record<string, string>;
};

export type Inv = {
  id: string;
  amountPaid: number;
  subscriptionId: string | null;
  customerId: string | null;
};

export type Charge = {
  id: string;
  refunded: boolean;
  customerId: string | null;
};

export type Dispute = {
  id: string;
  chargeId: string | null;
};

export type GatewayEvent = {
  id: string;
  type: string;
  objectId: string;
};

export interface StripeGateway {
  createCheckoutSession(params: CheckoutParams, idempotencyKey: string): Promise<CheckoutSession>;
  retrieveCheckoutSession(id: string): Promise<CheckoutSession>;
  retrieveSubscription(id: string): Promise<Sub>;
  updateSubscription(id: string, metadata: Record<string, string>, description?: string): Promise<Sub>;
  retrieveCustomer(id: string): Promise<Cust>;
  updateCustomer(id: string, metadata: Record<string, string>): Promise<Cust>;
  searchCustomerByEntitlement(entitlementId: string): Promise<Cust | null>;
  listSubscriptions(customerId: string): Promise<Sub[]>;
  ensurePortalConfiguration(): Promise<string>;
  createPortalSession(customerId: string, configuration: string, returnUrl: string): Promise<string>;
  retrieveInvoice(id: string): Promise<Inv>;
  retrieveCharge(id: string): Promise<Charge>;
  retrieveDispute(id: string): Promise<Dispute>;
  /** Active price id for a lookup key, or null. Optional so older fakes keep working. */
  findPriceByLookupKey?(lookupKey: string): Promise<string | null>;
  /** Customers whose metadata has key=value. Optional. */
  countCustomersByMetadata?(key: string, value: string): Promise<number>;
  constructEvent(raw: Buffer, signature: string, secret: string): GatewayEvent;
}

function idOf(value: unknown): string | null {
  if (typeof value === 'string' && value) return value;
  if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'string') return value.id;
  return null;
}

function meta(value: Stripe.Metadata | null | undefined): Record<string, string> {
  return value ? { ...value } : {};
}

function mapSession(session: Stripe.Checkout.Session): CheckoutSession {
  return {
    id: session.id,
    url: session.url,
    status: session.status,
    paymentStatus: session.payment_status,
    clientReferenceId: session.client_reference_id,
    customerId: idOf(session.customer),
    subscriptionId: idOf(session.subscription),
    metadata: meta(session.metadata),
    mode: session.mode,
    amountTotal: session.amount_total,
  };
}

function mapSub(sub: Stripe.Subscription): Sub {
  const itemEnd = sub.items?.data?.[0]?.current_period_end ?? null;
  return {
    id: sub.id,
    status: sub.status,
    customerId: idOf(sub.customer) ?? '',
    metadata: meta(sub.metadata),
    cancelAtPeriodEnd: sub.cancel_at_period_end,
    periodEnd: itemEnd ?? sub.cancel_at,
    description: sub.description,
  };
}

function mapCustomer(customer: Stripe.Customer | Stripe.DeletedCustomer): Cust {
  if (customer.deleted) return { id: customer.id, deleted: true, metadata: {} };
  return { id: customer.id, deleted: false, metadata: meta(customer.metadata) };
}

function mapInvoice(invoice: Stripe.Invoice): Inv {
  const details = invoice.parent?.type === 'subscription_details' ? invoice.parent.subscription_details : null;
  return {
    id: invoice.id,
    amountPaid: invoice.amount_paid,
    subscriptionId: idOf(details?.subscription),
    customerId: idOf(invoice.customer),
  };
}

export function liveStripeGateway(secretKey: string): StripeGateway {
  const stripe = new Stripe(secretKey);

  return {
    async createCheckoutSession(params, idempotencyKey) {
      if (params.mode === 'payment') {
        const session = await stripe.checkout.sessions.create(
          {
            mode: 'payment',
            ui_mode: 'hosted_page',
            origin_context: 'web',
            integration_identifier: 'hosted_web_0001',
            line_items: [{ price: params.priceId, quantity: 1 }],
            customer_creation: 'always',
            success_url: params.successUrl,
            cancel_url: params.cancelUrl,
            client_reference_id: params.clientReferenceId,
            metadata: params.metadata,
            payment_intent_data: { description: params.description, metadata: params.metadata },
          },
          { idempotencyKey },
        );
        return mapSession(session);
      }
      const session = await stripe.checkout.sessions.create(
        {
          mode: 'subscription',
          ui_mode: 'hosted_page',
          origin_context: 'web',
          integration_identifier: 'hosted_web_0001',
          line_items: [{ price: params.priceId, quantity: 1 }],
          success_url: params.successUrl,
          cancel_url: params.cancelUrl,
          client_reference_id: params.clientReferenceId,
          metadata: params.metadata,
          subscription_data: {
            description: params.description,
            metadata: params.metadata,
            billing_mode: { type: 'flexible' },
            ...(params.trialDays ? { trial_period_days: params.trialDays } : {}),
          },
          ...(params.trialDays ? { payment_method_collection: 'always' as const } : {}),
        },
        { idempotencyKey },
      );
      return mapSession(session);
    },
    async retrieveCheckoutSession(id) {
      return mapSession(await stripe.checkout.sessions.retrieve(id));
    },
    async retrieveSubscription(id) {
      return mapSub(await stripe.subscriptions.retrieve(id));
    },
    async updateSubscription(id, metadata, description) {
      return mapSub(await stripe.subscriptions.update(id, { metadata, ...(description ? { description } : {}) }));
    },
    async retrieveCustomer(id) {
      return mapCustomer(await stripe.customers.retrieve(id));
    },
    async updateCustomer(id, metadata) {
      return mapCustomer(await stripe.customers.update(id, { metadata }));
    },
    async searchCustomerByEntitlement(entitlementId) {
      const found = await stripe.customers.search({
        query: `metadata['entitlement_id']:'${entitlementId}'`,
        limit: 5,
      });
      const customer = found.data[0];
      return customer ? mapCustomer(customer) : null;
    },
    async listSubscriptions(customerId) {
      const list = await stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 10 });
      return list.data.map(mapSub);
    },
    async ensurePortalConfiguration() {
      const existing = await stripe.billingPortal.configurations.list({ limit: 20, active: true });
      const match = existing.data.find(
        (item) => item.metadata?.yapchess === 'plus' && item.features.subscription_cancel.mode === 'at_period_end',
      );
      if (match) return match.id;
      const created = await stripe.billingPortal.configurations.create({
        metadata: { yapchess: 'plus' },
        business_profile: { headline: 'Manage YapChess+' },
        features: {
          invoice_history: { enabled: true },
          payment_method_update: { enabled: true },
          subscription_cancel: { enabled: true, mode: 'at_period_end', proration_behavior: 'none' },
        },
      });
      return created.id;
    },
    async createPortalSession(customerId, configuration, returnUrl) {
      const session = await stripe.billingPortal.sessions.create({
        customer: customerId,
        configuration,
        return_url: returnUrl,
      });
      return session.url;
    },
    async retrieveInvoice(id) {
      return mapInvoice(await stripe.invoices.retrieve(id));
    },
    async retrieveCharge(id) {
      const charge = await stripe.charges.retrieve(id);
      return { id: charge.id, refunded: charge.refunded, customerId: idOf(charge.customer) };
    },
    async retrieveDispute(id) {
      const dispute = await stripe.disputes.retrieve(id);
      return { id: dispute.id, chargeId: idOf(dispute.charge) };
    },
    async findPriceByLookupKey(lookupKey) {
      const list = await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
      return list.data[0]?.id ?? null;
    },
    async countCustomersByMetadata(key, value) {
      let count = 0;
      let page: string | undefined;
      for (let i = 0; i < 10; i += 1) {
        const found = await stripe.customers.search({
          query: `metadata['${key}']:'${value}'`,
          limit: 100,
          ...(page ? { page } : {}),
        });
        count += found.data.length;
        if (!found.has_more || !found.next_page) break;
        page = found.next_page;
      }
      return count;
    },
    constructEvent(raw, signature, secret) {
      const event = stripe.webhooks.constructEvent(raw, signature, secret);
      const object = event.data.object as { id?: string };
      return { id: event.id, type: event.type, objectId: typeof object.id === 'string' ? object.id : '' };
    },
  };
}
