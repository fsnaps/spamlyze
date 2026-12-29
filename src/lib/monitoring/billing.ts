import "server-only";
import { cancelScheduledEmail } from "@/lib/brevo";
import type Stripe from "stripe";
import { FieldValue } from "firebase-admin/firestore";
import { db } from "@/lib/firebase-admin";
import { stripe } from "@/lib/stripe";
import { site } from "@/lib/site";
import { notifyAdmin } from "@/lib/notify";
import { track } from "@/lib/stats";
import {
  discountedCents,
  firstMonthPercentOff,
  getMonitoringPlan,
  monitoringPlans,
  NO_GUARANTEE_VERSION,
  offerUntilMs,
  type MonitoringPlan,
  type MonitoringPlanId,
} from "./plans";
import { addSite, customersCol, emailKey, isLive, subscriptionsFor, syncSubscription, type SubscriptionSnapshot } from "./store";

// Stripe side of the Monitoring subscription: Checkout (mode subscription), the customer portal
// (card, invoices, cancellation) and the webhooks that mirror the subscription in Firestore.
// Everything is off until MONITORING_ENABLED is "true". Prices and the first month coupon are
// created by hand in Stripe and referenced here by id; checkout refuses them if their amount
// differs from the price we display.

/** Swappable in tests (fake Stripe). */
export const billingDeps = { stripe };

import { monitoringEnabled } from "./config";
import { sendCancellation } from "./cancellation-email";
import { sendWelcome } from "./welcome-email";
import { friendDiscount, introduce, recordPurchase, type CheckoutReward } from "@/lib/referrals/program";
import { referralBlock } from "@/lib/referrals/emails";
import { percentCoupon } from "@/lib/referrals/stripe";
import { AD_SOURCE, parseAcquisition } from "@/lib/ads/source";
export { monitoringEnabled };

const PRICE_ENV: Record<MonitoringPlanId, string> = {
  solo: "MONITORING_STRIPE_PRICE_SOLO",
  trio: "MONITORING_STRIPE_PRICE_TRIO",
  xl: "MONITORING_STRIPE_PRICE_XL",
};
const stripePriceId = (plan: MonitoringPlanId) => process.env[PRICE_ENV[plan]] || null;
/** The plan a Stripe price belongs to (a plan change in the portal swaps the price). */
export const planOfPrice = (priceId: string | null | undefined): MonitoringPlanId | null =>
  monitoringPlans().find((p) => priceId && stripePriceId(p.id) === priceId)?.id ?? null;

export class MonitoringError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** The Stripe customer of this email, created once. */
async function customerFor(email: string): Promise<string> {
  const ref = customersCol().doc(emailKey(email));
  const existing = (await ref.get()).get("stripeCustomerId") as string | undefined;
  if (existing) return existing;
  const c = await billingDeps.stripe().customers.create(
    { email, metadata: { kind: "monitoring" } },
    { idempotencyKey: `monitoring_customer_${emailKey(email)}` },
  );
  await ref.set({ email, stripeCustomerId: c.id, createdAt: FieldValue.serverTimestamp() });
  return c.id;
}

/** Refuses a Stripe price that doesn't match the plan (wrong amount, currency or interval). */
async function checkedPrice(plan: MonitoringPlan): Promise<string> {
  const id = stripePriceId(plan.id);
  if (!id) throw new MonitoringError("This plan is not available yet.", 503);
  const price = await billingDeps.stripe().prices.retrieve(id);
  if (price.unit_amount !== plan.priceCents || price.currency !== "usd" || price.recurring?.interval !== "month" || !price.active) {
    console.error("monitoring price mismatch", plan.id, id, price.unit_amount, price.currency, price.recurring?.interval);
    throw new MonitoringError("This plan is not available right now. Please try again later.", 503);
  }
  return id;
}

/**
 * The first month discount a Deep Report gives: its buyer (whoever holds the report link) can
 * use it once, within the window stored when it was paid (MONITORING_OFFER_HOURS). Returns the coupon id, or null.
 */
