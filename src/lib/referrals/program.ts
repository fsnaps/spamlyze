import "server-only";
import { createHash, randomBytes, randomInt } from "node:crypto";
import type Stripe from "stripe";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { db } from "@/lib/firebase-admin";
import { notifyAdmin } from "@/lib/notify";
import { site } from "@/lib/site";
import { monitoringEnabled } from "@/lib/monitoring/config";
import { customersCol, emailKey, subscriptionsFor } from "@/lib/monitoring/store";
import { confirmDays, friendPercentOff, parseCode, referralsEnabled, REWARD_DAYS, secondPercentOff, thirdPercentOff } from "./config";
import { sendInvite, sendReward, sendThanks } from "./emails";
import { chargesOf, codeState, createRewardCode, discountNextInvoice, freeMonthCoupon, paymentIntentOf, percentCoupon, setCodeActive } from "./stripe";

// Referral program. A customer gets a link. A friend who buys a Deep Report or Monitoring through it
// gets a discount, applied by us at checkout: there is no public promotion code to leak to coupon sites.
// Once that purchase is old enough and not refunded it counts, and the referrer unlocks a reward at
// 1, 2 and 3 friends.
//   referrers/{sha256(email)}        code, private page token, friends counted, rewards unlocked
//   referrals/{deep_id | sub_id}     one per referred purchase: pending, confirmed or rejected
// API credits make a referrer, but a friend buying credits doesn't count (a $15 pack would buy a $39 month).

export type Tier = 1 | 2 | 3;
export type Source = "deep" | "monitoring" | "api";
export type Reward = {
  kind: "month" | "percent";
  percentOff?: number;
  /** Stripe promotion code behind the reward, applied for them or typed. Absent when the month went straight to a running subscription. */
  code?: string;
  /** Taken off a Monitoring invoice instead of a checkout: when that invoice is due. */
  invoiceAt?: Timestamp;
  expiresAt?: Timestamp;
  unlockedAt: Timestamp;
  emailedAt?: Timestamp;
};
export type Referrer = {
  email: string;
  code: string;
  /** Opens the private tracking page from our emails. */
  token: string;
  source: Source;
  friendPercentOff?: number;
  confirmed: number;
  rewards?: Partial<Record<Tier, Reward>>;
  /** Friends counted when we last sent the "thank you" of the 4th friend and after. */
  thankedAt?: number;
  /** A reward or a thank you is still to be given (retried by the scheduled call). */
  due?: boolean;
  settlingUntil?: number;
  /** When the program was first presented to them, in any email. */
  introducedAt?: Timestamp;
  /** Asked not to get referral emails other than their rewards. */
  optedOut?: boolean;
  createdAt: Timestamp;
};
export type Referral = {
  referrerKey: string;
  code: string;
  kind: "deep" | "monitoring";
  buyerEmail: string;
  domain: string | null;
  amountCents: number;
  paymentIntentId: string | null;
  customerId: string | null;
  status: "pending" | "confirmed" | "rejected";
  reason?: string;
  /** Only while pending: when to look at it. */
  confirmAt?: Timestamp;
  /** Cards it was paid with, kept once counted: one person can only be one friend. */
  cards?: string[];
  createdAt: Timestamp;
};

export const referrersCol = () => db().collection("referrers");
export const referralsCol = () => db().collection("referrals");
const normal = (email: string) => email.trim().toLowerCase();
/** The mailbox behind an address: "+tags", and dots at Gmail, make as many addresses as one likes. */
export function mailbox(email: string): string {
  const [user = "", domain = ""] = normal(email).split("@");
  const base = user.split("+")[0];
  return /^(gmail|googlemail)\.com$/.test(domain) ? `${base.replaceAll(".", "")}@gmail.com` : `${base}@${domain}`;
}

// No 0/O, 1/I/L: they are easily mistaken.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from({ length: 7 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

export const referralLink = (code: string) => `${site.url}/r/${code}`;

