// Tests the Monitoring subscription (checkout, webhooks, sites) against the Firestore emulator,
// with a fake Stripe. Run with the emulator up:
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npm run test:monitoring
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.log("skipped: set FIRESTORE_EMULATOR_HOST to run the monitoring test");
  process.exit(0);
}
process.env.GOOGLE_CLOUD_PROJECT ??= "demo-spamlyze";
await fetch(
  `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${process.env.GOOGLE_CLOUD_PROJECT}/databases/(default)/documents`,
  { method: "DELETE" },
);
process.env.STRIPE_SECRET_KEY = "sk_test_fake";
process.env.BREVO_API_KEY = "test-brevo";
process.env.ANTHROPIC_API_KEY = "test";
process.env.ANTHROPIC_BASE_URL = "https://api.anthropic.com";
process.env.MONITORING_STRIPE_PRICE_SOLO = "price_solo";
process.env.MONITORING_STRIPE_PRICE_TRIO = "price_trio";
process.env.MONITORING_STRIPE_PRICE_XL = "price_xl";
process.env.MONITORING_STRIPE_COUPON_FIRST_MONTH = "first40";

// Fake Stripe: prices, a coupon, Checkout sessions and the subscriptions they create.
type Sub = {
  id: string;
  customer: string;
  status: string;
  cancel_at_period_end: boolean;
  cancel_at?: number | null;
  metadata: Record<string, string>;
  items: { data: { price: { id: string }; current_period_end: number }[] };
};
const prices: Record<string, { unit_amount: number; currency: string; recurring: { interval: string }; active: boolean }> = {
  price_solo: { unit_amount: 3900, currency: "usd", recurring: { interval: "month" }, active: true },
  price_trio: { unit_amount: 8900, currency: "usd", recurring: { interval: "month" }, active: true },
  price_xl: { unit_amount: 6900, currency: "usd", recurring: { interval: "month" }, active: true },
};
const subs = new Map<string, Sub>();
const sessions = new Map<string, { id: string; metadata: Record<string, string>; subscription: string; args: Record<string, unknown> }>();
let n = 0;
const fakeStripe = {
  customers: { create: async () => ({ id: `cus_${++n}` }) },
  prices: { retrieve: async (id: string) => prices[id] },
  coupons: { retrieve: async () => ({ percent_off: 40, duration: "once", valid: true }) },
  checkout: {
    sessions: {
      create: async (args: { mode: string; customer: string; line_items: { price: string }[]; metadata: Record<string, string> }) => {
        assert.equal(args.mode, "subscription");
        const id = `cs_test_${++n}`;
        const sub: Sub = {
          id: `sub_${n}`,
          customer: args.customer,
          status: "incomplete",
          cancel_at_period_end: false,
          metadata: args.metadata,
          items: { data: [{ price: { id: args.line_items[0].price }, current_period_end: 1_900_000_000 }] },
        };
        subs.set(sub.id, sub);
        sessions.set(id, { id, metadata: args.metadata, subscription: sub.id, args });
        return { id, url: `https://stripe.test/pay/${id}` };
      },
      retrieve: async (id: string) => sessions.get(id)!,
    },
  },
  subscriptions: { retrieve: async (id: string) => structuredClone(subs.get(id)!) },
  billingPortal: { sessions: { create: async (a: { customer: string }) => ({ url: `https://stripe.test/portal/${a.customer}` }) } },
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(dns as any).lookup = async () => [{ address: "93.184.215.14", family: 4 }];
syncBuiltinESMExports();
const emails: string[] = [];
let lastEmailHtml = "";
const lastHtml = () => lastEmailHtml;
let brevoDown = false;
// Pages of a followed site, changed by the tests as its owner would, and a Claude that answers for changed ones.
const livePages = new Map<string, () => Response>();
const judged: { page: number; now: Record<string, unknown> }[][] = [];
const html = (title: string, words: number, robots = "") =>
  new Response(`<html><head><title>${title}</title><meta name="robots" content="${robots}"></head><body><main>${"word ".repeat(words)}</main></body></html>`, {
    headers: { "content-type": "text/html" },
  });
let siteLoads = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : input.toString();
  if (url === "https://api.brevo.com/v3/smtp/email") {
    if (brevoDown) return new Response("down", { status: 500 });
    const sent = JSON.parse(String(init?.body)) as { subject: string; htmlContent: string };
    emails.push(sent.subject);
    lastEmailHtml = sent.htmlContent;
    return Response.json({ messageId: "x" }, { status: 201 });
  }
  if (url.startsWith("https://api.anthropic.com/")) {
    const body = input instanceof Request ? await input.clone().text() : String(init?.body);
    const { model, messages } = JSON.parse(body) as { model: string; messages: { content: string }[] };
    const list = JSON.parse(messages[0].content.split("<pages>\n")[1].split("\n</pages>")[0]) as { page: number; now: Record<string, unknown> }[];
    judged.push(list);
    // Fixed when the page is gone, moved, out of the index or long enough.
    const pages = list.map(({ page, now }) => ({
      page,
      result: now.removed || now.redirectedTo || now.noindex || Number(now.words) >= 300 ? "fixed" : "not_fixed",
      note: "Checked.",
    }));
    return Response.json({
      id: "msg", type: "message", role: "assistant", model, stop_reason: "end_turn", stop_sequence: null,
      content: [{ type: "text", text: JSON.stringify({ pages }) }],
      usage: { input_tokens: 1000, output_tokens: 100 },
    });
  }
  const live = livePages.get(url);
  if (live) return live();
  // Customer sites: they all answer, except one that blocks crawlers and one that is down.
  const { hostname, pathname } = new URL(url);
  if (hostname.endsWith(".test")) {
    siteLoads++;
    if (hostname === "down.test") return new Response("oops", { status: 500 });
    if (pathname === "/robots.txt") return new Response(hostname === "closed.test" ? "User-agent: *\nDisallow: /" : "User-agent: *\nAllow: /");
    if (pathname.includes("sitemap")) return new Response("not found", { status: 404 });
    return new Response(`<html><head><title>Shop</title></head><body><h1>Shop</h1><p>${"word ".repeat(300)}</p><a href="/about">a</a></body></html>`, {
      headers: { "content-type": "text/html" },
    });
  }
  return realFetch(input, init);
}) as typeof fetch;

const billing = await import("../src/lib/monitoring/billing");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
billing.billingDeps.stripe = () => fakeStripe as any;
const { createMonitoringCheckout, handleMonitoringEvent, fulfillFromRedirect, offerFromDeep, createPortalSession, MonitoringError } = billing;
const store = await import("../src/lib/monitoring/store");
const { db } = await import("../src/lib/firebase-admin");
const { Timestamp } = await import("firebase-admin/firestore");

