// Tests of Monitoring through the API and the MCP server against the Firestore emulator: the key sees the
// subscription of its email only, each plan's limits hold, paused sites are closed, nothing is charged.
// Run with the emulator up:
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npm run test:api
import assert from "node:assert/strict";

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.log("skipped: set FIRESTORE_EMULATOR_HOST to run the API monitoring test");
  process.exit(0);
}
process.env.GOOGLE_CLOUD_PROJECT ??= "demo-spamlyze";
await fetch(
  `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${process.env.GOOGLE_CLOUD_PROJECT}/databases/(default)/documents`,
  { method: "DELETE" },
);
process.env.API_KEY_PEPPER = "x".repeat(40);
process.env.API_ENABLED = "true";
process.env.MONITORING_ENABLED = "true";
process.env.MONITORING_AUTO_CHECKS = "true";
process.env.BREVO_API_KEY = "test-brevo";
process.env.API_MONITORING_MARKS_PER_DAY = "8";

// No network: an added site reuses a Deep Report the customer already has, so nothing is crawled.
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = input instanceof Request ? input.url : input.toString();
  if (url.startsWith("https://api.brevo.com/")) return Response.json({ messageId: "x" }, { status: 201 });
  throw new Error(`unexpected fetch ${url}`);
}) as typeof fetch;

const { Timestamp } = await import("firebase-admin/firestore");
const { db } = await import("../src/lib/firebase-admin");
const { accounts, createApiAccount } = await import("../src/lib/api/accounts");
const { createApiKey } = await import("../src/lib/api/keys");
const { addCredits } = await import("../src/lib/api/credits");
const store = await import("../src/lib/monitoring/store");
const mcpRoute = await import("../src/app/api/mcp/route");
const sitesRoute = await import("../src/app/api/v1/monitoring/sites/route");
const siteRoute = await import("../src/app/api/v1/monitoring/sites/[site]/route");
const actionRoute = await import("../src/app/api/v1/monitoring/sites/[site]/actions/[actionId]/route");
const pagesRoute = await import("../src/app/api/v1/monitoring/sites/[site]/pages/route");
const historyRoute = await import("../src/app/api/v1/monitoring/sites/[site]/history/route");

const now = Timestamp.now();
const later = Timestamp.fromMillis(Date.now() + 20 * 86_400_000);
const sub = (email: string, plan: "solo" | "trio" | "xl", status = "active", extra: Record<string, unknown> = {}) => ({
  email,
  stripeCustomerId: "cus_x",
  plan,
  status,
  sites: plan === "trio" ? 3 : 1,
  pagesPerSite: plan === "xl" ? 2500 : 500,
  currentPeriodEnd: later,
  cancelAtPeriodEnd: false,
  noGuarantee: null,
  fromDeepId: null,
  firstMonthPercentOff: 0,
  startedAt: now,
  createdAt: now,
  updatedAt: now,
  ...extra,
});

// A finished report with two actions and pages: 12 under "thin", one under "links", one flagged page no action covers.
const at = (p: string) => `https://shop.test${p}`;
const deeps = db().collection("deepReports");
const action = (id: string, title: string, urls: string[], priority = "now") => ({
  id, title, priority, effort: "medium", signal: "thin_doorway", why: "These pages are thin.", steps: ["Merge them", "Redirect the old URLs"], affectedPattern: "/tags/*", affectedUrls: urls,
});
const thin = Array.from({ length: 12 }, (_, i) => at(`/tags/t${i}`));
await deeps.doc("shopReportStart0001").set({
  domain: "shop.test", email: "solo@example.com", inputUrl: at("/"), origin: "https://shop.test", status: "done", createdAt: now, finishedAt: now, pagesAnalyzed: 14,
  analysis: { riskScore: 58, riskLevel: "moderate", scoreVersion: 2, summary: "Many thin tag pages.", signals: [], actions: [action("thin", "Merge thin tag pages", thin.slice(0, 2)), action("links", "Qualify paid links", [at("/sponsored")], "next")] },
});
const pages = [...thin.map((url) => ({ url, actionId: "thin" })), { url: at("/sponsored"), actionId: "links" }, { url: at("/old-guide"), actionId: null }];
for (const [index, p] of pages.entries()) {
  await deeps.doc("shopReportStart0001").collection("pages").doc(String(index)).set({ index, url: p.url, wordCount: 80, actionId: p.actionId, verdict: { url: p.url, quality: "weak", signals: ["thin_doorway"], note: "Only a list of links." } });
}