export async function offerFromDeep(deepId: unknown): Promise<{ deepId: string; domain: string; couponId: string; percentOff: number } | null> {
  const percentOff = firstMonthPercentOff();
  const couponId = process.env.MONITORING_STRIPE_COUPON_FIRST_MONTH;
  if (!percentOff || !couponId || typeof deepId !== "string" || !/^[A-Za-z0-9_-]{6,40}$/.test(deepId)) return null;
  const deep = (await db().collection("deepReports").doc(deepId).get()).data();
  const until = deep ? offerUntilMs(deep) : null;
  if (!deep || !until || deep.monitoringOfferUsedAt || Date.now() > until) return null;
  return { deepId, domain: deep.domain as string, couponId, percentOff };
}

/**
 * Starts a Stripe Checkout for a Monitoring plan. The "no guarantee" box must have been ticked:
 * its acceptance travels in the subscription's metadata and is stored with it.
 */
export async function createMonitoringCheckout(input: {
  email: string;
  planId: unknown;
  acceptedNoGuarantee: unknown;
  fromDeepId?: unknown;
  /** "google-ads" when the visit started with an ad click: kept in the metadata for the Ads stats. */
  source?: unknown;
  /** The referral link this browser came through (cookie), if any. */
  referralCode?: unknown;
  /** The referral reward they activated, already checked. */
  reward?: CheckoutReward | null;
}): Promise<string> {
  if (!monitoringEnabled()) throw new MonitoringError("Not found.", 404);
  const plan = getMonitoringPlan(input.planId);
  if (!plan) throw new MonitoringError("Unknown plan.", 400);
  if (input.acceptedNoGuarantee !== true) throw new MonitoringError("Please tick the box to continue.", 400);
  const email = input.email.trim().toLowerCase();
  if ((await subscriptionsFor(email)).some((s) => isLive(s.status))) {
    throw new MonitoringError("You already have a Monitoring subscription. Change your plan from “Manage billing”.", 409);
  }
  const price = await checkedPrice(plan);
  const offer = input.fromDeepId ? await offerFromDeep(input.fromDeepId) : null;
  if (offer) {
    const coupon = await billingDeps.stripe().coupons.retrieve(offer.couponId);
    // Only the first month: "once" (shown as "One invoice only" in the dashboard), or repeating for 1 month.
    const firstMonthOnly = coupon.duration === "once" || (coupon.duration === "repeating" && coupon.duration_in_months === 1);
    if (coupon.percent_off !== offer.percentOff || !firstMonthOnly || !coupon.valid) {
      console.error("monitoring coupon mismatch", offer.couponId, coupon.percent_off, coupon.duration);
      throw new MonitoringError("This offer is not available right now. Please try again later.", 503);
    }
  }
  // The Deep Report offer is for customers, the friend's discount for newcomers: never both.
  const reward = offer ? null : (input.reward ?? null);
  const referral = offer || reward ? null : await friendDiscount(input.referralCode, { emails: [email], domain: null });
  const referralCoupon = referral
    ? await percentCoupon("friend", referral.percentOff).catch((err) => {
        console.error("referral coupon failed", err instanceof Error ? err.message : err);
        return null;
      })
    : null;
  const coupon = offer?.couponId ?? referralCoupon;
  const metadata = {
    kind: "monitoring",
    email,
    plan: plan.id,
    noGuaranteeVersion: NO_GUARANTEE_VERSION,
    noGuaranteeAcceptedAt: String(Date.now()),
    fromDeepId: offer?.deepId ?? "",
    firstMonthPercentOff: String(offer?.percentOff ?? 0),
    ...(parseAcquisition(input.source) && { acquisition: AD_SOURCE }),
    ...(referral && { referralCode: referral.code }),
  };
  const session = await billingDeps.stripe().checkout.sessions.create({
    mode: "subscription",
    customer: await customerFor(email),
    line_items: [{ price, quantity: 1 }],
    ...(reward ? { discounts: [{ promotion_code: reward.promotionCodeId }] } : coupon ? { discounts: [{ coupon }] } : { allow_promotion_codes: true }),
    metadata,
    subscription_data: { metadata },
    success_url: `${site.url}/monitoring/subscribe?session={CHECKOUT_SESSION_ID}`,
    cancel_url: `${site.url}/monitoring/subscribe?canceled=1${offer ? `&deep=${offer.deepId}` : ""}`,
  });
  if (!session.url) throw new Error("Stripe returned no checkout URL");
  return session.url;
}