const rejects = async (p: Promise<unknown>, status: number) => {
  await assert.rejects(p, (e) => e instanceof MonitoringError && e.status === status);
};
const sidOf = (url: string) => url.split("/").pop()!;
const event = (type: string, object: unknown) => ({ type, data: { object } }) as never;
const payAndFire = async (sid: string) => {
  const sub = subs.get(sessions.get(sid)!.subscription)!;
  sub.status = "active";
  return handleMonitoringEvent(event("checkout.session.completed", { metadata: sessions.get(sid)!.metadata, subscription: sub.id }));
};

// Off by default: nothing is sold.
await rejects(createMonitoringCheckout({ email: "a@example.com", planId: "solo", acceptedNoGuarantee: true }), 404);
process.env.MONITORING_ENABLED = "true";

// The "no guarantee" box is mandatory, the plan must exist, the Stripe price must match.
await rejects(createMonitoringCheckout({ email: "a@example.com", planId: "solo", acceptedNoGuarantee: false }), 400);
await rejects(createMonitoringCheckout({ email: "a@example.com", planId: "gold", acceptedNoGuarantee: true }), 400);
process.env.MONITORING_SOLO_PRICE_CENTS = "4900";
await rejects(createMonitoringCheckout({ email: "a@example.com", planId: "solo", acceptedNoGuarantee: true }), 503);
delete process.env.MONITORING_SOLO_PRICE_CENTS;

// A plain subscription: nothing stored before payment, then mirrored once paid.
const url = await createMonitoringCheckout({ email: "A@Example.com", planId: "solo", acceptedNoGuarantee: true });
const sid = sidOf(url);
assert.equal(sessions.get(sid)!.metadata.email, "a@example.com", "email is normalized");
assert.equal(sessions.get(sid)!.args.allow_promotion_codes, true, "no offer: promotion codes allowed");
const subId = sessions.get(sid)!.subscription;
assert.equal(await handleMonitoringEvent(event("customer.subscription.created", subs.get(subId))), true);
let doc = (await store.subscriptionsCol().doc(subId).get()).data()!;
assert.equal(doc.status, "incomplete");
assert.equal(doc.startedAt, undefined, "not started before payment");
assert.equal(emails.length, 0);
assert.equal(await payAndFire(sid), true);
doc = (await store.subscriptionsCol().doc(subId).get()).data()!;
assert.equal(doc.status, "active");
assert.equal(doc.plan, "solo");
assert.equal(doc.sites, 1);
assert.equal(doc.pagesPerSite, 500);
assert.equal(doc.noGuarantee.version, "2026-12-15");
assert.ok(doc.startedAt, "started");
assert.deepEqual([...emails].sort(), ["Monitoring subscription: a@example.com · Monitoring", "Your Monitoring subscription is active"], "admin and customer told once");
// Replays (webhook + redirect) change nothing.
assert.equal(await payAndFire(sid), true);
assert.equal(await fulfillFromRedirect("a@example.com", sid), true);
assert.equal(await fulfillFromRedirect("someone@else.com", sid), false, "not their session");
assert.equal(emails.length, 2, "still once");
// One live subscription per email: changes go through the portal.
await rejects(createMonitoringCheckout({ email: "a@example.com", planId: "trio", acceptedNoGuarantee: true }), 409);
assert.match(await createPortalSession("a@example.com"), /^https:\/\/stripe\.test\/portal\/cus_/);

// Sites: room set by the plan, same domain counted once.
const { id: s1 } = await store.addSite(subId, "https://www.Example.com/blog");
assert.deepEqual(await store.addSite(subId, "example.com"), { id: s1, created: false }, "same domain");
await assert.rejects(store.addSite(subId, "other.com"), store.SiteLimitReached);
// Upgrade to 3 sites in the portal: the price changes, room follows.
subs.get(subId)!.items.data[0].price.id = "price_trio";
await handleMonitoringEvent(event("customer.subscription.updated", subs.get(subId)));
const { id: s2 } = await store.addSite(subId, "other.com");
const { id: s3 } = await store.addSite(subId, "third.org");
assert.equal((await store.subscriptionsCol().doc(subId).get()).get("plan"), "trio");
// Back to 1 site: the oldest stays, the others pause.
subs.get(subId)!.items.data[0].price.id = "price_solo";
await handleMonitoringEvent(event("customer.subscription.updated", subs.get(subId)));
const statusOf = async (id: string) => (await store.sitesCol().doc(id).get()).data()!;
assert.equal((await statusOf(s1)).status, "active");
assert.equal((await statusOf(s2)).pausedReason, "plan_limit");
assert.equal((await statusOf(s3)).status, "paused");
// Canceled: every site pauses.
subs.get(subId)!.status = "canceled";
await handleMonitoringEvent(event("customer.subscription.deleted", subs.get(subId)));
assert.equal((await statusOf(s1)).pausedReason, "subscription_ended");
await assert.rejects(store.addSite(subId, "fourth.net"), store.SiteLimitReached);

assert.equal(emails.filter((e) => e === "Your Monitoring subscription has ended").length, 1, "ended without notice: told once");

// Cancellation from the portal: confirmed once, again if they change their mind and cancel later, not when it takes effect.
{
  const cancelUrl = await createMonitoringCheckout({ email: "leaver@example.com", planId: "solo", acceptedNoGuarantee: true });
  const s = subs.get(sessions.get(sidOf(cancelUrl))!.subscription)!;
  await handleMonitoringEvent(event("customer.subscription.updated", { ...s, cancel_at_period_end: true }));
  const told = () => emails.filter((e) => e === "Your Monitoring subscription is canceled").length;
  assert.equal(told(), 0, "never started: nothing to confirm");
  await handleMonitoringEvent(event("customer.subscription.updated", { ...s, cancel_at_period_end: false }));
  await payAndFire(sidOf(cancelUrl));
  const update = () => handleMonitoringEvent(event("customer.subscription.updated", structuredClone(s)));
  s.cancel_at_period_end = true;
  await update();
  await update();
  assert.equal(told(), 1);
  assert.match(lastHtml(), /ends on <strong[^>]*>March 17, 2030</);
  assert.doesNotMatch(lastHtml(), /\b(daily|weekly|monthly|every \w+ (hours?|days?)|guaranteed?)\b/i, "no frequency, no promise");
  s.cancel_at_period_end = false;
  await update();
  assert.equal(told(), 1, "kept after all");
  s.cancel_at = 1_900_000_000;
  await update();
  assert.equal(told(), 2, "the other way Stripe schedules it");
  assert.equal((await store.subscriptionsCol().doc(s.id).get()).get("cancelAtPeriodEnd"), true);
  s.status = "canceled";
  await handleMonitoringEvent(event("customer.subscription.deleted", structuredClone(s)));
  assert.equal(told(), 2);
  assert.equal(emails.filter((e) => e === "Your Monitoring subscription has ended").length, 1, "already confirmed");
}

