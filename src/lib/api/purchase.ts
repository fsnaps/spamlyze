import "server-only";
import { addCredits } from "./credits";
import { getPack, packCreditCents, type CreditPack } from "./packs";
import { accounts } from "./accounts";
import { stripe } from "@/lib/stripe";
import { site } from "@/lib/site";
import { track } from "@/lib/stats";
import { notifyAdmin } from "@/lib/notify";
import { inviteOnce } from "@/lib/referrals/program";

// Buying prepaid API credits. A Stripe Checkout session is created per account; the credits are
// added when payment is confirmed (by the webhook, with the success redirect as a backup).
// addCredits is idempotent on the ref, so the two paths can never double-credit.

/** Swappable in tests (fake Stripe). */
export const purchaseDeps = { stripe };

/** The account's Stripe customer, created once. */
async function stripeCustomer(accountId: string, email: string): Promise<string> {
  const ref = accounts().doc(accountId);
  const existing = (await ref.get()).get("stripeCustomerId") as string | undefined;
  if (existing) return existing;
  const c = await purchaseDeps.stripe().customers.create({ email, metadata: { accountId } }, { idempotencyKey: `customer_${accountId}` });
  await ref.update({ stripeCustomerId: c.id });
  return c.id;
}

type StripePm = { id: string; type?: string; card?: { brand: string; last4: string } | null };

/** What we keep of a saved payment method: a card (brand, last 4 digits) or a wallet such as Link. */
export function describePaymentMethod(pm: StripePm): { id: string; brand: string; last4: string } {
  if (pm.card) return { id: pm.id, brand: pm.card.brand, last4: pm.card.last4 };
  return { id: pm.id, brand: pm.type ?? "card", last4: "" };
}

/** Stores the payment method of a paid PaymentIntent on the account (card brand and last 4 digits, or "link"). */
export async function saveCard(accountId: string, paymentIntentId: string): Promise<void> {
  try {
    const pi = await purchaseDeps.stripe().paymentIntents.retrieve(paymentIntentId, { expand: ["payment_method"] });
    const pm = pi.payment_method;
    if (!pm || typeof pm === "string") return;
    await accounts()
      .doc(accountId)
      .update({
        paymentMethod: describePaymentMethod(pm),
        ...(typeof pi.customer === "string" ? { stripeCustomerId: pi.customer } : {}),
      });
  } catch (err) {
    console.error("save card failed", accountId, err instanceof Error ? err.message : err);
  }
}

/**
 * Accounts that bought credits but have no saved payment method on file (for example paid with
 * Link before we stored it): picks the one Stripe kept for the customer. Called from /account.
 */
export async function syncSavedPaymentMethod(accountId: string, customerId: string): Promise<boolean> {
  try {
    const { data } = await purchaseDeps.stripe().customers.listPaymentMethods(customerId, { limit: 1 });
    if (!data[0]) return false;
    await accounts().doc(accountId).update({ paymentMethod: describePaymentMethod(data[0]) });
    return true;
  } catch (err) {
    console.error("payment method sync failed", accountId, err instanceof Error ? err.message : err);
    return false;
  }
}

export async function createCreditCheckout(accountId: string, accountEmail: string, pack: CreditPack): Promise<string> {
  const total = packCreditCents(pack);
  const bonus = pack.bonusCents ? ` + $${(pack.bonusCents / 100).toFixed(0)} bonus` : "";
  const customer = await stripeCustomer(accountId, accountEmail);
  const session = await purchaseDeps.stripe().checkout.sessions.create({
    mode: "payment",
    customer,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: pack.priceCents,
          product_data: {
            name: `Spamlyze API credits — ${pack.label}`,
            description: `$${(total / 100).toFixed(0)} of API credits ($${(pack.priceCents / 100).toFixed(0)}${bonus}).`,
          },
        },
      },
    ],
    metadata: { kind: "api_credits", accountId, packId: pack.id, creditCents: String(total) },
    // Saves the card for automatic top-ups (the customer can turn them on afterwards).
    payment_intent_data: { setup_future_usage: "off_session", metadata: { kind: "api_credits", accountId, packId: pack.id } },
    success_url: `${site.url}/account?purchase={CHECKOUT_SESSION_ID}`,
    cancel_url: `${site.url}/account?purchase=canceled`,
  });
  if (!session.url) throw new Error("Stripe returned no checkout URL");
  return session.url;
}

/**
 * Adds the bought credits to the account. Called from the Stripe webhook (and the redirect).
 * Idempotent: the ledger ref is the Stripe session id, so replays change nothing.
 */
export async function fulfillCreditPurchase(session: {
  id: string;
  payment_status?: string | null;
  metadata?: Record<string, string> | null;
  payment_intent?: string | { id: string } | null;
}): Promise<{ handled: boolean; newlyCredited: boolean; cents: number }> {
  const none = { handled: false, newlyCredited: false, cents: 0 };
  if (session.metadata?.kind !== "api_credits" || session.payment_status !== "paid") return none;
  const accountId = session.metadata.accountId;
  const pack = getPack(session.metadata.packId);
  if (!accountId || !pack) return none;
  const cents = Number(session.metadata.creditCents) || packCreditCents(pack);
  const ref = `stripe_${session.id}`;
  const res = await addCredits(accountId, cents, "purchase", ref, `${pack.label} pack`);
  if (!res.replayed) {
    const pi = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
    if (pi) await saveCard(accountId, pi);
    await accounts().doc(accountId).update({ lowBalanceAlertedAt: null });
    const account = await accounts().doc(accountId).get();
    const name = account.get("name") ?? accountId;
    await Promise.all([
      track({ apiCreditsPurchasedCents: cents, revenueCents: pack.priceCents }),
      notifyAdmin(
        "deep",
        `API credits bought: ${name} · $${(pack.priceCents / 100).toFixed(2)}`,
        [`Account: ${name} (${accountId})`, `Pack: ${pack.label}`, `Credited: $${(cents / 100).toFixed(2)}`],
        `${site.url}/admin/api`,
      ),
      // Credits have no email of their own from us: this one presents the referral program, once.
      account.get("email") ? inviteOnce(account.get("email") as string, "api") : null,
    ]);
  }
  return { handled: true, newlyCredited: !res.replayed, cents };
}

/**
 * Backup for the webhook: when the buyer lands back on /account with a session id, we fetch the
 * session and credit the account. Idempotent with the webhook. Only credits a session that
 * belongs to this account. Returns the freshly credited amount, or null (already credited, or
 * not this account's session).
 */
export async function fulfillFromRedirect(accountId: string, sessionId: unknown): Promise<number | null> {
  if (typeof sessionId !== "string" || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return null;
  try {
    const session = await purchaseDeps.stripe().checkout.sessions.retrieve(sessionId);
    if (session.metadata?.accountId !== accountId) return null;
    const res = await fulfillCreditPurchase(session);
    return res.newlyCredited ? res.cents : null;
  } catch (err) {
    console.error("credit redirect fulfill failed", err instanceof Error ? err.message : err);
    return null;
  }
}
