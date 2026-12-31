// The free Quick Check runs once per site: a domain checked from the site before gets that result
// back, and a site with a paid Deep Report is pointed to Monitoring. Run with the emulator up:
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npm run test:repeat
import assert from "node:assert/strict";

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.log("skipped: set FIRESTORE_EMULATOR_HOST to run the repeat Quick Check test");
  process.exit(0);
}
process.env.GOOGLE_CLOUD_PROJECT ??= "demo-spamlyze";
await fetch(
  `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${process.env.GOOGLE_CLOUD_PROJECT}/databases/(default)/documents`,
  { method: "DELETE" },
);

const { Timestamp } = await import("firebase-admin/firestore");
const { db } = await import("../src/lib/firebase-admin");
const { priorSiteCheck, hasDeepReport } = await import("../src/lib/check/history");
const { runQuickCheck } = await import("../src/lib/check/run");

const daysAgo = (d: number) => Timestamp.fromMillis(Date.now() - d * 86_400_000);
const checks = db().collection("checks");
await checks.doc("site-old").set({ domain: "seen.test", source: "site", robotsBlocked: false, createdAt: daysAgo(5) });
await checks.doc("site-new").set({ domain: "seen.test", source: "site", robotsBlocked: false, createdAt: daysAgo(2) });
await checks.doc("api-newer").set({ domain: "seen.test", source: "api", robotsBlocked: false, createdAt: daysAgo(1.5) });
await checks.doc("blocked-new").set({ domain: "seen.test", source: "site", robotsBlocked: true, createdAt: daysAgo(1.2) });
// Older checks have no source field: they were all run from the site.
await checks.doc("legacy").set({ domain: "legacy.test", robotsBlocked: false, createdAt: daysAgo(30) });
await checks.doc("last-year").set({ domain: "old.test", source: "site", robotsBlocked: false, createdAt: daysAgo(370) });
await checks.doc("only-api").set({ domain: "api.test", source: "api", robotsBlocked: false, createdAt: daysAgo(3) });

assert.equal(await priorSiteCheck("seen.test"), "site-new", "latest site check, not the API or robots-blocked ones");
assert.equal(await priorSiteCheck("legacy.test"), "legacy");
assert.equal(await priorSiteCheck("old.test"), null, "a check over a year old allows a new one");
assert.equal(await priorSiteCheck("api.test"), null, "API checks don't use up the free check");
assert.equal(await priorSiteCheck("new.test"), null);

// After the 24 h cache, the form gets the earlier result back, without taking any quota.
assert.deepEqual(await runQuickCheck(new URL("https://www.seen.test/"), "1.2.3.4"), { id: "site-new", cached: true });
const quota = await db().collection("rateLimits").get();
assert.equal(quota.size, 0, "a repeat check takes no quota");

const deep = db().collection("deepReports");
await deep.doc("a".repeat(16)).set({ domain: "paid.test", status: "done", paidAt: daysAgo(1) });
await deep.doc("b".repeat(16)).set({ domain: "pending.test", status: "awaiting_payment" });
await deep.doc("c".repeat(16)).set({ domain: "failed.test", status: "failed", paidAt: daysAgo(1) });
await deep.doc("d".repeat(16)).set({ domain: "admin.test", status: "done", paidAt: daysAgo(1), test: true });
await deep.doc("e".repeat(16)).set({ domain: "running.test", status: "running", paidAt: daysAgo(0) });
assert.equal(await hasDeepReport("paid.test"), true);
assert.equal(await hasDeepReport("running.test"), true);
assert.equal(await hasDeepReport("pending.test"), false, "an unpaid checkout doesn't count");
assert.equal(await hasDeepReport("failed.test"), false, "a failed (refunded) report doesn't count");
assert.equal(await hasDeepReport("admin.test"), false, "admin test reports don't count");
assert.equal(await hasDeepReport("none.test"), false);

// A check that fails (here: a site that doesn't exist) gives its try back.
await assert.rejects(runQuickCheck(new URL("https://down.invalid/"), "5.6.7.8"));
const counts = (await db().collection("rateLimits").get()).docs.map((d) => d.get("count") as number);
assert.ok(counts.length > 0 && counts.every((c) => c === 0), `quota given back: ${counts}`);

console.log("repeat Quick Check: ok");
process.exit(0);
