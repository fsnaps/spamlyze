import "server-only";
import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import { getMonitoringPlan } from "@/lib/monitoring/plans";

// Coupons and promotion codes of the referral program. The app creates them, nothing to set up in Stripe.

/** Swappable in tests (fake Stripe). */
export const referralDeps = { stripe };

const isMissing = (err: unknown) => (err as { code?: string } | null)?.code === "resource_missing";

async function ensureCoupon(id: string, params: () => Promise<Stripe.CouponCreateParams>): Promise<string> {
  try {
    await referralDeps.stripe().coupons.retrieve(id);
    return id;
  } catch (err) {
    if (!isMissing(err)) throw err;
  }
  try {
    await referralDeps.stripe().coupons.create({ id, duration: "once", ...(await params()) });
  } catch (err) {
    // Created meanwhile by another request.
    if ((err as { code?: string }).code !== "resource_already_exists") throw err;
  }
  return id;
}

/** X% off one payment (for a subscription: its first month). */
export const percentCoupon = (kind: "friend" | "reward", percentOff: number) =>
  ensureCoupon(`referral-${kind}-${percentOff}`, async () => ({
    percent_off: percentOff,
    name: kind === "friend" ? `Referral -${percentOff}%` : `Referral reward -${percentOff}%`,
  }));

/** One month of the one-site plan, as an amount: free on that plan, the same value off the bigger ones. Monitoring only. */
export async function freeMonthCoupon(): Promise<string> {
  const cents = getMonitoringPlan("solo")!.priceCents;
  return ensureCoupon(`referral-month-${cents}`, async () => {
    const prices = ["SOLO", "TRIO", "XL"].map((p) => process.env[`MONITORING_STRIPE_PRICE_${p}`]).filter((p): p is string => Boolean(p));
    const products = await Promise.all(
      prices.map(async (id) => {
        const { product } = await referralDeps.stripe().prices.retrieve(id);
        return typeof product === "string" ? product : product.id;
      }),
    );
    if (!products.length) throw new Error("no Monitoring price configured");
    return { amount_off: cents, currency: "usd", name: "Referral: 1 month of Monitoring", applies_to: { products: [...new Set(products)] } };
  });
}

/** Creates a promotion code, or finds the one an interrupted attempt already made. Returns its id. */
async function promotionCode(code: string, coupon: string, params: { max_redemptions: number; expires_at?: number }): Promise<string> {
  try {
    const p = await referralDeps.stripe().promotionCodes.create({
      promotion: { type: "coupon", coupon },
      code,
      metadata: { kind: "referral" },
      ...params,
    });
    return p.id;
  } catch (err) {
    const found = (await referralDeps.stripe().promotionCodes.list({ code, limit: 1 })).data[0];
    if (found?.metadata?.kind === "referral") return found.id;
    throw err;
  }
}

export const createRewardCode = (code: string, coupon: string, expiresAt: number) =>
  promotionCode(code, coupon, { max_redemptions: 1, expires_at: Math.floor(expiresAt / 1000) });

/** Which of these reward codes were used. Empty when Stripe can't tell: the page then shows them as they are. */
export async function usedCodes(codes: string[]): Promise<Set<string>> {
  const used = await Promise.all(
    codes.map((code) =>
      referralDeps
        .stripe()
        .promotionCodes.list({ code, limit: 1 })
        .then((l) => (l.data[0]?.times_redeemed ?? 0) > 0)
        .catch(() => false),
    ),
  );
  return new Set(codes.filter((_, i) => used[i]));
}

/** Takes the free month off the next invoice of a running subscription, keeping any discount already on it. Safe to repeat. */
export async function applyFreeMonth(subscriptionId: string, idempotencyKey: string): Promise<void> {
  const [sub, coupon] = await Promise.all([
    referralDeps.stripe().subscriptions.retrieve(subscriptionId, { expand: ["discounts"] }),
    freeMonthCoupon(),
  ]);
  const existing = (sub.discounts ?? []).filter((d): d is Stripe.Discount => typeof d !== "string");
  const couponOf = (d: Stripe.Discount) => (typeof d.source.coupon === "string" ? d.source.coupon : d.source.coupon?.id);
  if (existing.some((d) => couponOf(d) === coupon)) return;
  await referralDeps
    .stripe()
    .subscriptions.update(subscriptionId, { discounts: [...existing.map((d) => ({ discount: d.id })), { coupon }] }, { idempotencyKey });
}

/** Payments that went through for a payment intent or a customer, newest first. */
export async function chargesOf(by: { payment_intent: string } | { customer: string }): Promise<Stripe.Charge[]> {
  return (await referralDeps.stripe().charges.list({ ...by, limit: 20 })).data.filter((c) => c.paid && c.amount > 0);
}

export async function paymentIntentOf(sessionId: string): Promise<string | null> {
  const { payment_intent: pi } = await referralDeps.stripe().checkout.sessions.retrieve(sessionId);
  return typeof pi === "string" ? pi : (pi?.id ?? null);
}