/** The customer's referral code, created the first time. Null when the program is off. */
export async function ensureReferrer(email: string, source: Source): Promise<Referrer | null> {
  if (!referralsEnabled()) return null;
  try {
    const ref = referrersCol().doc(emailKey(email));
    if (!(await ref.get()).exists) {
      let code = newCode();
      while (await referrerByCode(code)) code = newCode();
      await ref
        .create({
          email: normal(email),
          code,
          token: randomBytes(24).toString("base64url"),
          source,
          friendPercentOff: friendPercentOff(),
          confirmed: 0,
          createdAt: FieldValue.serverTimestamp(),
        })
        // Another request created it meanwhile (ALREADY_EXISTS): use that one.
        .catch((err) => {
          if ((err as { code?: number }).code !== 6) throw err;
        });
    }
    return (await ref.get()).data() as Referrer;
  } catch (err) {
    console.error("referral code failed", err instanceof Error ? err.message : err);
    return null;
  }
}

/** Same, for an email about to present the program: remembers they have seen it. */
export async function introduce(email: string, source: Source): Promise<Referrer | null> {
  const r = await ensureReferrer(email, source);
  if (r && !r.introducedAt) await referrersCol().doc(emailKey(email)).update({ introducedAt: FieldValue.serverTimestamp() });
  return r;
}

async function firstWhere(field: "code" | "token", value: string) {
  const snap = await referrersCol().where(field, "==", value).limit(1).get();
  return snap.empty ? null : { key: snap.docs[0].id, ...(snap.docs[0].data() as Referrer) };
}
export const referrerByCode = (code: string) => firstWhere("code", code);
export const referrerByToken = async (token: string) => (/^[A-Za-z0-9_-]{32}$/.test(token) ? firstWhere("token", token) : null);
export async function referrerByEmail(email: string): Promise<Referrer | null> {
  return ((await referrersCol().doc(emailKey(email)).get()).data() as Referrer | undefined) ?? null;
}

/** A Deep Report this email paid for on the site (not API credits, a test or a Monitoring analysis). */
const boughtOnSite = (d: FirebaseFirestore.DocumentSnapshot) =>
  Boolean(d.get("paidAt") && d.get("stripeSessionId") && !d.get("accountId") && !d.get("test"));

async function deepReportsOf(email: string) {
  // Stripe keeps the address as typed: look for both spellings.
  const spellings = [...new Set([email.trim(), normal(email)])];
  return (await db().collection("deepReports").where("email", "in", spellings).select("domain", "paidAt", "stripeSessionId", "accountId", "test", "refunded").get()).docs.filter(boughtOnSite);
}

/** Someone already paid for a Deep Report of this site: whoever asks now isn't discovering Spamlyze. */
async function siteIsCustomer(domain: string): Promise<boolean> {
  const snap = await db().collection("deepReports").where("domain", "==", domain).select("paidAt", "stripeSessionId", "accountId", "test", "refunded").get();
  return snap.docs.some((d) => boughtOnSite(d) && !d.get("refunded"));
}

/** Never bought anything before this purchase. */
async function isFirstPurchase(email: string, purchaseId: string): Promise<boolean> {
  const [deeps, subs, accounts] = await Promise.all([
    deepReportsOf(email),
    db().collection("monitoringSubscriptions").where("email", "==", normal(email)).get(),
    db().collection("apiAccounts").where("email", "==", normal(email)).get(),
  ]);
  return (
    !deeps.some((d) => d.id !== purchaseId && !d.get("refunded")) &&
    !subs.docs.some((d) => d.id !== purchaseId && d.get("startedAt")) &&
    // A payment method is saved at the first purchase of credits.
    !accounts.docs.some((d) => d.get("paymentMethod"))
  );
}

export type FriendDiscount = { code: string; percentOff: number };

/**
 * The discount of a referral link for this checkout, or null. Only for new customers: `emails` are the
 * addresses we know this browser by (signed in, or none), `domain` the site to analyze. The buyer's
 * email is only known once they paid a Deep Report: recordPurchase checks it again before it counts.
 */
export async function friendDiscount(cookie: unknown, { emails, domain }: { emails: string[]; domain: string | null }): Promise<FriendDiscount | null> {
  const code = parseCode(cookie);
  if (!code || !referralsEnabled()) return null;
  try {
    const r = await referrerByCode(code);
    if (!r || emails.some((e) => mailbox(e) === mailbox(r.email))) return null;
    if (domain && (await siteIsCustomer(domain))) return null;
    for (const e of emails) if (!(await isFirstPurchase(e, ""))) return null;
    return { code, percentOff: r.friendPercentOff ?? friendPercentOff() };
  } catch (err) {
    // Full price rather than no sale.
    console.error("referral discount failed", err instanceof Error ? err.message : err);
    return null;
  }
}