// First month -40% after a Deep Report: once, within the offer window, the report's site first.
const deeps = db().collection("deepReports");
await deeps.doc("deepFresh1").set({ domain: "shop.example", paidAt: Timestamp.now(), status: "done" });
await deeps.doc("deepOld001").set({ domain: "old.example", paidAt: Timestamp.fromMillis(Date.now() - 6 * 86_400_000), status: "done" });
assert.equal(await offerFromDeep("deepOld001"), null, "expired after 5 days");
// Reports paid before the window was stored keep 5 days; new ones get what was stored (48 h).
await deeps.doc("deepLegacy4d").set({ domain: "legacy.example", paidAt: Timestamp.fromMillis(Date.now() - 4 * 86_400_000), status: "done" });
assert.equal((await offerFromDeep("deepLegacy4d"))?.percentOff, 40, "old reports keep 5 days");
await deeps.doc("deepNew49h0").set({ domain: "new.example", paidAt: Timestamp.fromMillis(Date.now() - 49 * 3_600_000), monitoringOfferHours: 48, status: "done" });
assert.equal(await offerFromDeep("deepNew49h0"), null, "48 h window over");
await deeps.doc("deepNew47h0").set({ domain: "new2.example", paidAt: Timestamp.fromMillis(Date.now() - 47 * 3_600_000), monitoringOfferHours: 48, status: "done" });
assert.equal((await offerFromDeep("deepNew47h0"))?.percentOff, 40, "within 48 h");
assert.equal(await offerFromDeep("nope"), null);
assert.equal((await offerFromDeep("deepFresh1"))?.percentOff, 40);
const url2 = await createMonitoringCheckout({ email: "b@example.com", planId: "xl", acceptedNoGuarantee: true, fromDeepId: "deepFresh1" });
const sess2 = sessions.get(sidOf(url2))!;
assert.deepEqual(sess2.args.discounts, [{ coupon: "first40" }]);
assert.equal(sess2.metadata.firstMonthPercentOff, "40");
await payAndFire(sess2.id);
const sub2 = (await store.subscriptionsFor("b@example.com"))[0];
assert.equal(sub2.pagesPerSite, 2500);
assert.equal(sub2.fromDeepId, "deepFresh1");
const sites2 = await store.sitesFor(sub2.id);
assert.deepEqual(sites2.map((s) => [s.domain, s.startDeepId, s.maxPages]), [["shop.example", "deepFresh1", 2500]]);
assert.equal(await offerFromDeep("deepFresh1"), null, "offer used");

// A failed renewal emails the admin; unrelated invoices are ignored.
const before = emails.length;
assert.equal(await handleMonitoringEvent(event("invoice.payment_failed", { amount_due: 6900, parent: { subscription_details: { subscription: sub2.id } } })), true);
assert.equal(emails.length, before + 1);
assert.equal(await handleMonitoringEvent(event("invoice.payment_failed", { parent: null })), false);
// Deep Report checkouts still go to the existing handler.
assert.equal(await handleMonitoringEvent(event("checkout.session.completed", { metadata: { deepId: "x" } })), false);

// Marks: an action by its id, a page by its address, only when they are in the site's report.
const { setMark, marksFor, UnknownMarkTarget } = await import("../src/lib/monitoring/marks");
const reportId = "deepMarksReport01";
const pageUrl = "https://www.shop.example/contact/";
await deeps.doc(reportId).set({ domain: "shop.example", status: "done", analysis: { actions: [{ id: "abc123", title: "Merge thin pages" }, { title: "No id yet" }] } });
await deeps.doc(reportId).collection("pages").doc("0").set({ index: 0, url: pageUrl });
const site = { ...sites2[0], startDeepId: reportId };
await setMark(site, { kind: "action", ref: "abc123", status: "done" });
await setMark(site, { kind: "action", ref: "legacy-2", status: "not_applicable", reason: " On purpose " });
await setMark(site, { kind: "page", ref: pageUrl, status: "not_applicable" });
await assert.rejects(setMark(site, { kind: "action", ref: "other", status: "done" }), UnknownMarkTarget);
await assert.rejects(setMark(site, { kind: "page", ref: "https://elsewhere.example/", status: "done" }), UnknownMarkTarget);
assert.deepEqual(await marksFor(site.id, ["abc123", "legacy-2", "other"], [pageUrl]), {
  actions: { abc123: { status: "done", reason: null }, "legacy-2": { status: "not_applicable", reason: "On purpose" } },
  pages: { [pageUrl]: { status: "not_applicable", reason: null } },
});
// The next report may write the same address without www or the final slash: the mark still applies.
assert.equal((await marksFor(site.id, [], ["https://shop.example/contact"])).pages["https://shop.example/contact"].status, "not_applicable");
await setMark(site, { kind: "action", ref: "abc123", status: null });
assert.equal((await marksFor(site.id, ["abc123"], [])).actions.abc123, undefined, "cleared");
assert.deepEqual(await marksFor(s1, ["abc123", "legacy-2"], [pageUrl]), { actions: {}, pages: {} }, "marks stay on their site");

// A subscriber adds sites from the dashboard.
const { addCustomerSite, AddSiteError, roomLeft } = await import("../src/lib/monitoring/add-site");
const addRejects = (email: string, address: string, message: RegExp) =>
  assert.rejects(addCustomerSite(email, address), (e) => e instanceof AddSiteError && message.test(e.message));
const trioUrl = await createMonitoringCheckout({ email: "c@example.com", planId: "trio", acceptedNoGuarantee: true });
await payAndFire(sidOf(trioUrl));
const trio = (await store.subscriptionsFor("c@example.com"))[0];
const reportsOf = async (domain: string) => (await deeps.where("domain", "==", domain).get()).docs;
assert.equal(roomLeft(trio, []), 3);
await addRejects("nobody@example.com", "new.test", /active Monitoring subscription/);
await addRejects("c@example.com", "localhost", /public website/);
await addRejects("c@example.com", "closed.test", /robots\.txt/);
await addRejects("c@example.com", "down.test", /HTTP 500/);
assert.equal((await store.sitesFor(trio.id)).length, 0, "a site we can't read takes no place");
assert.equal((await reportsOf("closed.test")).length, 0);

// Sent twice at once: one site, one report.
const [x1, x2] = await Promise.all([addCustomerSite("C@example.com", "https://www.new.test/blog"), addCustomerSite("c@example.com", "new.test")]);
assert.equal(x1, x2);
const [first, ...others] = await reportsOf("new.test");
assert.equal(others.length, 0, "the losing request leaves no report behind");
assert.equal((await statusOf(x1)).startDeepId, first.id);
assert.equal(first.get("status"), "running");
assert.equal(first.get("source"), "monitoring");
assert.equal(first.get("maxPages"), 500, "capped by the plan");
assert.equal(first.get("email"), "c@example.com");
assert.equal(await offerFromDeep(first.id), null, "an included report gives no first month offer");
assert.equal(await addCustomerSite("c@example.com", "new.test"), x1, "already followed: opens it");

