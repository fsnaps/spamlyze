// Tests the referral program (link, discount, counting, abuse, rewards, emails) against the Firestore
// emulator, with a fake Stripe. Run with the emulator up:
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npm run test:referrals
import assert from "node:assert/strict";
import { createRequire } from "node:module";

// The visitor's cookies, outside of a Next.js request.
const jar = new Map<string, string>();
createRequire(import.meta.url)("next/headers").cookies = async () => ({
  get: (k: string) => (jar.has(k) ? { value: jar.get(k) } : undefined),
  has: (k: string) => jar.has(k),
});

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.log("skipped: set FIRESTORE_EMULATOR_HOST to run the referral test");
  process.exit(0);
}
process.env.GOOGLE_CLOUD_PROJECT = "demo-referrals";
await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-referrals/databases/(default)/documents`, { method: "DELETE" });
Object.assign(process.env, {
  REFERRALS_ENABLED: "true",
  MONITORING_ENABLED: "true",
  STRIPE_SECRET_KEY: "sk_test_fake",
  BREVO_API_KEY: "test",
  MONITORING_STRIPE_PRICE_SOLO: "price_solo",
  MONITORING_STRIPE_PRICE_TRIO: "price_trio",
  MONITORING_STRIPE_PRICE_XL: "price_xl",
});

type Charge = { payment_intent?: string; customer?: string; paid: boolean; amount: number; amount_refunded: number; refunded: boolean; disputed: boolean; payment_method_details: { card: { fingerprint: string } } };
const charges: Charge[] = [];
const coupons = new Map<string, Record<string, unknown>>();
const promos = new Map<string, { id: string; code: string; metadata: Record<string, string>; [k: string]: unknown }>();
const subDiscounts = new Map<string, { id: string; source: { coupon: string } }[]>();
const sessions = new Map<string, Record<string, unknown>>();
let stripeDown = false;
let n = 0;
const err = (code: string) => Object.assign(new Error(code), { code });
const up = <A extends unknown[], R>(f: (...a: A) => R) => async (...a: A) => {
  if (stripeDown) throw err("api_error");
  return f(...a);
};
const fake = {
  coupons: {
    retrieve: up((id: string) => {
      if (!coupons.has(id)) throw err("resource_missing");
      return coupons.get(id);
    }),
    create: up((p: { id: string }) => coupons.set(p.id, p)),
  },
  prices: { retrieve: up((id: string) => ({ id, product: `prod_${id}`, unit_amount: 3900, currency: "usd", recurring: { interval: "month" }, active: true })) },
  promotionCodes: {
    create: up((p: { code: string; metadata: Record<string, string> }) => {
      if ([...promos.values()].some((x) => x.code === p.code)) throw err("resource_already_exists");
      const x = { active: true, times_redeemed: 0, ...p, id: `promo_${++n}` };
      promos.set(x.id, x);
      return x;
    }),
    list: up(({ code }: { code: string }) => ({ data: [...promos.values()].filter((x) => x.code === code) })),
    update: up((id: string, a: { active: boolean }) => Object.assign(promos.get(id)!, a)),
  },
  subscriptions: {
    retrieve: up((id: string) => ({ id, discounts: subDiscounts.get(id) ?? [] })),
    update: up((id: string, p: { discounts: { discount?: string; coupon?: string }[] }) => {
      const old = subDiscounts.get(id) ?? [];
      subDiscounts.set(id, p.discounts.map((d) => old.find((o) => o.id === d.discount) ?? { id: `di_${++n}`, source: { coupon: d.coupon! } }));
    }),
  },
  charges: { list: up((by: { payment_intent?: string; customer?: string }) => ({ data: charges.filter((c) => (by.payment_intent ? c.payment_intent === by.payment_intent : c.customer === by.customer)) })) },
  checkout: { sessions: { retrieve: up((id: string) => sessions.get(id)), create: up((a: Record<string, unknown>) => ({ url: "https://stripe.test/x", ...a, made: (lastCheckout = a) })) } },
  customers: { create: up(() => ({ id: `cus_${++n}` })) },
};
let lastCheckout: Record<string, unknown> = {};

const mails: { to: string; subject: string; html: string }[] = [];
let brevoDown = false;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (String(input) !== "https://api.brevo.com/v3/smtp/email") return realFetch(input, init);
  if (brevoDown) return new Response("down", { status: 500 });
  const m = JSON.parse(String(init?.body));
  mails.push({ to: m.to[0].email, subject: m.subject, html: m.htmlContent });
  return Response.json({ messageId: "x" });
}) as typeof fetch;

const { db } = await import("../src/lib/firebase-admin");
const { Timestamp } = await import("firebase-admin/firestore");
const st = await import("../src/lib/referrals/stripe");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
st.referralDeps.stripe = () => fake as any;
const em = await import("../src/lib/referrals/emails");
const p = await import("../src/lib/referrals/program");
const billing = await import("../src/lib/monitoring/billing");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
billing.billingDeps.stripe = () => fake as any;
const { emailKey } = await import("../src/lib/monitoring/store");

const DAY = 86_400_000;
const mailsTo = (to: string) => mails.filter((m) => m.to === to).map((m) => m.subject);
const card = (fingerprint: string) => ({ card: { fingerprint } });

/** A paid Deep Report in Firestore and Stripe. */
async function buyDeep(email: string, domain: string, fp: string, code?: string, cents = 1520) {
  const id = `deep${++n}`;
  const pi = `pi_${id}`;
  const session = { id: `cs_${id}`, payment_intent: pi, customer: null, amount_total: cents, customer_details: { email }, metadata: { deepId: id, ...(code && { referralCode: code }) } };
  sessions.set(session.id, session);
  charges.push({ payment_intent: pi, paid: true, amount: cents, amount_refunded: 0, refunded: false, disputed: false, payment_method_details: card(fp) });
  await db().collection("deepReports").doc(id).set({ email, domain, paidAt: Timestamp.now(), stripeSessionId: session.id, status: "done" });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await p.recordPurchase(session as any, "deep", id, domain);
  return { id, session, charge: charges.at(-1)!, ref: async () => (await p.referralsCol().doc(`deep_${id}`).get()).data() };
}
const later = (days: number) => p.settleReferrals(Date.now() + days * DAY + 1000);
const referrer = async (email: string) => (await p.referrerByEmail(email))!;

// Off: nothing happens at all.
process.env.REFERRALS_ENABLED = "false";
assert.equal(await p.ensureReferrer("a@x.com", "deep"), null);
assert.deepEqual(await later(30), { confirmed: 0, rejected: 0, failed: 0 });
process.env.REFERRALS_ENABLED = "true";

// One code per customer, even with simultaneous calls and another spelling.
await buyDeep("ann@x.com", "ann.com", "card_ann");
const made = await Promise.all([p.ensureReferrer("ann@x.com", "deep"), p.ensureReferrer("Ann@X.com ", "deep"), p.ensureReferrer("ann@x.com", "deep")]);
assert.equal(new Set(made.map((r) => r!.code)).size, 1);
const ann = made[0]!;
assert.match(ann.code, /^[A-HJKMNP-Z2-9]{7}$/);

// Who gets the discount.
const gets = (emails: string[], domain: string | null, code: unknown = ann.code) => p.friendDiscount(code, { emails, domain });
assert.deepEqual(await gets([], "new.com"), { code: ann.code, percentOff: 20 });
assert.deepEqual(await gets([], "new.com", ann.code.toLowerCase()), { code: ann.code, percentOff: 20 });
assert.equal(await gets([], "ann.com"), null, "a site that already has a paid report");
assert.equal(await gets(["ann@x.com"], "new.com"), null, "own link");
assert.equal(await gets([], "new.com", "ZZZZZZZ"), null);
assert.equal(await gets([], "new.com", "../../x"), null);
assert.equal(await gets([], "new.com", null), null);
await buyDeep("old@x.com", "old.com", "card_old");
assert.equal(await gets(["old@x.com"], "new.com"), null, "already a customer");

// Monitoring checkout: the coupon for a newcomer, the promo code field for a customer.
await billing.createMonitoringCheckout({ email: "fresh@x.com", planId: "solo", acceptedNoGuarantee: true, referralCode: ann.code });
assert.deepEqual(lastCheckout.discounts, [{ coupon: "referral-friend-20" }]);
assert.equal(lastCheckout.allow_promotion_codes, undefined);
assert.equal((lastCheckout.metadata as Record<string, string>).referralCode, ann.code);
await billing.createMonitoringCheckout({ email: "old@x.com", planId: "solo", acceptedNoGuarantee: true, referralCode: ann.code });
assert.equal(lastCheckout.discounts, undefined);
assert.equal(lastCheckout.allow_promotion_codes, true);
assert.equal((lastCheckout.metadata as Record<string, string>).referralCode, undefined);

// Purchases that never count, seen at once.
const reasonOf = async (b: Awaited<ReturnType<typeof buyDeep>>) => (await b.ref())?.reason;
assert.equal(await reasonOf(await buyDeep("ann@x.com", "ann2.com", "card_ann", ann.code)), "own purchase");
assert.equal(await reasonOf(await buyDeep("ann+2@x.com", "ann3.com", "card_z", ann.code)), "own purchase");
assert.equal(await reasonOf(await buyDeep("old@x.com", "old2.com", "card_old", ann.code)), "not a new customer");
assert.equal(await reasonOf(await buyDeep("ann-boss@y.com", "ann.com", "card_y", ann.code)), "same site as the referrer");
assert.equal(await (await buyDeep("nolink@x.com", "nolink.com", "card_n")).ref(), undefined);
assert.equal(p.mailbox("A.n.n+x@googlemail.com"), "ann@gmail.com");

// Refused when checked: same card, refund (full or most of it), dispute, nothing paid.
const sameCard = await buyDeep("other@x.com", "o1.com", "card_ann", ann.code);
const refund = await buyDeep("refund@x.com", "o2.com", "card_r", ann.code);
Object.assign(refund.charge, { refunded: true, amount_refunded: 1520 });
const partly = await buyDeep("partly@x.com", "o3.com", "card_p", ann.code);
partly.charge.amount_refunded = 1000;
const dispute = await buyDeep("dispute@x.com", "o4.com", "card_d", ann.code);
dispute.charge.disputed = true;
const free = await buyDeep("free@x.com", "o5.com", "card_f", ann.code, 0);
assert.deepEqual(await later(6), { confirmed: 0, rejected: 0, failed: 0 }, "too early");
assert.deepEqual(await later(7), { confirmed: 0, rejected: 5, failed: 0 });
assert.deepEqual(await Promise.all([sameCard, refund, partly, dispute, free].map(reasonOf)), ["same card as the referrer", "refunded", "refunded", "disputed", "no payment found"]);
assert.equal((await referrer("ann@x.com")).confirmed, 0);
assert.equal(mails.length, 0);

// First friend. Recording twice changes nothing; Stripe down keeps it for later, Brevo down keeps the email.
const f1 = await buyDeep("f1@x.com", "f1.com", "card_1", ann.code);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
await p.recordPurchase(f1.session as any, "deep", f1.id, "f1.com");
stripeDown = true;
assert.deepEqual(await later(7), { confirmed: 0, rejected: 0, failed: 1 });
assert.equal((await f1.ref())!.status, "pending");
stripeDown = false;
brevoDown = true;
assert.equal((await later(8)).confirmed, 1);
let a = await referrer("ann@x.com");
assert.equal(a.confirmed, 1);
assert.equal(a.due, true, "email still to send");
const month = a.rewards![1]!;
assert.match(month.code!, /^THANKS1-[A-HJKMNP-Z2-9]{8}$/);
brevoDown = false;
await Promise.all([p.settleReferrals(), p.settleReferrals(), p.settleReferrals()]);
await p.settleReferrals();
assert.deepEqual(mailsTo("ann@x.com"), ["Your first referral earned you a free month of Monitoring"]);
assert.ok(mails.find((m) => m.to === "ann@x.com")!.html.includes(ann.token));
assert.equal((await referrer("ann@x.com")).due, false);
assert.deepEqual(coupons.get("referral-month-3900")!.applies_to, { products: ["prod_price_solo", "prod_price_trio", "prod_price_xl"] });
const promo = [...promos.values()].find((x) => x.code === month.code)!;
assert.equal(promo.max_redemptions, 1);
assert.ok(Math.abs((promo.expires_at as number) * 1000 - Date.now() - 180 * DAY) < 60_000);

assert.deepEqual(await st.codeState(month.code!), { id: promo.id, used: false, active: true });
assert.equal(await st.codeState("THANKS9-X"), null);

// The same person with another card or another address is one friend only.
const again = await buyDeep("f1+b@x.com", "f1b.com", "card_1b", ann.code);
const cardAgain = await buyDeep("f1c@z.com", "f1c.com", "card_1", ann.code);
await later(7);
assert.deepEqual(await Promise.all([again, cardAgain].map(reasonOf)), ["same person as another friend", "same card as another friend"]);

// Two friends at once: both rewards, one email each. Then a thank you from the 4th on, unless opted out.
await buyDeep("f2@x.com", "f2.com", "card_2", ann.code);
await buyDeep("f3@x.com", "f3.com", "card_3", ann.code);
assert.equal((await later(7)).confirmed, 2);
a = await referrer("ann@x.com");
assert.deepEqual([a.rewards![2]!.percentOff, a.rewards![3]!.percentOff], [30, 50]);
assert.deepEqual(mailsTo("ann@x.com").slice(1), ["Your second referral earned you 30% off", "Your third referral earned you 50% off"]);
await buyDeep("f4@x.com", "f4.com", "card_4", ann.code);
await later(7);
assert.equal(mailsTo("ann@x.com").at(-1), "Thank you: 4 friends referred");
await p.optOut("ann@x.com");
await buyDeep("f5@x.com", "f5.com", "card_5", ann.code);
await later(7);
await p.settleReferrals();
assert.equal(mailsTo("ann@x.com").length, 4);
assert.equal((await referrer("ann@x.com")).confirmed, 5);
assert.ok(!mails.some((m) => /f\d@x\.com|f\d\.com/.test(m.html) && m.to === "ann@x.com"), "never says who the friend is");
assert.equal([...promos.values()].filter((x) => x.code.startsWith("THANKS")).length, 3);

// A Monitoring subscriber: the month comes off the next invoice, once, next to the discount already there.
await db().collection("monitoringSubscriptions").doc("sub_bob").set({ email: "bob@x.com", status: "active", plan: "trio", startedAt: Timestamp.now(), cancelAtPeriodEnd: false, currentPeriodEnd: Timestamp.fromMillis(Date.now() + 10 * DAY), createdAt: Timestamp.now() });
await db().collection("monitoringCustomers").doc(emailKey("bob@x.com")).set({ stripeCustomerId: "cus_bob" });
charges.push({ customer: "cus_bob", paid: true, amount: 8900, amount_refunded: 0, refunded: false, disputed: false, payment_method_details: card("card_bob") });
subDiscounts.set("sub_bob", [{ id: "di_old", source: { coupon: "BoYqOoRR" } }]);
const bob = (await p.ensureReferrer("bob@x.com", "monitoring"))!;
// A friend who subscribes: 15 days, longer than the EU withdrawal period.
charges.push({ customer: "cus_f6", paid: true, amount: 3120, amount_refunded: 0, refunded: false, disputed: false, payment_method_details: card("card_6") });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
await p.recordPurchase({ metadata: { referralCode: bob.code, email: "f6@x.com" }, customer: "cus_f6", payment_intent: null, amount_total: 3120 } as any, "monitoring", "sub_f6", null);
assert.equal((await later(14)).confirmed, 0);
assert.equal((await later(15)).confirmed, 1);
assert.deepEqual(subDiscounts.get("sub_bob")!.map((d) => d.source.coupon), ["BoYqOoRR", "referral-month-3900"]);
await st.discountNextInvoice("sub_bob", "referral-month-3900");
assert.equal(subDiscounts.get("sub_bob")!.length, 2);
assert.deepEqual(mailsTo("bob@x.com"), ["Your first referral earned you a free month"]);
assert.equal((await referrer("bob@x.com")).rewards![1]!.code, undefined);

// Bob's second and third rewards, on his running subscription: one per invoice, each used once.
for (const i of [8, 9]) {
  charges.push({ customer: `cus_f${i}`, paid: true, amount: 3120, amount_refunded: 0, refunded: false, disputed: false, payment_method_details: card(`card_${i}`) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await p.recordPurchase({ metadata: { referralCode: bob.code, email: `f${i}@x.com` }, customer: `cus_f${i}`, payment_intent: null, amount_total: 3120 } as any, "monitoring", `sub_f${i}`, null);
}
assert.equal((await later(15)).confirmed, 2);
const bobRef = p.referrersCol().doc(emailKey("bob@x.com"));
const second = (await referrer("bob@x.com")).rewards![2]!;
const codeOf = (code: string) => [...promos.values()].find((x) => x.code === code)!;
const put = (tier: 1 | 2 | 3, email = "bob@x.com") => p.applyToInvoice(email, tier, []);
assert.equal(await put(2), "wait", "the free month is already on the next invoice");
const paidInvoice = (tier: number) => bobRef.update({ [`rewards.${tier}.invoiceAt`]: Timestamp.fromMillis(Date.now() - DAY) });
await paidInvoice(1);
subDiscounts.set("sub_bob", []);
stripeDown = true;
assert.equal(await put(2), "failed");
stripeDown = false;
assert.equal((await referrer("bob@x.com")).rewards![2]!.invoiceAt, undefined, "given back after a failure");
const update = fake.subscriptions.update;
fake.subscriptions.update = async () => {
  throw err("api_error");
};
assert.equal(await put(2), "failed");
assert.equal(codeOf(second.code!).active, true, "the code works again");
fake.subscriptions.update = update;
assert.deepEqual((await Promise.all([put(2), put(2), put(3)])).filter((x) => x === "applied").length, 1, "double click, or two rewards at once");
const taken = (await referrer("bob@x.com")).rewards!;
assert.equal([taken[2], taken[3]].filter((x) => x!.invoiceAt).length, 1);
assert.equal(subDiscounts.get("sub_bob")!.length, 1);
const [first, rest] = taken[2]!.invoiceAt ? ([2, 3] as const) : ([3, 2] as const);
assert.equal(codeOf(taken[first]!.code!).active, false, "the code can't be used on top");
assert.equal(await p.rewardForCheckout(["bob@x.com"], first, "deep"), null);
assert.equal(await put(first), "used");
await paidInvoice(first);
// Next month: the last one was spent at a checkout meanwhile, with its code.
codeOf(taken[rest]!.code!).times_redeemed = 1;
assert.equal(await put(rest), "used");
assert.equal((await referrer("bob@x.com")).rewards![rest]!.invoiceAt, undefined);
assert.equal(await p.rewardForCheckout(["bob@x.com"], rest, "deep"), null);
codeOf(taken[rest]!.code!).times_redeemed = 0;
await db().collection("monitoringSubscriptions").doc("sub_bob").update({ cancelAtPeriodEnd: true });
assert.equal(await put(rest), "no_subscription");
await bobRef.update({ [`rewards.${rest}.expiresAt`]: Timestamp.fromMillis(Date.now() - 1) });
assert.equal(await p.rewardForCheckout(["bob@x.com"], rest, "deep"), null, "expired");
assert.equal(await put(2, "nobody@x.com"), "no_subscription");
assert.equal(await p.rewardForCheckout(["ann@x.com"], 1, "deep"), null, "the free month is for Monitoring");
assert.equal((await p.rewardForCheckout(["ann@x.com"], 1, "monitoring"))!.percentOff, null);

// A referrer refunded themselves earns nothing.
const cat = await buyDeep("cat@x.com", "cat.com", "card_cat");
const catRef = (await p.ensureReferrer("cat@x.com", "deep"))!;
Object.assign(cat.charge, { refunded: true, amount_refunded: 1900 });
const f7 = await buyDeep("f7@x.com", "f7.com", "card_7", catRef.code);
await later(7);
assert.equal(await reasonOf(f7), "the referrer has no purchase of their own left");

// Past buyers: each told once, not the opted out nor the refunded.
await db().collection("deepReports").doc(cat.id).update({ refunded: true });
const past = await p.pastBuyers();
assert.ok(past.includes("old@x.com") && !past.includes("cat@x.com") && !past.includes("ann@x.com"));
assert.equal(await p.inviteOnce("old@x.com", "deep", (r) => em.sendPastBuyer(r)), true);
assert.ok(mails.at(-1)!.html.includes("more than 300 reports") && mails.at(-1)!.html.includes("/r/"));
assert.equal(await p.inviteOnce("old@x.com", "deep"), false);
assert.ok(!(await p.pastBuyers()).includes("old@x.com"));
assert.equal(mailsTo("old@x.com").length, 1);
assert.equal(await p.sendMyLink("f1@x.com"), true);
await p.sendMyLink("f1@x.com");
assert.equal(mailsTo("f1@x.com").length, 1, "once an hour");

// Who may have a link.
assert.equal(await p.eligibleSource("f1@x.com"), "deep");
assert.equal(await p.eligibleSource("bob@x.com"), "monitoring");
assert.equal(await p.eligibleSource("cat@x.com"), null);
assert.equal(await p.eligibleSource("nobody@x.com"), null);
assert.equal(await p.referrerByToken("x"), null);
assert.equal((await p.referrerByToken(ann.token))!.email, "ann@x.com");
// Deep Report checkout: the price shown is the price paid, for each size, and the better of two offers applies.
process.env.API_KEY_PEPPER = "x".repeat(40);
const { stripe } = await import("../src/lib/stripe");
const made2: Record<string, unknown>[] = [];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(stripe().checkout.sessions as any).create = async (args: Record<string, unknown>) => (made2.push(args), { url: "https://stripe.test/deep" });
const { buildQuote } = await import("../src/lib/deep/quote");
const v = await import("../src/lib/referrals/visitor");
type Q = { cents: number[]; promo: number | null; discounts?: unknown; field?: unknown; code?: string };
const quote = async (domain: string): Promise<Q> => {
  made2.length = 0;
  const q = await buildQuote(new URL(`https://www.${domain}/`), 300, false);
  return { cents: q.options.map((o) => o.cents), promo: q.promo?.percentOff ?? null, discounts: made2[0].discounts, field: made2[0].allow_promotion_codes, code: (made2[0].metadata as Record<string, string>).referralCode };
};
const plain: Omit<Q, "cents"> = { promo: null, discounts: undefined, field: true, code: undefined };
const full = await quote("brand-new.com");
assert.deepEqual(full, { ...plain, cents: full.cents });
// Bought from the traffic drop checker: every size keeps it, so the report opens on the drop.
made2.length = 0;
await buildQuote(new URL("https://www.dropped.com/"), 300, false, undefined, undefined, true, "mark");
for (const m of made2) {
  const bought = await db().collection("deepReports").doc((m.metadata as Record<string, string>).deepId).get();
  assert.equal(bought.get("fromTrafficDrop"), true);
  assert.equal(bought.get("gscCarry"), "mark");
}
// The sale is counted for /admin once, even when Stripe calls twice.
{
  const deepId = (made2[0].metadata as Record<string, string>).deepId;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (stripe().checkout.sessions as any).retrieve = async () => ({ id: "cs_drop", payment_status: "paid", amount_total: 1900, metadata: { deepId, domain: "www.dropped.com" }, customer_details: null });
  const { confirmPayment } = await import("../src/lib/deep/job");
  await confirmPayment(deepId, "cs_drop");
  await confirmPayment(deepId, "cs_drop");
  const { lastDays } = await import("../src/lib/stats");
  const [day] = await lastDays(1);
  assert.deepEqual([day.dropCheckouts, day.dropDeepPaid, day.dropRevenueCents], [1, 1, 1900]);
}
jar.set("sl_ref", ann.code);
const reduced = await quote("brand-new.com");
assert.deepEqual(reduced, { cents: full.cents.map((c) => Math.round(c * 0.8)), promo: 20, discounts: [{ coupon: "referral-friend-20" }], field: undefined, code: ann.code });
// The sessions of a quote are created together, in any order.
const amounts = made2.map((m) => (m.line_items as { price_data: { unit_amount: number } }[])[0].price_data.unit_amount);
assert.deepEqual(amounts.sort((a, b) => a - b), full.cents.toSorted((a, b) => a - b), "Stripe takes the discount off once");
assert.deepEqual(await quote("ann.com"), { ...plain, cents: full.cents }, "site already analyzed");
jar.set("sl_bought", "1");
assert.deepEqual(await quote("brand-new.com"), { ...plain, cents: full.cents }, "customer's browser");
assert.equal(await v.isCustomerBrowser(), true);
jar.delete("sl_bought");
assert.equal(await v.isCustomerBrowser(), false);
const signed = v.referrerCookieValue("ann@x.com")!;
jar.set("sl_referrer", signed);
assert.deepEqual(await v.knownEmails(), ["ann@x.com"]);
assert.deepEqual(await quote("brand-new.com"), { ...plain, cents: full.cents }, "the referrer's own browser");
jar.set("sl_referrer", signed.replace(/^[^.]+/, Buffer.from("bob@x.com").toString("base64url")));
assert.deepEqual(await v.knownEmails(), [], "forged cookie");
// A reward activated from the tracking page: applied for them, never for someone else, never on top of a sale.
jar.set("sl_reward", "3-50");
assert.deepEqual((await quote("ann.com")).discounts, undefined, "forged or missing sign-in: no reward");
jar.set("sl_referrer", signed);
const third = codeOf((await referrer("ann@x.com")).rewards![3]!.code!);
const half = await quote("ann.com");
assert.deepEqual(half, { cents: full.cents.map((c) => Math.round(c / 2)), promo: 50, discounts: [{ promotion_code: third.id }], field: undefined, code: undefined });
jar.set("sl_reward", "1-90");
assert.deepEqual(await quote("ann.com"), { ...plain, cents: full.cents }, "a free month doesn't pay a report");
await billing.createMonitoringCheckout({ email: "ann@x.com", planId: "solo", acceptedNoGuarantee: true, reward: await v.visitorReward("monitoring") });
assert.deepEqual(lastCheckout.discounts, [{ promotion_code: promo.id }]);
third.times_redeemed = 1;
jar.set("sl_reward", "3-50");
assert.deepEqual(await quote("ann.com"), { ...plain, cents: full.cents }, "already used");
for (const bad of ["9-50", "x", "", "0"]) {
  jar.set("sl_reward", bad);
  assert.equal(await v.visitorReward("deep"), null);
}
jar.delete("sl_reward");
jar.delete("sl_referrer");
stripeDown = true;
coupons.clear();
assert.deepEqual(await quote("brand-new.com"), { ...plain, cents: full.cents, code: ann.code }, "no coupon: usual price, still a referral");
stripeDown = false;
Object.assign(process.env, { PROMO_PERCENT_OFF: "40", PROMO_STARTS_AT: "2020-01-01T00:00:00Z", PROMO_ENDS_AT: "2099-01-01T00:00:00Z" });
const sale = await quote("brand-new.com");
assert.equal(sale.promo, 40, "a bigger sale wins");
assert.deepEqual([sale.discounts, sale.code], [undefined, ann.code]);

console.log("referrals ok");
process.exit(0);