/** Stripe's customer portal (card, invoices, plan change, cancellation) for the signed-in email. */
export async function createPortalSession(email: string): Promise<string> {
  if (!monitoringEnabled()) throw new MonitoringError("Not found.", 404);
  const sub = (await subscriptionsFor(email))[0];
  if (!sub) throw new MonitoringError("No subscription found for this account.", 404);
  const session = await billingDeps.stripe().billingPortal.sessions.create({
    customer: sub.stripeCustomerId,
    return_url: `${site.url}/monitoring/subscribe`,
  });
  return session.url;
}

/** Reads what we mirror from a Stripe subscription. Null when it isn't a Monitoring one. */
export function snapshotOf(sub: Stripe.Subscription): SubscriptionSnapshot | null {
  const item = sub.items.data[0];
  const plan = planOfPrice(item?.price?.id) ?? (getMonitoringPlan(sub.metadata?.plan)?.id ?? null);
  if (sub.metadata?.kind !== "monitoring" || !plan) return null;
  return {
    id: sub.id,
    customerId: typeof sub.customer === "string" ? sub.customer : sub.customer.id,
    status: sub.status,
    plan,
    currentPeriodEnd: item?.current_period_end ?? null,
    // Depending on the subscription's billing mode, the portal sets one or the other.
    cancelAtPeriodEnd: sub.cancel_at_period_end || Boolean(sub.cancel_at),
    endsAt: sub.cancel_at ?? (sub.cancel_at_period_end ? (item?.current_period_end ?? null) : null),
    metadata: sub.metadata,
  };
}

/** The amount of the subscription's first invoice, or null when Stripe can't tell. */
async function firstPaidCents(sub: Stripe.Subscription): Promise<number | null> {
  const id = typeof sub.latest_invoice === "string" ? sub.latest_invoice : sub.latest_invoice?.id;
  if (!id) return null;
  return billingDeps
    .stripe()
    .invoices.retrieve(id)
    .then((i) => i.amount_paid)
    .catch(() => null);
}

