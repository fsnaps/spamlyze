// Free $1 trial credit with the first key, and the "add credits" reminder a day later, against the
// Firestore emulator (Brevo is faked). Run with: FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npm run test:api
import assert from "node:assert/strict";

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.log("skipped: set FIRESTORE_EMULATOR_HOST to run the API trial test");
  process.exit(0);
}
process.env.GOOGLE_CLOUD_PROJECT ??= "demo-spamlyze";
process.env.API_KEY_PEPPER = "x".repeat(40);
process.env.API_ENABLED = "true";
process.env.BREVO_API_KEY = "test";

// Fake Brevo: record scheduled emails and cancellations.
const sent: { to: string; subject: string; scheduledAt?: string; html: string }[] = [];
const cancelled: string[] = [];
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  if (String(url).startsWith("https://api.brevo.com/v3/smtp/email/") && init?.method === "DELETE") {
    cancelled.push(decodeURIComponent(String(url).split("/").pop()!));
    return new Response(null, { status: 204 });
  }
  if (String(url) === "https://api.brevo.com/v3/smtp/email") {
    const body = JSON.parse(String(init?.body));
    sent.push({ to: body.to[0].email, subject: body.subject, scheduledAt: body.scheduledAt, html: body.htmlContent });
    return Response.json({ messageId: `<msg${sent.length}@brevo>` });
  }
  throw new Error(`unexpected fetch ${url}`);
}) as typeof fetch;

const { accounts, createApiAccount } = await import("../src/lib/api/accounts");
const { addCredits } = await import("../src/lib/api/credits");
const { grantTrialCredit } = await import("../src/lib/api/trial");
const { scheduleCreditNudge } = await import("../src/lib/api/credit-nudge");
const { TRIAL_CREDITS_PER_DAY } = await import("../src/lib/api/packs");
const { db } = await import("../src/lib/firebase-admin");

const get = async (id: string) => (await accounts().doc(id).get()).data() as import("../src/lib/api/accounts").ApiAccount;
const stamp = Date.now();
const email = (n: string) => `trial-${stamp}-${n}@example.com`;

// First key: $1 credit, reminder scheduled ~24 h later that mentions the free credit and the $10 pack.
const a = await createApiAccount({ email: email("a"), name: "A" });
assert.equal(await grantTrialCredit(a, await get(a)), 100);
assert.equal((await get(a)).balanceCents, 100);
await scheduleCreditNudge(a, await get(a));
assert.equal(sent.length, 1);
assert.equal(sent[0].to, email("a"));
const delay = Date.parse(sent[0].scheduledAt!) - Date.now();
assert.ok(delay > 23.9 * 3_600_000 && delay < 24.1 * 3_600_000, "reminder in about 24 h");
assert.match(sent[0].html, /\$1 of free credits/);
assert.match(sent[0].html, /smallest pack is \$15/);
assert.equal((await get(a)).creditNudge?.status, "scheduled");

// Second key on the same account: no second credit, no second reminder.
assert.equal(await grantTrialCredit(a, await get(a)), null);
await scheduleCreditNudge(a, await get(a));
assert.equal(sent.length, 1);
assert.equal((await get(a)).balanceCents, 100);

// Same email on another account (agencies can have several): no second trial credit.
const a2 = await createApiAccount({ email: email("a"), name: "A2" });
assert.equal(await grantTrialCredit(a2, await get(a2)), null);

// Buying credits cancels the pending reminder; the trial credit itself didn't.
assert.equal(cancelled.length, 0);
await addCredits(a, 1000, "purchase", `cs_test_${stamp}`);
assert.deepEqual(cancelled, ["<msg1@brevo>"]);
assert.equal((await get(a)).creditNudge?.status, "cancelled");

// Beta and paying accounts get neither.
const beta = await createApiAccount({ email: email("beta"), name: "Beta", beta: true });
assert.equal(await grantTrialCredit(beta, await get(beta)), null);
await scheduleCreditNudge(beta, await get(beta));
await accounts().doc(a2).update({ stripeCustomerId: "cus_x" });
await scheduleCreditNudge(a2, await get(a2));
assert.equal(sent.length, 1);

// Daily cap on trial credits, all accounts together.
const day = new Date().toISOString().slice(0, 10);
await db().collection("apiTrials").doc(`day_${day}`).set({ count: TRIAL_CREDITS_PER_DAY });
const late = await createApiAccount({ email: email("late"), name: "Late" });
assert.equal(await grantTrialCredit(late, await get(late)), null);
// Without the trial, the reminder says calls are refused until credits are added.
await scheduleCreditNudge(late, await get(late));
assert.equal(sent.length, 2);
assert.match(sent[1].html, /no credits yet/);
await db().collection("apiTrials").doc(`day_${day}`).delete();

console.log("api trial + credit reminder: ok");
process.exit(0);