/** May have a referral link: bought a Deep Report, subscribes to Monitoring, or bought API credits. Returns how. */
export async function eligibleSource(email: string): Promise<Source | null> {
  const [deeps, subs, accounts] = await Promise.all([
    deepReportsOf(email),
    monitoringEnabled() ? subscriptionsFor(normal(email)) : [],
    db().collection("apiAccounts").where("email", "==", normal(email)).get(),
  ]);
  if (deeps.some((d) => !d.get("refunded"))) return "deep";
  if (subs.some((s) => s.startedAt)) return "monitoring";
  return accounts.docs.some((d) => d.get("paymentMethod")) ? "api" : null;
}

/**
 * A paid Stripe Checkout: if a referral code was used, records it as pending. Safe to call many
 * times for the same purchase, and never throws: a referral must not get in the way of a sale.
 */
export async function recordPurchase(session: Stripe.Checkout.Session, kind: Referral["kind"], purchaseId: string, domain: string | null): Promise<void> {
  if (!referralsEnabled()) return;
  try {
    const code = parseCode(session.metadata?.referralCode);
    const referrer = code ? await referrerByCode(code) : null;
    if (!referrer) return;
    const buyerEmail = normal(session.customer_details?.email ?? session.metadata?.email ?? "");
    if (!buyerEmail) return;

    let reason: string | null = null;
    if (mailbox(buyerEmail) === mailbox(referrer.email)) reason = "own purchase";
    else if (!(await isFirstPurchase(buyerEmail, purchaseId))) reason = "not a new customer";
    else if (domain && (await deepReportsOf(referrer.email)).some((d) => d.get("domain") === domain)) reason = "same site as the referrer";
    const id = (v: string | { id: string } | null | undefined) => (typeof v === "string" ? v : (v?.id ?? null));
    await referralsCol()
      .doc(`${kind}_${purchaseId}`)
      .create({
        referrerKey: referrer.key,
        code: referrer.code,
        kind,
        buyerEmail,
        domain,
        amountCents: session.amount_total ?? 0,
        paymentIntentId: id(session.payment_intent),
        customerId: id(session.customer),
        createdAt: FieldValue.serverTimestamp(),
        ...(reason
          ? { status: "rejected", reason }
          : { status: "pending", confirmAt: Timestamp.fromMillis(Date.now() + confirmDays(kind) * 86_400_000) }),
      })
      .catch((err) => {
        if ((err as { code?: number }).code !== 6) throw err;
      });
  } catch (err) {
    console.error("referral record failed", purchaseId, err instanceof Error ? err.message : err);
  }
}

const fingerprint = (c: Stripe.Charge) => c.payment_method_details?.card?.fingerprint ?? null;

/** What the referrer paid us themselves. */
async function paymentsOf(email: string): Promise<Stripe.Charge[]> {
  const [deeps, customer, accounts] = await Promise.all([
    deepReportsOf(email),
    customersCol().doc(emailKey(email)).get(),
    db().collection("apiAccounts").where("email", "==", normal(email)).get(),
  ]);
  const customers = [customer.get("stripeCustomerId"), ...accounts.docs.map((d) => d.get("stripeCustomerId"))].filter((c): c is string => Boolean(c));
  const lists = await Promise.all([
    ...deeps.slice(0, 10).map(async (d) => {
      const pi = await paymentIntentOf(d.get("stripeSessionId") as string);
      return pi ? chargesOf({ payment_intent: pi }) : [];
    }),
    ...customers.map((customer) => chargesOf({ customer })),
  ]);
  return lists.flat();
}

/** Mostly or fully given back (a withdrawal keeps the share of the days used). */
const refunded = (c: Stripe.Charge) => c.refunded || c.amount_refunded * 2 >= c.amount;