await store.subscriptionsCol().doc("sub_solo").set(sub("solo@example.com", "solo"));
await store.sitesCol().doc("shopSite00000001").set({ subscriptionId: "sub_solo", email: "solo@example.com", domain: "shop.test", maxPages: 500, status: "active", startDeepId: "shopReportStart0001", addedAt: now });

const keyFor = async (email: string) => {
  const acct = await createApiAccount({ email, name: email });
  return { acct, key: (await createApiKey(acct, "agent")).key };
};
const solo = await keyFor("solo@example.com");
await addCredits(solo.acct, 1000, "manual", "m-1");
const balance = async () => (await accounts().doc(solo.acct).get()).get("balanceCents") as number;

const req = (path: string, key: string, body?: unknown) =>
  new Request(`https://spamlyze.com/v1${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = <T,>(p: T) => ({ params: Promise.resolve(p) }) as never;
const json = async (r: Response) => ({ status: r.status, body: (await r.json()) as Record<string, any> }); // eslint-disable-line @typescript-eslint/no-explicit-any

// REST: list the sites.
let r = await json(await sitesRoute.GET(req("/monitoring/sites", solo.key)));
assert.equal(r.status, 200, JSON.stringify(r.body));
assert.equal(r.body.subscription.plan, "solo");
assert.deepEqual(r.body.subscription.sites, { included: 1, active: 1, roomLeft: 0 });
assert.equal(r.body.subscription.notice, null);
assert.equal(r.body.sites[0].domain, "shop.test");
assert.equal(r.body.sites[0].riskScore, 58);
assert.deepEqual(r.body.sites[0].actions, { total: 2, todo: 2, done: 0, verified: 0, notApplicable: 0 });
assert.ok(!JSON.stringify(r.body).includes("cus_x"), "no Stripe id leaks");

// The plan, by id or by domain (any spelling), or with no site at all when there is only one.
for (const ref of ["shopSite00000001", "shop.test", encodeURIComponent("https://www.shop.test/")]) {
  r = await json(await siteRoute.GET(req(`/monitoring/sites/${ref}`, solo.key), params({ site: ref })));
  assert.equal(r.status, 200, `${ref}: ${JSON.stringify(r.body)}`);
}
assert.equal(r.body.actions.length, 2);
const thinOut = r.body.actions[0];
assert.equal(thinOut.id, "thin");
assert.equal(thinOut.status, "todo");
assert.equal(thinOut.pagesTotal, 12);
assert.equal(thinOut.pages.length, 10, "10 pages per action by default");
assert.equal(thinOut.pages[0].problem, "Only a list of links.");
assert.equal(r.body.pagesToReview.length, 1);
assert.deepEqual(r.body.otherSpamTraces, [], "nothing it had no data for");
assert.deepEqual(r.body.searchConsole, { connected: false, importedAt: null, trafficDrop: null });
assert.equal(r.body.truncated, true);
r = await json(await siteRoute.GET(req("/monitoring/sites/shop.test?action=thin", solo.key), params({ site: "shop.test" })));
assert.equal(r.body.actions.length, 1);
assert.equal(r.body.actions[0].pages.length, 12, "one action: all its pages");
r = await json(await siteRoute.GET(req("/monitoring/sites/shop.test?action=nope", solo.key), params({ site: "shop.test" })));
assert.equal(r.status, 404);
r = await json(await siteRoute.GET(req("/monitoring/sites/other.test", solo.key), params({ site: "other.test" })));
assert.equal(r.status, 404);
assert.equal(r.body.error.code, "site_not_found");

// Marking: done queues the check, not_applicable needs a reason, todo clears.
r = await json(await actionRoute.POST(req("/monitoring/sites/shop.test/actions/thin", solo.key, { status: "done" }), params({ site: "shop.test", actionId: "thin" })));
assert.equal(r.status, 200, JSON.stringify(r.body));
assert.equal(r.body.actions[0].status, "done");
assert.equal(r.body.actions[0].verification.state, "queued");
r = await json(await actionRoute.POST(req("/monitoring/sites/shop.test/actions/links", solo.key, { status: "not_applicable" }), params({ site: "shop.test", actionId: "links" })));
assert.equal(r.status, 400);
assert.equal(r.body.error.code, "reason_required");
r = await json(await actionRoute.POST(req("/monitoring/sites/shop.test/actions/links", solo.key, { status: "not_applicable", reason: "Links are nofollow already" }), params({ site: "shop.test", actionId: "links" })));
assert.equal(r.body.actions[0].status, "not_applicable");
assert.equal(r.body.actions[0].reason, "Links are nofollow already");
r = await json(await actionRoute.POST(req("/monitoring/sites/shop.test/actions/links", solo.key, { status: "maybe" }), params({ site: "shop.test", actionId: "links" })));
assert.equal(r.body.error.code, "invalid_status");
r = await json(await actionRoute.POST(req("/monitoring/sites/shop.test/actions/ghost", solo.key, { status: "done" }), params({ site: "shop.test", actionId: "ghost" })));
assert.equal(r.status, 404);
r = await json(await pagesRoute.POST(req("/monitoring/sites/shop.test/pages", solo.key, { url: at("/old-guide"), status: "not_applicable" }), params({ site: "shop.test" })));
assert.equal(r.status, 200, JSON.stringify(r.body));
assert.equal(r.body.status, "not_applicable");
r = await json(await pagesRoute.POST(req("/monitoring/sites/shop.test/pages", solo.key, { url: at("/not-in-report"), status: "done" }), params({ site: "shop.test" })));
assert.equal(r.status, 404);
// The dashboard reads the same marks.
const marks = (await store.sitesCol().doc("shopSite00000001").collection("marks").get()).docs.map((d) => d.data().status).sort();
assert.deepEqual(marks, ["done", "not_applicable", "not_applicable"]);
r = await json(await sitesRoute.GET(req("/monitoring/sites", solo.key)));
assert.deepEqual(r.body.sites[0].actions, { total: 2, todo: 0, done: 1, verified: 0, notApplicable: 1 });

// Daily cap on changes per site (8 here): the failed attempts above count too.
let capped = 0;
for (let i = 0; i < 6; i++) {
  r = await json(await actionRoute.POST(req("/monitoring/sites/shop.test/actions/thin", solo.key, { status: i % 2 ? "done" : "todo" }), params({ site: "shop.test", actionId: "thin" })));
  if (r.status === 429) capped++;
}
assert.ok(capped > 0, "too many changes in a day are refused");
assert.equal(r.body.error.code, "too_many_changes");

// History.
await store.sitesCol().doc("shopSite00000001").collection("runs").add({ kind: "check", ref: "thin", deepId: "shopReportStart0001", label: "Merge thin tag pages", status: "partial", pages: [{ url: thin[0], result: "fixed", note: "Merged." }], totalPages: 12, at: Timestamp.now() });
r = await json(await historyRoute.GET(req("/monitoring/sites/shop.test/history", solo.key), params({ site: "shop.test" })));
assert.equal(r.status, 200);
assert.deepEqual(r.body.entries.map((e: { type: string }) => e.type), ["action_check", "full_analysis"]);
assert.equal(r.body.entries[0].result, "partial");
r = await json(await historyRoute.GET(req(`/monitoring/sites/shop.test/history?since=${new Date(Date.now() + 1000).toISOString()}`, solo.key), params({ site: "shop.test" })));
assert.equal(r.body.entries.length, 0);
r = await json(await historyRoute.GET(req("/monitoring/sites/shop.test/history?since=yesterday", solo.key), params({ site: "shop.test" })));
assert.equal(r.status, 400);

// Solo plan is full: adding a second site is refused, nothing created.
r = await json(await sitesRoute.POST(req("/monitoring/sites", solo.key, { url: "second.test" })));
assert.equal(r.status, 409);
assert.match(r.body.error.message, /follows 1 site/);
assert.equal(await balance(), 1000, "Monitoring never touches the API balance");

// MCP: the same through tools, with the site optional on a one-site plan.
const mcp = async (name: string, args: Record<string, unknown>, key = solo.key) => {
  const res = await mcpRoute.POST(new Request("https://spamlyze.com/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  }));
  return ((await res.json()) as { result: { isError?: boolean; content: { text: string }[]; structuredContent: Record<string, any> } }).result; // eslint-disable-line @typescript-eslint/no-explicit-any
};
let t = await mcp("list_monitored_sites", {});
assert.equal(t.isError, undefined, t.content[0].text);
assert.equal(t.structuredContent.sites.length, 1);
t = await mcp("get_action_plan", {});
assert.equal(t.structuredContent.site.domain, "shop.test");
t = await mcp("get_monitoring_history", { site: "shop.test", limit: 1 });
assert.equal(t.structuredContent.entries.length, 1);
assert.equal(t.structuredContent.hasMore, true);
t = await mcp("mark_action", { actionId: "thin", status: "done" });
assert.equal(t.isError, true, "still capped for today");
assert.match(t.content[0].text, /too_many_changes/);

// A key whose email has no subscription: a clear error pointing to the offer.
const stranger = await keyFor("nobody@example.com");
t = await mcp("list_monitored_sites", {}, stranger.key);
assert.equal(t.isError, true);
assert.match(t.content[0].text, /no_monitoring_subscription/);
// Someone else's site, even by its id: not found.
t = await mcp("get_action_plan", { site: "shopSite00000001" }, stranger.key);
assert.equal(t.isError, true);

// Trio: up to 3 sites, the site is required when there are several, room is reported.
await store.subscriptionsCol().doc("sub_trio").set(sub("trio@example.com", "trio"));
const trio = await keyFor("trio@example.com");
const bought = { email: "trio@example.com", status: "done", finishedAt: Timestamp.now(), maxPages: 500, analysis: { riskScore: 20, riskLevel: "low", summary: "", signals: [], actions: [] } };
for (const d of ["a.test", "b.test", "c.test", "d.test"]) await deeps.doc(`bought${d.replace(".", "")}000000`).set({ ...bought, domain: d });
for (const d of ["a.test", "b.test"]) {
  r = await json(await sitesRoute.POST(req("/monitoring/sites", trio.key, { url: `https://${d}/` })));
  assert.equal(r.status, 201, JSON.stringify(r.body));
}
r = await json(await sitesRoute.POST(req("/monitoring/sites", trio.key, { url: "a.test" })));
assert.equal(r.status, 201, "the same site again returns it");
r = await json(await sitesRoute.GET(req("/monitoring/sites", trio.key)));
assert.deepEqual(r.body.subscription.sites, { included: 3, active: 2, roomLeft: 1 });
t = await mcp("get_action_plan", {}, trio.key);
assert.equal(t.isError, true);
assert.match(t.content[0].text, /site_required/);
t = await mcp("add_monitored_site", { url: "c.test" }, trio.key);
assert.equal(t.isError, undefined, t.content[0].text);
t = await mcp("add_monitored_site", { url: "d.test" }, trio.key);
assert.match(t.content[0].text, /follows 3 sites/);