// A Deep Report they just bought is the starting point. Someone else's, a smaller or an older one isn't.
const bought = { domain: "bought.test", email: "C@Example.com", status: "done", finishedAt: Timestamp.now(), maxPages: 500, sitemapUrlCount: 2000 };
await deeps.doc("boughtSomeoneElse1").set({ ...bought, email: "other@example.com" });
await deeps.doc("boughtTooSmall0001").set({ ...bought, maxPages: 100 });
await deeps.doc("boughtTooOld000001").set({ ...bought, finishedAt: Timestamp.fromMillis(Date.now() - 31 * 86_400_000) });
await deeps.doc("boughtGood00000001").set({ ...bought, finishedAt: Timestamp.fromMillis(Date.now() - 86_400_000) });
const loadsBefore = siteLoads;
const boughtSite = await addCustomerSite("c@example.com", "bought.test");
assert.equal((await statusOf(boughtSite)).startDeepId, "boughtGood00000001");
assert.equal(siteLoads, loadsBefore, "nothing crawled");
assert.equal((await reportsOf("bought.test")).length, 4, "no new report");

// A small report that covers the whole site is enough.
await deeps.doc("boughtWholeSite001").set({ ...bought, domain: "tiny.test", maxPages: 100, sitemapUrlCount: 12 });
assert.equal((await statusOf(await addCustomerSite("c@example.com", "tiny.test"))).startDeepId, "boughtWholeSite001");
assert.equal(roomLeft(trio, await store.sitesFor(trio.id)), 0);
await addRejects("c@example.com", "fourth.test", /follows 3 sites/);
assert.equal((await reportsOf("fourth.test")).length, 0);

// Checking ticked actions: only their pages are loaded, and Claude only reads the ones that changed.
const { checkAction, checksFor, CheckError } = await import("../src/lib/monitoring/checks");
const { allMarks } = await import("../src/lib/monitoring/marks");
const { draftUpdate, sendUpdate, sentUpdates, updateHtml, UpdateError } = await import("../src/lib/monitoring/update-email");
const { reportHistory } = await import("../src/lib/monitoring/follow-up");
const { fetchPage } = await import("../src/lib/check/crawl");
const at = (path: string) => `https://fix.test${path}`;
const paths = ["/same", "/longer", "/gone", "/moved", "/hidden", "/aside", "/other"];
for (const p of paths) livePages.set(at(p), () => html(p, 50));
livePages.set(at("/robots.txt"), () => new Response("User-agent: *\nAllow: /"));
const fixReport = deeps.doc("fixReportStart0001");
const planned = (id: string, title: string, urls: string[]) => ({ id, title, why: "They are thin.", steps: ["Rewrite them"], affectedPattern: "Thin pages", affectedUrls: urls });
await fixReport.set({
  domain: "fix.test",
  inputUrl: at("/"),
  origin: "https://fix.test",
  status: "done",
  createdAt: Timestamp.now(),
  finishedAt: Timestamp.now(),
  analysis: {
    riskScore: 66,
    riskLevel: "high",
    scoreVersion: 2,
    actions: [planned("thin", "Fix thin pages", ["/same", "/longer", "/gone", "/moved", "/hidden", "/aside"].map(at)), planned("map", "Add a sitemap", [])],
  },
});
for (const [index, p] of paths.entries()) {
  const { page } = await fetchPage(at(p), "https://fix.test");
  await fixReport.collection("pages").doc(String(index)).set({ ...page, index, verdict: { url: at(p), quality: "weak", signals: [], note: "Thin." } });
}
const fixRef = store.sitesCol().doc("fixSite0000001");
await fixRef.set({ subscriptionId: "sub_fix", email: "fix@example.com", domain: "fix.test", maxPages: 500, status: "active", startDeepId: fixReport.id, addedAt: Timestamp.now() });
const fixSite = async () => ({ ...((await fixRef.get()).data() as Parameters<typeof setMark>[0]), id: fixRef.id });
const draftNow = async () =>
  draftUpdate(await fixSite(), [...(await checksFor(fixRef.id, await allMarks(fixRef.id))).values()], await reportHistory(fixRef.id, fixReport.id), await sentUpdates(fixRef.id));
const resultsOf = (c: { pages: { url: string; result: string }[] }) => Object.fromEntries(c.pages.map((p) => [new URL(p.url).pathname, p.result]));