/** Whether the purchase counts, and the cards it was paid with. Throws when Stripe can't answer (tried again later). */
async function verify(r: Referral, referrer: Referrer): Promise<{ reason: string | null; cards: string[] }> {
  const no = (reason: string) => ({ reason, cards: [] });
  const by = r.paymentIntentId ? { payment_intent: r.paymentIntentId } : r.customerId ? { customer: r.customerId } : null;
  const paid = by ? await chargesOf(by) : [];
  if (!paid.length) return no("no payment found");
  if (paid.some((c) => c.disputed)) return no("disputed");
  if (paid.every(refunded)) return no("refunded");
  const own = await paymentsOf(referrer.email);
  if (own.every(refunded)) return no("the referrer has no purchase of their own left");
  const cards = [...new Set(paid.map(fingerprint).filter((f): f is string => Boolean(f)))];
  if (own.some((c) => cards.includes(fingerprint(c) ?? ""))) return no("same card as the referrer");
  const others = await referralsCol().where("referrerKey", "==", r.referrerKey).get();
  const counted = others.docs.filter((d) => d.get("status") === "confirmed");
  if (counted.some((d) => mailbox(d.get("buyerEmail")) === mailbox(r.buyerEmail))) return no("same person as another friend");
  if (counted.some((d) => ((d.get("cards") as string[] | undefined) ?? []).some((c) => cards.includes(c)))) return no("same card as another friend");
  return { reason: null, cards };
}

/**
 * Called on a schedule: counts the purchases that are old enough, then gives the rewards they unlock.
 * Anything that fails stays due and is tried again at the next call.
 */
export async function settleReferrals(now = Date.now()): Promise<{ confirmed: number; rejected: number; failed: number }> {
  const out = { confirmed: 0, rejected: 0, failed: 0 };
  if (!referralsEnabled()) return out;
  const ripe = await referralsCol().where("confirmAt", "<=", Timestamp.fromMillis(now)).orderBy("confirmAt").limit(20).get();
  for (const doc of ripe.docs) {
    try {
      const r = doc.data() as Referral;
      const ref = referrersCol().doc(r.referrerKey);
      const referrer = (await ref.get()).data() as Referrer | undefined;
      const { reason, cards } = referrer ? await verify(r, referrer) : { reason: "referrer not found", cards: [] };
      const settled = await db().runTransaction(async (tx) => {
        if ((await tx.get(doc.ref)).get("status") !== "pending") return false;
        tx.update(doc.ref, { status: reason ? "rejected" : "confirmed", ...(reason ? { reason } : { cards }), confirmAt: FieldValue.delete(), settledAt: FieldValue.serverTimestamp() });
        if (!reason) tx.update(ref, { confirmed: FieldValue.increment(1), due: true });
        return true;
      });
      if (settled) out[reason ? "rejected" : "confirmed"]++;
    } catch (err) {
      out.failed++;
      console.error("referral check failed", doc.id, err instanceof Error ? err.message : err);
      // Out of the way of the others, for an hour.
      await doc.ref.update({ confirmAt: Timestamp.fromMillis(now + 3_600_000) }).catch(() => null);
    }
  }
  const due = await referrersCol().where("due", "==", true).limit(20).get();
  for (const doc of due.docs) {
    try {
      await giveRewards(doc.id);
    } catch (err) {
      out.failed++;
      console.error("referral reward failed", doc.id, err instanceof Error ? err.message : err);
    }
  }
  return out;
}

/** Hard to guess, and the same at every attempt: an interrupted one never leaves two codes. */
const rewardCode = (r: Referrer, tier: Tier) => {
  const h = createHash("sha256").update(`${r.token}:${tier}`).digest();
  return `THANKS${tier}-${Array.from(h.subarray(0, 8), (b) => ALPHABET[b % ALPHABET.length]).join("")}`;
};

/** Their running subscription that will be invoiced again, under any of these addresses. */
export async function renewingSubscription(emails: string[]) {
  if (!monitoringEnabled()) return null;
  for (const e of new Set(emails.map(normal))) {
    const sub = (await subscriptionsFor(e)).find((s) => ["active", "trialing"].includes(s.status) && !s.cancelAtPeriodEnd && s.currentPeriodEnd);
    if (sub) return sub;
  }
  return null;
}