/** Mirrors a subscription, and on its first start: the Deep Report's site, the offer used, an admin email. Confirms a cancellation. */
export async function applySubscription(sub: Stripe.Subscription): Promise<boolean> {
  const snap = snapshotOf(sub);
  if (!snap) return false;
  const { firstStart, ending } = await syncSubscription(snap);
  if (ending && snap.metadata.email) await sendCancellation(snap.metadata.email, ending === "scheduled" ? snap.endsAt : null);
  if (firstStart) {
    const plan = getMonitoringPlan(snap.plan)!;
    const deepId = snap.metadata.fromDeepId;
    let domain: string | null = null;
    if (deepId) {
      const ref = db().collection("deepReports").doc(deepId);
      const deep = await ref.get();
      domain = (deep.get("domain") as string | undefined) ?? null;
      // Subscribed: the scheduled "Monitoring offer ends soon" reminder must not go out.
      const reminder = deep.get("monitoringReminderId") as string | undefined;
      if (reminder) await cancelScheduledEmail(reminder);
      await ref.update({ monitoringOfferUsedAt: FieldValue.serverTimestamp(), monitoringSubscriptionId: snap.id });
      if (domain) await addSite(snap.id, domain, deepId).catch((err) => console.error("monitoring first site failed", err));
    }
    // Subscribed without the report's link: cancel the reminders of their other reports too.
    if (snap.metadata.email) {
      const others = await db().collection("deepReports").where("email", "==", snap.metadata.email).get().catch(() => null);
      await Promise.all(
        (others?.docs ?? [])
          .filter((d) => d.id !== deepId && d.get("monitoringReminderId"))
          .map((d) => cancelScheduledEmail(d.get("monitoringReminderId") as string)),
      );
    }
    const pct = Number(snap.metadata.firstMonthPercentOff) || 0;
    // What was really paid (a friend's discount, a reward code), or the price we know of.
    const first = (await firstPaidCents(sub)) ?? (pct ? discountedCents(plan.priceCents, pct) : plan.priceCents);
    const referrer = snap.metadata.email ? await introduce(snap.metadata.email, "monitoring") : null;
    await Promise.all([
      snap.metadata.email ? sendWelcome(snap.metadata.email, plan, domain, referralBlock(referrer)) : null,
      track({
        monitoringSubscribed: 1,
        revenueCents: first,
        ...(snap.metadata.acquisition === AD_SOURCE && { adsMonitoringSubscribed: 1, adsRevenueCents: first }),
      }),
      notifyAdmin(
        "deep",
        `Monitoring subscription: ${snap.metadata.email} · ${plan.name}`,
        [
          `Customer: ${snap.metadata.email}`,
          `Plan: ${plan.name} ($${(plan.priceCents / 100).toFixed(2)}/month)`,
          pct ? `First month: -${pct}% from Deep Report ${deepId}` : `First month: $${(first / 100).toFixed(2)}`,
          domain ? `First site: ${domain}` : "No site yet",
        ],
        `${site.url}/admin`,
      ),
    ]);
  }
  return true;
}

/** Webhook events about Monitoring. Returns false for events that aren't ours. */
export async function handleMonitoringEvent(event: Stripe.Event): Promise<boolean> {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object;
      if (session.metadata?.kind !== "monitoring" || !session.subscription) return false;
      const id = typeof session.subscription === "string" ? session.subscription : session.subscription.id;
      const applied = await applySubscription(await billingDeps.stripe().subscriptions.retrieve(id));
      if (session.payment_status === "paid") await recordPurchase(session, "monitoring", id, null);
      return applied;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return applySubscription(event.data.object);
    case "invoice.payment_failed": {
      const invoice = event.data.object;
      const subId = invoice.parent?.subscription_details?.subscription;
      if (!subId) return false;
      const id = typeof subId === "string" ? subId : subId.id;
      const doc = await db().collection("monitoringSubscriptions").doc(id).get();
      if (!doc.exists) return false;
      await notifyAdmin(
        "deep",
        `Monitoring payment failed: ${doc.get("email")}`,
        [`Customer: ${doc.get("email")}`, `Amount: $${((invoice.amount_due ?? 0) / 100).toFixed(2)}`, "Stripe retries the card and emails the customer."],
        `${site.url}/admin`,
      );
      return true;
    }
    default:
      return false;
  }
}

/**
 * Backup for the webhook when the buyer lands back from Checkout: applies the session's
 * subscription if it belongs to the signed-in email.
 */
export async function fulfillFromRedirect(email: string, sessionId: unknown): Promise<boolean> {
  if (typeof sessionId !== "string" || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return false;
  try {
    const session = await billingDeps.stripe().checkout.sessions.retrieve(sessionId);
    if (session.metadata?.kind !== "monitoring" || session.metadata.email !== email.trim().toLowerCase() || !session.subscription) return false;
    const id = typeof session.subscription === "string" ? session.subscription : session.subscription.id;
    const applied = await applySubscription(await billingDeps.stripe().subscriptions.retrieve(id));
    if (session.payment_status === "paid") await recordPurchase(session, "monitoring", id, null);
    return applied;
  } catch (err) {
    console.error("monitoring redirect fulfill failed", err instanceof Error ? err.message : err);
    return false;
  }
}