await assert.rejects(checkAction(fixRef.id, "thin"), CheckError, "not ticked");
await setMark(await fixSite(), { kind: "action", ref: "thin", status: "done" });
await setMark(await fixSite(), { kind: "page", ref: at("/aside"), status: "not_applicable" });
assert.equal(await draftNow(), null, "nothing to tell before a check");
let check = await checkAction(fixRef.id, "thin");
assert.equal(check.status, "not_detected");
assert.equal(judged.length, 0, "nothing changed: no Claude call");
assert.deepEqual(Object.keys(resultsOf(check)).sort(), ["/gone", "/hidden", "/longer", "/moved", "/same"], "its own pages, without the one set aside");
assert.match((await draftNow())!.body, /don't see the change yet\n- Fix thin pages/);

livePages.set(at("/longer"), () => html("/longer", 400));
livePages.set(at("/gone"), () => new Response("gone", { status: 404 }));
livePages.set(at("/moved"), () => new Response(null, { status: 301, headers: { location: at("/longer") } }));
livePages.set(at("/hidden"), () => html("/hidden", 50, "noindex"));
check = await checkAction(fixRef.id, "thin");
assert.equal(check.status, "partial");
assert.deepEqual(resultsOf(check), { "/same": "unchanged", "/longer": "fixed", "/gone": "fixed", "/moved": "fixed", "/hidden": "fixed" });
assert.equal(judged.length, 1);
assert.equal(judged[0].length, 4, "only the changed pages");
assert.match((await draftNow())!.body, /Partly done\n- Fix thin pages: 4 of 5 pages fixed\. Still to look at: \/same/);

// A page that fails to load is not a fix, and what Claude already read isn't sent again.
livePages.set(at("/same"), () => new Response("oops", { status: 503 }));
check = await checkAction(fixRef.id, "thin");
assert.equal(check.status, "partial");
assert.equal(resultsOf(check)["/same"], "unreachable");
assert.equal(judged.length, 1, "known versions aren't read twice");
livePages.set(at("/robots.txt"), () => new Response("User-agent: *\nDisallow: /"));
assert.equal((await checkAction(fixRef.id, "thin")).status, "unreachable", "robots.txt is respected");
livePages.set(at("/robots.txt"), () => new Response("User-agent: *\nAllow: /"));
livePages.set(at("/same"), () => html("/same", 500));
check = await checkAction(fixRef.id, "thin");
assert.equal(check.status, "confirmed");
assert.deepEqual(judged.map((b) => b.length), [4, 1]);
await setMark(await fixSite(), { kind: "action", ref: "map", status: "done" });
assert.equal((await checkAction(fixRef.id, "map")).status, "manual", "no page: a person looks");

// A follow-up report brings the score and the new problems.
await deeps.doc("fixReportFollow01").set({
  domain: "fix.test",
  siteId: fixRef.id,
  status: "done",
  createdAt: Timestamp.now(),
  finishedAt: Timestamp.now(),
  analysis: { riskScore: 41, riskLevel: "moderate", scoreVersion: 2, actions: [planned("map", "Add a sitemap", []), planned("links", "Qualify <paid> links", [at("/other")])] },
});
await fixRef.update({ currentDeepId: "fixReportFollow01" });
assert.equal((await checkAction(fixRef.id, "thin")).status, "confirmed", "still compared with the report it was ticked on");
// The customer's history keeps every pass, newest first; the latest check only overwrote the previous one.
const { siteHistory, lastPasses } = await import("../src/lib/monitoring/history");
const history = await siteHistory(await fixSite());
const checksLogged = history.filter((h) => h.kind === "check");
assert.deepEqual(
  checksLogged.map((h) => h.kind === "check" && h.status),
  ["confirmed", "manual", "confirmed", "unreachable", "partial", "partial", "not_detected"],
  "one entry per check, newest first",
);
const fulls = history.filter((h) => h.kind === "full");
assert.deepEqual(fulls.map((h) => h.kind === "full" && [h.id, h.first, h.score, h.previousScore]), [
  ["fixReportFollow01", false, 41, 66],
  ["fixReportStart0001", true, 66, null],
]);
assert.ok(!JSON.stringify(history).includes("usage") && !JSON.stringify(history).includes("print"), "no cost or internals for the customer");
const passes = lastPasses(history);
assert.equal(passes.last, checksLogged[0].at);
assert.equal(passes.lastFull, fulls[0].at);
assert.equal(lastPasses([]).last, null);
const draft = (await draftNow())!;
assert.match(draft.body, /Confirmed fixed\n- Fix thin pages \(5 pages checked\)/);
assert.match(draft.body, /New problems we found\n- Qualify <paid> links/);
assert.doesNotMatch(draft.body, /Add a sitemap/, "already known, and not confirmed");
assert.match(draft.body, /from 66\/100 to 41\/100/);
const preview = updateHtml(fixRef.id, "fix.test", draft.body);
assert.ok(preview.includes("Qualify &#60;paid&#62; links") && preview.includes(`/monitor?site=${fixRef.id}`));
assert.doesNotMatch(preview, /\b(daily|weekly|monthly|every \w+ days?|guaranteed?)\b(?! that)/i, "no frequency, no promise");

// Site memory: what the owner told us, our checks, the score over time and our note go to Claude with the next analysis.
{
  const { siteMemory, ownerPageNotes, setMemoryNote } = await import("../src/lib/monitoring/memory");
  await setMark(await fixSite(), { kind: "action", ref: "links", status: "not_applicable", reason: "These are our own partner sites." });
  await setMemoryNote(fixRef.id, "  Recipe blog; short category pages are on purpose.  ");
  const memory = (await siteMemory(fixRef.id))!;
  assert.equal(memory.about, "Recipe blog; short category pages are on purpose.");
  assert.deepEqual(memory.ownerSaysDone.map((a) => [a.id, a.lastCheck]).sort(), [["map", "manual"], ["thin", "confirmed"]]);
  assert.deepEqual(memory.ownerSaysDoesNotApply.actions, [{ id: "links", title: "Qualify <paid> links", reason: "These are our own partner sites." }]);
  assert.deepEqual(memory.ownerSaysDoesNotApply.pages, [{ page: "fix.test/aside", reason: null }]);
  assert.deepEqual(memory.scoreHistory.map((h) => h.score), [66, 41]);
  assert.equal(ownerPageNotes(memory).get("fix.test/aside"), "The owner says this page is fine as it is.");
  await setMark(await fixSite(), { kind: "action", ref: "links", status: null });

  // Both prompts carry it; the page review carries the owner's note on the page they set aside.
  const { synthesize, judgePages } = await import("../src/lib/deep/analyze");
  const { page: aside } = await fetchPage(at("/aside"), "https://fix.test");
  const { page: other } = await fetchPage(at("/other"), "https://fix.test");
  const bodies: string[] = [];
  const before = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = input instanceof Request ? await input.clone().text() : String(init?.body);
    const { model, messages } = JSON.parse(body) as { model: string; messages: { content: string }[] };
    bodies.push(messages[0].content);
    const out = messages[0].content.startsWith("<pages>") ? { pages: [] } : messages[0].content.includes("<previousPlan>") || bodies.length % 2 === 0 ? { actions: [] } : { signals: [], summary: "Fine.", trafficDiagnosis: null };
    return Response.json({
      id: "msg", type: "message", role: "assistant", model, stop_reason: "end_turn", stop_sequence: null,
      content: [{ type: "text", text: JSON.stringify(out) }],
      usage: { input_tokens: 10, output_tokens: 10 },
    });
  }) as typeof fetch;
  try {
    await synthesize({} as never, new Set(), [], memory).catch(() => null);
    assert.ok(bodies.length >= 1 && bodies.every((b) => b.includes("<siteMemory>") && b.includes("partner sites")), "memory in every synthesis prompt");
    bodies.length = 0;
    await synthesize({} as never, new Set(), [], null).catch(() => null);
    assert.ok(bodies.every((b) => !b.includes("<siteMemory>")), "no memory for a one-off report");
    bodies.length = 0;
    await judgePages(aside!, [aside!, other!], new Map([["fix.test/aside", "Contact page, short on purpose."]]));
    const sentPages = JSON.parse(bodies[0].split("<pages>\n")[1].split("\n</pages>")[0]) as { pages: { url: string; ownerNote?: string }[] };
    assert.deepEqual(sentPages.pages.map((p) => p.ownerNote ?? null), ["Contact page, short on purpose.", null]);
  } finally {
    globalThis.fetch = before;
  }
}

// Nothing leaves before an admin sends it; a failed send can be tried again; two clicks send one email.
const sentBefore = emails.length;
const send = () => sendUpdate(fixRef.id, draft.facts, draft.subject, draft.body, "admin@example.com");
brevoDown = true;
await assert.rejects(send(), UpdateError);
brevoDown = false;
assert.equal((await sentUpdates(fixRef.id)).length, 0);
const sends = await Promise.allSettled([send(), send()]);
assert.equal(sends.filter((x) => x.status === "fulfilled").length, 1);
assert.deepEqual(emails.slice(sentBefore), ["fix.test: 1 fix confirmed"]);
assert.equal(await draftNow(), null, "already told");
await fixRef.update({ status: "paused" });
await assert.rejects(checkAction(fixRef.id, "thin"), CheckError);
await assert.rejects(sendUpdate(fixRef.id, { ...draft.facts, n: 2 }, "s", "b", "admin@example.com"), UpdateError);