async function unlock(r: Referrer, tier: Tier): Promise<Reward> {
  const unlockedAt = Timestamp.now();
  const expires = unlockedAt.toMillis() + REWARD_DAYS * 86_400_000;
  const code = rewardCode(r, tier);
  if (tier === 1) {
    const sub = await renewingSubscription([r.email]);
    if (sub) {
      await discountNextInvoice(sub.id, await freeMonthCoupon());
      return { kind: "month", invoiceAt: sub.currentPeriodEnd!, unlockedAt };
    }
    await createRewardCode(code, await freeMonthCoupon(), expires);
    return { kind: "month", code, expiresAt: Timestamp.fromMillis(expires), unlockedAt };
  }
  const percentOff = tier === 2 ? secondPercentOff() : thirdPercentOff();
  await createRewardCode(code, await percentCoupon("reward", percentOff), expires);
  return { kind: "percent", percentOff, code, expiresAt: Timestamp.fromMillis(expires), unlockedAt };
}

/** The invoice a reward already comes off, if it isn't paid yet: Stripe would spend two on the same one. */
export const pendingInvoice = (r: Referrer, now = Date.now()): Timestamp | null =>
  Object.values(r.rewards ?? {}).find((x) => x.invoiceAt && x.invoiceAt.toMillis() > now)?.invoiceAt ?? null;

const isLiveReward = (x: Reward | undefined, now = Date.now()): x is Reward & { code: string } =>
  Boolean(x?.code && !x.invoiceAt && x.expiresAt!.toMillis() > now);

export type InvoiceResult = "applied" | "used" | "wait" | "no_subscription" | "failed";
/** Takes a reward off the next Monitoring invoice of a subscriber. Its code stops working, so it can't be used twice. */
export async function applyToInvoice(email: string, tier: Tier, emails: string[]): Promise<InvoiceResult> {
  const ref = referrersCol().doc(emailKey(email));
  const sub = await renewingSubscription([email, ...emails]);
  if (!sub) return "no_subscription";
  // Claimed first: a double click, or two rewards at once, can't both go through.
  const claim = await db().runTransaction(async (tx) => {
    const r = (await tx.get(ref)).data() as Referrer | undefined;
    const reward = r?.rewards?.[tier];
    if (!r || !isLiveReward(reward)) return "used" as const;
    if (pendingInvoice(r)) return "wait" as const;
    tx.update(ref, { [`rewards.${tier}.invoiceAt`]: sub.currentPeriodEnd });
    return reward;
  });
  if (typeof claim === "string") return claim;
  const release = () => ref.update({ [`rewards.${tier}.invoiceAt`]: FieldValue.delete() });
  let code: Awaited<ReturnType<typeof codeState>> = null;
  try {
    code = await codeState(claim.code);
    if (code?.used) {
      await release();
      return "used";
    }
    if (code?.active) await setCodeActive(code.id, false);
    await discountNextInvoice(sub.id, claim.kind === "month" ? await freeMonthCoupon() : await percentCoupon("reward", claim.percentOff!));
    return "applied";
  } catch (err) {
    console.error("reward on invoice failed", tier, err instanceof Error ? err.message : err);
    if (code?.active) await setCodeActive(code.id, true).catch(() => null);
    await release();
    return "failed";
  }
}

export type CheckoutReward = { tier: Tier; promotionCodeId: string; percentOff: number | null };
/** The reward to apply for them at a checkout, checked with Stripe. Null when it can't be used there. */
export async function rewardForCheckout(emails: string[], tier: Tier, product: "deep" | "monitoring"): Promise<CheckoutReward | null> {
  if (!referralsEnabled()) return null;
  try {
    for (const e of emails) {
      const reward = (await referrerByEmail(e))?.rewards?.[tier];
      if (!isLiveReward(reward) || (reward.kind === "month" && product !== "monitoring")) continue;
      const code = await codeState(reward.code);
      if (code?.active && !code.used) return { tier, promotionCodeId: code.id, percentOff: reward.percentOff ?? null };
    }
  } catch (err) {
    console.error("reward at checkout failed", err instanceof Error ? err.message : err);
  }
  return null;
}