// Downgrade from 3 sites to 1: the newest sites are paused and closed.
await store.syncSubscription({ id: "sub_trio", customerId: "cus_x", status: "active", plan: "solo", currentPeriodEnd: Math.floor(later.toMillis() / 1000), cancelAtPeriodEnd: false, endsAt: null, metadata: {} });
r = await json(await sitesRoute.GET(req("/monitoring/sites", trio.key)));
assert.deepEqual(r.body.sites.map((s: { status: string }) => s.status), ["active", "paused", "paused"]);
assert.equal(r.body.sites[1].pausedReason, "plan_limit");
assert.equal(r.body.sites[1].riskScore, null, "nothing shown for a paused site");
r = await json(await siteRoute.GET(req("/monitoring/sites/b.test", trio.key), params({ site: "b.test" })));
assert.equal(r.status, 409);
assert.equal(r.body.error.code, "site_paused");
t = await mcp("get_action_plan", {}, trio.key);
assert.equal(t.structuredContent.site.domain, "a.test", "only one active site left: no need to name it");

// XL: one site of up to 2,500 pages.
await store.subscriptionsCol().doc("sub_xl").set(sub("xl@example.com", "xl"));
const xl = await keyFor("xl@example.com");
r = await json(await sitesRoute.GET(req("/monitoring/sites", xl.key)));
assert.equal(r.body.subscription.pagesPerSite, 2500);
assert.deepEqual(r.body.subscription.sites, { included: 1, active: 0, roomLeft: 1 });
assert.match(r.body.next, /can't be removed/);

// Payment failed: still readable, with a notice, but no new site (it would start a Deep Report).
await store.subscriptionsCol().doc("sub_xl").update({ status: "past_due" });
r = await json(await sitesRoute.GET(req("/monitoring/sites", xl.key)));
assert.equal(r.status, 200);
assert.match(r.body.subscription.notice, /payment failed/);
await deeps.doc("boughtxltest0000000").set({ ...bought, email: "xl@example.com", domain: "xl.test", maxPages: 2500 });
r = await json(await sitesRoute.POST(req("/monitoring/sites", xl.key, { url: "xl.test" })));
assert.equal(r.status, 409);
assert.match(r.body.error.message, /payment failed/);

// Cancelled at period end: still on, with the end date. Ended: closed.
await store.syncSubscription({ id: "sub_solo", customerId: "cus_x", status: "active", plan: "solo", currentPeriodEnd: Math.floor(later.toMillis() / 1000), cancelAtPeriodEnd: true, endsAt: Math.floor(later.toMillis() / 1000), metadata: {} });
r = await json(await sitesRoute.GET(req("/monitoring/sites", solo.key)));
assert.equal(r.body.subscription.renewsAt, null);
assert.ok(r.body.subscription.endsAt);
await store.syncSubscription({ id: "sub_solo", customerId: "cus_x", status: "canceled", plan: "solo", currentPeriodEnd: Math.floor(later.toMillis() / 1000), cancelAtPeriodEnd: false, endsAt: null, metadata: {} });
r = await json(await sitesRoute.GET(req("/monitoring/sites", solo.key)));
assert.equal(r.status, 403);
assert.equal(r.body.error.code, "monitoring_ended");
t = await mcp("get_action_plan", { site: "shop.test" });
assert.match(t.content[0].text, /monitoring_ended/);

// Monitoring off: the endpoints don't exist.
process.env.MONITORING_ENABLED = "false";
assert.equal((await sitesRoute.GET(req("/monitoring/sites", trio.key))).status, 404);
process.env.MONITORING_ENABLED = "true";

const day = new Date().toISOString().slice(0, 10);
assert.ok(((await db().collection("stats").doc(day).get()).get("apiMonitoringCalls") as number) > 10);
assert.equal(await balance(), 1000);

console.log("api monitoring tests passed");
process.exit(0);