// After sign-in, only our own Monitoring pages are accepted as a destination.
const { safeNext } = await import("../src/lib/account/session");
assert.equal(safeNext("/monitor?site=abc"), "/monitor?site=abc");
assert.equal(safeNext("/monitor?add=1"), "/monitor?add=1");
assert.equal(safeNext("/monitoring/subscribe"), "/monitoring/subscribe");
for (const bad of ["/monitor.evil.com", "//evil.com", "/monitor/../admin", "https://evil.com/monitor"]) assert.equal(safeNext(bad), null);

// The pitch after a Deep Report bought on the site: offer while it lasts, never on API or follow-up reports.
const { monitoringUpsellFor } = await import("../src/lib/monitoring/upsell");
const { sendDeepReady } = await import("../src/lib/deep/emails");
const paid = (daysAgo: number) => Timestamp.fromMillis(Date.now() - daysAgo * 86_400_000);
const fresh = monitoringUpsellFor("deep-upsell-0000001", { domain: "u.test", source: "site", maxPages: 500, paidAt: paid(1) } as never)!;
assert.equal(fresh.percentOff, 40);
assert.equal(fresh.firstMonthCents, 2340);
assert.equal(fresh.subscribePath, "/monitoring/subscribe?plan=solo&deep=deep-upsell-0000001");
assert.equal(fresh.learnPath, "/monitoring?deep=deep-upsell-0000001");
const late = monitoringUpsellFor("deep-upsell-0000001", { domain: "u.test", source: "site", paidAt: paid(6) } as never)!;
assert.equal(late.percentOff, 0);
assert.equal(late.subscribePath, "/monitoring/subscribe?plan=solo");
const used = monitoringUpsellFor("d", { domain: "u.test", paidAt: paid(1), monitoringOfferUsedAt: paid(0), monitoringSubscriptionId: "sub_1" } as never)!;
assert.equal(used.percentOff, 0);
assert.equal(used.subscribed, true);
assert.equal(monitoringUpsellFor("d", { domain: "u.test", maxPages: 2500, paidAt: paid(1) } as never)!.plan.id, "xl");
for (const r of [{ source: "api" }, { source: "monitoring" }, { siteId: "s" }, { test: true }]) {
  assert.equal(monitoringUpsellFor("d", { domain: "u.test", paidAt: paid(1), ...r } as never), null);
}
const readySent = emails.length;
await sendDeepReady("buyer@u.test", "deep-upsell-0000001", "u.test", 50, "moderate", true, fresh);
assert.equal(emails.length, readySent + 1);
const readyHtml = lastHtml();
assert.match(readyHtml, /\$23\.40/);
assert.match(readyHtml, /monitoring\/subscribe\?plan=solo&deep=deep-upsell-0000001/);
assert.doesNotMatch(readyHtml, /every \d|daily|weekly|guarantee/i, "no frequency or guarantee in public copy");