async function giveRewards(key: string): Promise<void> {
  const ref = referrersCol().doc(key);
  // One run at a time per referrer: two overlapping calls would send the email twice.
  const r = await db().runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() as Referrer;
    if (!cur.due || (cur.settlingUntil ?? 0) > Date.now()) return null;
    tx.update(ref, { settlingUntil: Date.now() + 120_000 });
    return cur;
  });
  if (!r) return;
  try {
    let allSent = true;
    for (const tier of [1, 2, 3] as const) {
      if (r.confirmed < tier) break;
      let reward = r.rewards?.[tier];
      if (!reward) {
        reward = await unlock(r, tier);
        await ref.update({ [`rewards.${tier}`]: reward });
        await notifyAdmin("deep", `Referral reward ${tier} unlocked: ${r.email}`, [`Friends counted: ${r.confirmed}`], `${site.url}/admin/referrals`);
      }
      if (reward.emailedAt) continue;
      if (await sendReward(r, tier, reward)) await ref.update({ [`rewards.${tier}.emailedAt`]: FieldValue.serverTimestamp() });
      else allSent = false;
    }
    if (r.confirmed > Math.max(3, r.thankedAt ?? 0) && !r.optedOut) {
      if (await sendThanks(r)) await ref.update({ thankedAt: r.confirmed });
      else allSent = false;
    }
    // Still due if a friend was counted meanwhile, or an email didn't go out.
    await db().runTransaction(async (tx) => {
      const count = (await tx.get(ref)).get("confirmed") as number;
      tx.update(ref, { due: !allSent || count !== r.confirmed });
    });
  } finally {
    await ref.update({ settlingUntil: 0 });
  }
}

/** Presents the program by email, once per customer (after a purchase of API credits). */
export async function inviteOnce(email: string, source: Source, send: (r: Referrer) => Promise<boolean> = sendInvite): Promise<boolean> {
  const r = await ensureReferrer(email, source);
  if (!r || r.introducedAt || r.optedOut) return false;
  if (!(await send(r))) return false;
  await referrersCol().doc(emailKey(email)).update({ introducedAt: FieldValue.serverTimestamp() });
  return true;
}

/** Sends a buyer their private tracking link again (button on the report), at most once an hour. */
export async function sendMyLink(email: string): Promise<boolean> {
  const r = await ensureReferrer(email, "deep");
  if (!r) return false;
  const ref = referrersCol().doc(emailKey(email));
  const free = await db().runTransaction(async (tx) => {
    if (((await tx.get(ref)).get("linkSentAt") ?? 0) > Date.now() - 3_600_000) return false;
    tx.update(ref, { linkSentAt: Date.now(), introducedAt: r.introducedAt ?? FieldValue.serverTimestamp() });
    return true;
  });
  return free ? sendInvite(r) : true;
}

/** Deep Report buyers who were never told about the program: delivered, not refunded. */
export async function pastBuyers(): Promise<string[]> {
  const [reports, known] = await Promise.all([
    db().collection("deepReports").where("status", "==", "done").select("email", "paidAt", "stripeSessionId", "accountId", "test", "refunded").get(),
    referrersCol().get(),
  ]);
  const told = new Set(known.docs.filter((d) => d.get("introducedAt") || d.get("optedOut")).map((d) => d.get("email")));
  const emails = reports.docs.filter((d) => boughtOnSite(d) && d.get("email") && !d.get("refunded")).map((d) => normal(d.get("email")));
  return [...new Set(emails)].filter((e) => !told.has(e)).sort();
}

export type ReferralStatus = Pick<Referral, "kind" | "status"> & { createdAt: Timestamp };
/** The friends of a referrer, without who they are: the referrer never sees that. */
export async function friendsOf(email: string): Promise<ReferralStatus[]> {
  const snap = await referralsCol().where("referrerKey", "==", emailKey(email)).get();
  return snap.docs
    .map((d) => ({ kind: d.get("kind"), status: d.get("status"), createdAt: d.get("createdAt") }) as ReferralStatus)
    .sort((a, b) => b.createdAt.toMillis() - a.createdAt.toMillis());
}

export const optOut = (email: string) => referrersCol().doc(emailKey(email)).update({ optedOut: true });

/** Made-up referrer for the admin preview and test email: its links lead nowhere. */
export const sampleReferrer = (): Referrer => ({
  email: "you@example.com",
  code: "EXAMPLE",
  token: "example",
  source: "deep",
  friendPercentOff: friendPercentOff(),
  confirmed: 0,
  createdAt: Timestamp.fromMillis(0),
});