// Automatic checks: off by default; then new ticks first, rechecks after the delay, never a confirmed fix,
// never past a site's monthly budget, and one run at a time.
{
  const auto = await import("../src/lib/monitoring/auto-checks");
  const { monthSpendUsd } = await import("../src/lib/monitoring/spend");
  assert.deepEqual(await auto.runDueChecks(), { ran: false, reason: "off" });
  process.env.MONITORING_AUTO_CHECKS = "true";
  process.env.MONITORING_RECHECK_HOURS = "48";
  process.env.MONITORING_SITE_BUDGET_USD = "15";
  const a = (p: string) => `https://auto.test${p}`;
  for (const p of ["/a1", "/a2", "/b1"]) livePages.set(a(p), () => html(p, 50));
  livePages.set(a("/robots.txt"), () => new Response("User-agent: *\nAllow: /"));
  const rep = deeps.doc("autoReportStart01");
  await rep.set({
    domain: "auto.test",
    inputUrl: a("/"),
    origin: "https://auto.test",
    status: "done",
    createdAt: Timestamp.now(),
    finishedAt: Timestamp.now(),
    analysis: { riskScore: 60, riskLevel: "high", scoreVersion: 2, actions: [planned("ta", "Fix A pages", [a("/a1"), a("/a2")]), planned("tb", "Fix B page", [a("/b1")])] },
  });
  for (const [index, p] of ["/a1", "/a2", "/b1"].entries()) {
    const { page } = await fetchPage(a(p), "https://auto.test");
    await rep.collection("pages").doc(String(index)).set({ ...page, index, verdict: { url: a(p), quality: "weak", signals: [], note: "Thin." } });
  }
  const autoRef = store.sitesCol().doc("autoSite000001");
  await autoRef.set({ subscriptionId: "sub_auto", email: "auto@example.com", domain: "auto.test", maxPages: 500, status: "active", startDeepId: rep.id, addedAt: Timestamp.now() });
  const autoSite = async () => ({ ...((await autoRef.get()).data() as Parameters<typeof setMark>[0]), id: autoRef.id });
  const dueHere = async (now = Date.now()) => (await auto.findDueChecks(now)).due.filter((d) => d.siteId === autoRef.id).map((d) => d.ref);

  assert.deepEqual(await dueHere(), [], "nothing ticked, nothing due");
  await setMark(await autoSite(), { kind: "action", ref: "tb", status: "done" });
  await setMark(await autoSite(), { kind: "action", ref: "ta", status: "done" });
  assert.deepEqual(await dueHere(), ["tb", "ta"], "newly ticked, oldest tick first");
  assert.ok(!(await auto.findDueChecks()).due.some((d) => d.siteId === "fixSite0000001"), "confirmed and page-less actions are left alone");

  // A call while another one holds the lease does nothing.
  const lease = db().collection("monitoringJobs").doc("autoChecks");
  await lease.set({ leaseUntil: Timestamp.fromMillis(Date.now() + 60_000) });
  assert.deepEqual(await auto.runDueChecks(), { ran: false, reason: "busy" });
  await lease.set({ leaseUntil: Timestamp.fromMillis(0) });
  livePages.set(a("/a1"), () => html("/a1", 400));
  const judgedBefore = judged.length;
  const run = await auto.runDueChecks();
  assert.ok(run.ran);
  assert.equal((await lease.get()).get("leaseUntil").toMillis(), 0, "released after the run");
  const mine = (r: typeof run) => (r.ran ? r.checked.filter((c) => c.siteId === autoRef.id).map((c) => [c.ref, c.status]) : []);
  assert.deepEqual(mine(run), [["tb", "not_detected"], ["ta", "partial"]]);
  assert.equal(judged.length, judgedBefore + 1, "only the changed page went to Claude");
  assert.ok(Math.abs((await monthSpendUsd(autoRef.id)) - (1000 * 4 + 100 * 20) / 1e6) < 1e-9, "its cost is counted on the site");
  assert.deepEqual(await dueHere(), [], "just checked");
  assert.deepEqual(await dueHere(Date.now() + 49 * 3_600_000), ["tb", "ta"], "rechecked after the delay, longest wait first");

  // A fix confirmed is not checked again; unticking and ticking again starts over.
  livePages.set(a("/a2"), () => html("/a2", 400));
  const later = await auto.runDueChecks(Date.now() + 49 * 3_600_000);
  assert.ok(later.ran);
  assert.deepEqual(mine(later), [["tb", "not_detected"], ["ta", "confirmed"]]);
  assert.deepEqual(await dueHere(Date.now() + 200 * 3_600_000), ["tb"], "confirmed: left alone");
  await setMark(await autoSite(), { kind: "action", ref: "tb", status: null });
  await setMark(await autoSite(), { kind: "action", ref: "tb", status: "done" });
  assert.deepEqual(await dueHere(), ["tb"], "ticked again: checked again");

  // Over budget: automatic checks wait, the admin button still works.
  process.env.MONITORING_SITE_BUDGET_USD = "0.001";
  const capped = await auto.runDueChecks();
  assert.ok(capped.ran);
  assert.deepEqual(capped.overBudget, ["auto.test"]);
  const alerts = () => emails.filter((e) => e === "Monitoring: auto.test is over its Claude budget").length;
  assert.equal(alerts(), 1, "the team is told");
  await auto.runDueChecks();
  assert.equal(alerts(), 1, "once a month");
  assert.ok(!capped.checked.some((c) => c.siteId === autoRef.id));
  assert.equal((await checkAction(autoRef.id, "tb")).status, "not_detected");
  process.env.MONITORING_SITE_BUDGET_USD = "15";

  // A paused site isn't checked.
  await autoRef.update({ status: "paused" });
  assert.deepEqual(await dueHere(Date.now() + 49 * 3_600_000), []);
  const { POST } = await import("../src/app/api/internal/monitoring-checks/route");
  assert.equal((await POST(new Request("http://x/api/internal/monitoring-checks", { method: "POST" }))).status, 404, "no token, no run");
  const ok = await POST(new Request("http://x/api/internal/monitoring-checks", { method: "POST", headers: { "x-spamlyze-cron": auto.monitoringChecksCronToken() } }));
  assert.equal(ok.status, 200);

  // Update emails on their own: only when something is new, never the same result twice, not too often.
  await autoRef.update({ status: "active" });
  const mailsTo = () => emails.filter((e) => e.startsWith("auto.test"));
  const H = 3_600_000;
  const t0 = Date.now();
  await auto.runDueChecks(t0);
  assert.deepEqual(mailsTo(), [], "off by default");
  process.env.MONITORING_AUTO_EMAILS = "true";
  process.env.MONITORING_EMAIL_MIN_HOURS = "24";
  const first = await auto.runDueChecks(t0);
  assert.ok(first.ran);
  assert.deepEqual(mailsTo(), ["auto.test: 1 fix confirmed"]);
  assert.match(lastHtml(), /Fix A pages/);
  assert.match(lastHtml(), /don&#39;t see the change yet|don't see the change yet/);
  assert.doesNotMatch(lastHtml(), /\b(daily|weekly|monthly|every \w+ (hours?|days?)|guaranteed?)\b(?! that)/i, "no frequency, no promise");
  assert.equal((await sentUpdates(autoRef.id)).at(-1)?.sentBy, "auto");
  await auto.runDueChecks(t0);
  assert.equal(mailsTo().length, 1, "nothing new: no email");
  const again = await auto.runDueChecks(t0 + 49 * H);
  assert.ok(again.ran && again.checked.some((c) => c.siteId === autoRef.id && c.ref === "tb"), "rechecked");
  assert.equal(mailsTo().length, 1, "same result as last told: no email");
  livePages.set(a("/b1"), () => html("/b1", 400));
  await checkAction(autoRef.id, "tb");
  const soon = await auto.runDueChecks(t0 + 1 * H);
  assert.ok(soon.ran && soon.emails.held.some((h) => h.siteId === autoRef.id && h.reason === "previous email too recent"));
  assert.equal(mailsTo().length, 1);
  await auto.runDueChecks(t0 + 25 * H);
  assert.deepEqual(mailsTo(), ["auto.test: 1 fix confirmed", "auto.test: 1 fix confirmed"]);
  assert.match(lastHtml(), /Fix B page/);
  assert.doesNotMatch(lastHtml(), /Fix A pages/, "already told");
  process.env.MONITORING_AUTO_EMAILS = "false";
}

// Follow-ups on their own: why one is due, the limits, and what the dashboard says of each ticked action.
{
  const { followUpDue, startDueFollowUps, findDueFollowUps } = await import("../src/lib/monitoring/auto-follow-ups");
  const { checkViews } = await import("../src/lib/monitoring/check-views");
  const { verificationOf } = await import("../src/lib/monitoring/check-view");
  const D = 86_400_000;
  const now = Date.parse("2027-03-25T12:00:00Z");
  const ts = (daysAgo: number) => Timestamp.fromMillis(now - daysAgo * D);
  const act = (id: string, priority: string) => ({ ...planned(id, id, []), priority });
  const analysis = { riskScore: 50, actions: [act("n1", "now"), act("n2", "now"), ...["l1", "l2", "l3", "l4", "l5"].map((x) => act(x, "later"))] };
  const start = (daysAgo: number) => ({ id: "start", status: "done", analysis, createdAt: ts(daysAgo) });
  const run = (id: string, daysAgo: number, more = {}) => ({ id, siteId: "s", status: "done", analysis, createdAt: ts(daysAgo), ...more });
  const followed = { startDeepId: "start", currentDeepId: null, addedAt: ts(60) };
  type Mk = { ref: string; status?: string; check?: string; daysAgo?: number };
  const why = (history: unknown[], ticks: Mk[] = [], updates: unknown[] = [], s: object = followed) =>
    followUpDue(
      s as never,
      history as never,
      ticks.map((t) => ({ kind: "action", ref: t.ref, status: t.status ?? "done" })) as never,
      new Map(ticks.filter((t) => t.check).map((t) => [t.ref, { ref: t.ref, status: t.check, checkedAt: ts(t.daysAgo ?? 1), confirmedAt: t.check === "confirmed" ? ts(t.daysAgo ?? 1) : null }])) as never,
      updates as never,
      now,
    )?.reason ?? null;
  const ended = (daysAgo: number, kind = "spam") => ({ name: "Some update", kind, status: "done", start: "2027-01-01", end: new Date(now - daysAgo * D).toISOString().slice(0, 10) });

  // Monthly.
  assert.equal(why([start(29)]), null);
  assert.equal(why([start(30)]), "monthly");
  assert.equal(why([start(60), run("u", 12, { analysis: undefined, unchanged: true })]), null, "a run where nothing changed restarts the month");
  assert.equal(why([start(60), run("f", 12, { status: "failed" })]), "monthly", "a failed one doesn't");
  // Updates.
  assert.equal(why([start(20)], [], [ended(3)]), "update");
  assert.equal(why([start(20)], [], [ended(3, "core")]), "update");
  assert.equal(why([start(20)], [], [ended(3, "other")]), null, "Discover updates don't count");
  assert.equal(why([start(20)], [], [{ ...ended(3), status: "rolling", end: null }]), null, "still rolling out");
  assert.equal(why([start(20)], [], [ended(20)]), null, "a report made the day it ended has seen it");
  assert.equal(why([start(20)], [], [ended(10)], { ...followed, addedAt: ts(5) }), null, "ended before the site was followed");
  // Actions.
  const ok = (ref: string, daysAgo = 1) => ({ ref, check: "confirmed", daysAgo });
  assert.equal(why([start(20)], [ok("n1")]), null, "one of two priority actions");
  assert.equal(why([start(20)], [ok("n1"), ok("n2")]), "actions");
  assert.equal(why([start(20)], [ok("n1"), { ref: "n2", status: "not_applicable" }]), "actions");
  assert.equal(why([start(20)], [ok("n1"), { ref: "n2", check: "manual" }]), "actions");
  assert.equal(why([start(20)], [ok("n1"), { ref: "n2", check: "partial" }]), null);
  assert.equal(why([start(20)], [{ ref: "n1", status: "not_applicable" }, { ref: "n2", status: "not_applicable" }, ok("l1")]), null, "no priority fix confirmed");
  assert.equal(why([start(20)], ["l1", "l2", "l3", "l4"].map((r) => ok(r))), null);
  assert.equal(why([start(20)], ["l1", "l2", "l3", "l4", "l5"].map((r) => ok(r))), "actions");
  assert.equal(why([start(25), run("r", 12)], [ok("n1", 15), ok("n2", 15)], [], { ...followed, currentDeepId: "r" }), null, "already in the last analysis");
  // Limits.
  assert.equal(why([start(60), run("r", 9)], [], [ended(1)]), null, "too close to the previous run");
  assert.equal(why([start(60), run("r", 9, { status: "failed" })], [], [ended(1)]), null, "failed runs count too");
  assert.equal(why([start(60), run("r", 11)], [], [ended(1)]), "update");
  assert.equal(why([start(60), run("a", 11), run("b", 17), run("c", 23)], [], [ended(1)]), null, "three this month already");
  assert.equal(why([start(60), run("r", 11, { status: "running" })], [], [ended(1)]), null, "one is running");
  assert.equal(why([{ ...start(60), status: "running" }]), null, "no finished report yet");

  // The scheduled call: off by default, waits for the checks, respects the budget, starts one report.
  const autoRef = store.sitesCol().doc("autoSite000001");
  await deeps.doc("autoReportStart01").update({ createdAt: Timestamp.fromMillis(Date.now() - 31 * D) });
  const only = async () => (await findDueFollowUps()).due.filter((d) => d.siteId === autoRef.id).map((d) => d.reason);
  assert.equal((await only()).length, 1);
  assert.deepEqual(await startDueFollowUps(new Set()), { started: [], held: [] }, "off by default");
  process.env.MONITORING_AUTO_FOLLOW_UPS = "true";
  const waits = await startDueFollowUps(new Set([autoRef.id]));
  assert.ok(waits.held.some((h) => h.siteId === autoRef.id && h.reason === "checks still to run"));
  process.env.MONITORING_SITE_BUDGET_USD = "0.5";
  assert.ok((await startDueFollowUps(new Set())).held.some((h) => h.siteId === autoRef.id && h.reason === "over budget"));
  process.env.MONITORING_SITE_BUDGET_USD = "15";
  const go = await startDueFollowUps(new Set());
  const mine = go.started.find((x) => x.siteId === autoRef.id)!;
  assert.ok(mine);
  const doc = (await deeps.doc(mine.deepId).get()).data()!;
  assert.equal(doc.status, "running");
  assert.equal(doc.followUp.reason, mine.reason);
  assert.deepEqual(await only(), [], "not twice");
  process.env.MONITORING_AUTO_FOLLOW_UPS = "false";

  // Dashboard: an action ticked before a follow-up that still lists it isn't "verified" any more.
  const tick = (daysAgo: number) => [{ kind: "action", ref: "n1", status: "done", markedAt: ts(daysAgo) }] as never;
  const checked = (status: string, daysAgo: number) =>
    new Map([["n1", { ref: "n1", status, checkedAt: ts(daysAgo), totalPages: 2, pages: [{ url: "https://x.test/a", result: "fixed" }, { url: "https://x.test/b", result: status === "confirmed" ? "fixed" : "unchanged" }] }]]) as never;
  const say = (views: ReturnType<typeof checkViews>, verifying = true) => verificationOf(["https://x.test/a"], {}, views.n1, verifying);
  assert.equal(say(checkViews(tick(3), new Map(), start(20) as never))?.label, "Queued for verification");
  assert.equal(say(checkViews(tick(3), new Map(), start(20) as never), false), null, "never queued when checks are off");
  assert.equal(say(checkViews(tick(3), checked("confirmed", 2), start(20) as never))?.label, "Verified");
  assert.match(say(checkViews(tick(3), checked("partial", 2), start(20) as never))!.detail, /Fixed on 1 of 2 pages\. Not confirmed yet: \/b\./);
  assert.equal(say(checkViews(tick(3), checked("not_detected", 2), start(20) as never))?.label, "Still there");
  assert.equal(say(checkViews(tick(3), checked("unreachable", 2), start(20) as never))?.label, "Queued for verification");
  assert.equal(say(checkViews(tick(15), checked("confirmed", 14), run("r", 10) as never))?.label, "Still there", "found again by the follow-up");
  assert.equal(say(checkViews(tick(15), checked("confirmed", 14), start(10) as never))?.label, "Verified", "only follow-ups say so");
  assert.equal(verificationOf([], {}, undefined, true)?.state, "no_page");
  assert.equal(verificationOf(["https://x.test/a"], { "https://x.test/a": { status: "not_applicable", reason: null } }, undefined, true)?.state, "no_page");

  const { welcomeHtml } = await import("../src/lib/monitoring/welcome-email");
  for (const h of [welcomeHtml({ name: "Monitoring", sites: 1 }, "shop.test"), welcomeHtml({ name: "Monitoring 3 sites", sites: 3 }, null)]) {
    assert.doesNotMatch(h, /\b(daily|weekly|monthly|every \w+ (hours?|days?)|guaranteed?)\b(?! that)/i, "no frequency, no promise");
  }
  assert.match(welcomeHtml({ name: "Monitoring", sites: 1 }, "shop.test"), /Your Deep Report of shop\.test is loaded/);
}

console.log("monitoring: all tests passed");
process.exit(0);
