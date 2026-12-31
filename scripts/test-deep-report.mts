// End-to-end test of the Deep Report job against the Firestore emulator, with a fake
// website and a fake Claude API. Run:
//   npx firebase-tools emulators:start --only firestore --project demo-spamlyze   (port 8080 by default)
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npm run test:deep
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.log("skipped: set FIRESTORE_EMULATOR_HOST to run the Deep Report test");
  process.exit(0);
}
process.env.GOOGLE_CLOUD_PROJECT ??= "demo-spamlyze";
// Start from an empty database: daily stats checked below would otherwise add up across runs.
await fetch(
  `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${process.env.GOOGLE_CLOUD_PROJECT}/databases/(default)/documents`,
  { method: "DELETE" },
);
process.env.ANTHROPIC_API_KEY ??= "test-key";
process.env.BREVO_API_KEY = "test-brevo";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(dns as any).lookup = async () => [{ address: "93.184.215.14", family: 4 }];
syncBuiltinESMExports();

const html = (title: string, words: number, extra = "") =>
  `<html lang="en"><head><title>${title}</title></head><body><main><h1>${title}</h1><p>${Array.from({ length: words }, (_, i) => `w${i % 40}`).join(" ")}</p>${extra}</main></body></html>`;
const sitemap = [
  ...Array.from({ length: 50 }, (_, i) => `https://shop.test/guides/guide-${i}`),
  ...Array.from({ length: 20 }, (_, i) => `https://shop.test/coupons/code-${i}`),
];

const claudeCalls: string[] = [];
let lastPlanInput = "";
let lastOverviewInput = "";
/** What the fake overview says about a traffic drop. */
let diagnosis: unknown = null;
let matchFails = false;
let noCredits = false;
// Overview calls that stop with schema_enforcement_failed (Opus 5.6) before a good answer comes back.
let schemaFailsLeft = 0;
const claudeModels: string[] = [];
function claudeReply(body: { model: string; system: string; messages: { content: string }[] }) {
  const input = body.messages[0].content;
  claudeModels.push(body.model);
  if (noCredits) {
    claudeCalls.push("refused");
    return Response.json(
      { type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } },
      { status: 400 },
    );
  }
  let out: unknown;
  if (body.system.includes("Match every flagged page")) {
    claudeCalls.push("match");
    if (matchFails) return Response.json({ type: "error", error: { type: "invalid_request_error", message: "no" } }, { status: 400 });
    const pages = JSON.parse(input.match(/<pages>\n([\s\S]*)\n<\/pages>/)![1]) as { page: number; url: string }[];
    // code-2 fits no action, code-4 gets a number that isn't in the plan, code-5 is forgotten.
    out = {
      matches: pages
        .filter((p) => !p.url.endsWith("code-5"))
        .map((p) => ({ page: p.page, action: p.url.endsWith("code-2") ? 0 : p.url.endsWith("code-4") ? 9 : 1 })),
    };
  } else if (body.system.includes("one by one")) {
    claudeCalls.push("judge");
    const urls = [...input.matchAll(/"url": "([^"]+)"/g)].map((m) => m[1]).slice(1); // skip the homepage
    out = {
      pages: urls.map((url) =>
        url.includes("coupons")
          ? { url, quality: "spammy", signals: ["site_reputation_abuse"], note: "Coupon page unrelated to the site." }
          : { url, quality: "good", signals: [], note: "Useful guide." },
      ),
    };
  } else if (body.system.includes("action plan")) {
    claudeCalls.push("plan");
    lastPlanInput = input;
    out = {
      actions: [
        {
          title: "Remove the coupon section",
          priority: "now",
          effort: "low",
          signal: "site_reputation_abuse",
          why: "20 coupon pages are unrelated to the site.",
          steps: ["Noindex /coupons/", "Remove the links from the menu"],
          // Continues the earlier plan when there is one, like the prompt asks.
          previousId: input.match(/<previousPlan>[\s\S]*?"id": "([^"]+)"/)?.[1] ?? null,
          affectedPattern: "/coupons/*",
          affectedUrls: ["https://shop.test/coupons/code-1", "https://invented.example/x"],
        },
      ],
    };
  } else {
    if (schemaFailsLeft > 0) {
      schemaFailsLeft--;
      claudeCalls.push("overview-schema-failed");
      return Response.json({
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: body.model,
        content: [{ type: "text", text: '{"riskScore": 14' }], // cut off: must not be parsed
        stop_reason: "schema_enforcement_failed",
        stop_sequence: null,
        usage: { input_tokens: 1000, output_tokens: 50 },
      });
    }
    claudeCalls.push("overview");
    lastOverviewInput = input;
    out = {
      riskScore: 140,
      riskLevel: "high",
      summary: "Coupon section.",
      trafficDiagnosis: diagnosis,
      signals: [{ id: "site_reputation_abuse", level: "high", score: 80, finding: "20 coupon pages.", exampleUrls: [] }],
    };
  }
  return Response.json({
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: [{ type: "text", text: JSON.stringify(out) }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 1000, output_tokens: 100 },
  });
}

const emails: { to: string; subject: string; html: string }[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : input.toString();
  if (url === "https://api.brevo.com/v3/smtp/email") {
    const b = JSON.parse(String(init?.body));
    emails.push({ to: b.to[0].email, subject: b.subject, html: b.htmlContent });
    return Response.json({ messageId: "x" }, { status: 201 });
  }
  if (url.startsWith("https://api.anthropic.com/")) {
    const body = input instanceof Request ? await input.text() : String(init?.body);
    return claudeReply(JSON.parse(body));
  }
  const htmlHeaders = { headers: { "content-type": "text/html" } };
  if (url === "https://shop.test/") return new Response(html("Garden guides", 600), htmlHeaders);
  if (url === "https://shop.test/robots.txt") return new Response("User-agent: *\nSitemap: https://shop.test/sitemap.xml\n");
  if (url === "https://shop.test/sitemap.xml")
    return new Response(`<urlset>${sitemap.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>`);
  if (url.includes("/guides/")) return new Response(html("Guide", 900), htmlHeaders);
  if (url.includes("/old/")) return new Response(html("Old page", 60), htmlHeaders);
  if (url.includes("/coupons/")) return new Response(html("Coupon code", 80, '<a href="https://aff.example/x" rel="sponsored">deal</a>'), htmlHeaders);
  if (url === "https://down.test/") return new Response("oops", { status: 500 });
  // A site behind a firewall that lets the homepage and a few static pages through and challenges the rest.
  if (url.startsWith("https://fw.test/")) {
    const path = new URL(url).pathname;
    const challenge = () =>
      new Response("<html><title>Vercel Security Checkpoint</title></html>", {
        status: 429,
        headers: { "content-type": "text/html", "x-vercel-mitigated": "challenge" },
      });
    if (path === "/")
      return new Response(
        html("School finder", 800, Array.from({ length: 40 }, (_, i) => `<a href="/schools/s-${i}">s</a>`).join("") + '<a href="/about">a</a><a href="https://www.fw.test/contact">c</a>'),
        htmlHeaders,
      );
    if (path === "/robots.txt") return new Response("User-agent: *\nAllow: /\nSitemap: https://fw.test/sitemap.xml\n");
    if (path === "/sitemap.xml") return new Response("<sitemapindex><sitemap><loc>https://fw.test/sitemap/schools.xml</loc></sitemap></sitemapindex>");
    if (path === "/about" || path === "/contact") return new Response(html("About", 300), htmlHeaders);
    return challenge();
  }
  // A big site: 3,000 pages in its sitemap, more than the XL tier reviews.
  if (url === "https://big.test/") return new Response(html("Big shop", 600), htmlHeaders);
  if (url === "https://big.test/robots.txt") return new Response("User-agent: *\nSitemap: https://big.test/sitemap.xml\n");
  if (url === "https://big.test/sitemap.xml")
    return new Response(`<urlset>${Array.from({ length: 3000 }, (_, i) => `<url><loc>https://big.test/p/${i}</loc></url>`).join("")}</urlset>`);
  if (url.startsWith("https://big.test/p/")) return new Response(html("Product", 400), htmlHeaders);
  // Paid, then its robots.txt blocks every crawler.
  if (url === "https://closed.test/") return new Response(html("Closed", 500), htmlHeaders);
  if (url === "https://closed.test/robots.txt") return new Response("User-agent: *\nDisallow: /\n");
  // www/apex mix: the site answers on the apex, its sitemap lists www URLs.
  if (url === "https://apex.test/") return new Response(html("Apex", 500), htmlHeaders);
  if (url === "https://apex.test/robots.txt") return new Response("User-agent: *\nSitemap: https://apex.test/sitemap.xml\n");
  if (url === "https://apex.test/sitemap.xml")
    return new Response(`<urlset>${Array.from({ length: 12 }, (_, i) => `<url><loc>https://www.apex.test/p-${i}</loc></url>`).join("")}</urlset>`);
  return new Response("not found", { status: 404 });
}) as typeof fetch;

const { attachSearchConsole, createDeepReport, getDeepPages, getDeepReport, runStep } = await import("../src/lib/deep/job");
const { db } = await import("../src/lib/firebase-admin");

async function startPaid(url: string, plan: Parameters<typeof createDeepReport>[1] = {}) {
  const id = await createDeepReport(new URL(url), plan);
  assert.equal((await getDeepReport(id))!.status, "awaiting_payment");
  // Steps do nothing until the payment is confirmed.
  assert.equal((await runStep(id))!.phase, "discover");
  await db().collection("deepReports").doc(id).update({ status: "running", email: "buyer@example.com" }); // what confirmPayment does
  return id;
}

// Full run
const id = await startPaid("https://shop.test/");

// Two concurrent steps: the lease lets only one of them work.
await Promise.all([runStep(id), runStep(id)]);
let r = (await getDeepReport(id))!;
assert.equal(r.phase, "crawl", "discover ran once");
assert.equal(r.urls!.length, 71);

for (let i = 0; i < 30 && r.status === "running"; i++) r = (await runStep(id))!;
assert.equal(r.status, "done", `ended in ${r.status}: ${r.error}`);
assert.equal(r.pagesCrawled, 71);
assert.equal(r.pagesAnalyzed, 71);
assert.equal(claudeCalls.filter((c) => c === "judge").length, 5, "71 pages in batches of 15");
assert.equal(r.analysis!.riskScore, 80, "overall score comes from the worst signal, not the model's own number");
assert.equal(r.analysis!.riskLevel, "high");
assert.equal(r.analysis!.signals.length, 5, "one entry per signal");
assert.deepEqual(r.analysis!.actions[0].affectedUrls, ["https://shop.test/coupons/code-1"], "invented URLs dropped");
const firstActionId = r.analysis!.actions[0].id;
assert.match(firstActionId!, /^[0-9a-f]{12}$/, "a new action gets an id");
assert.ok(!("previousId" in r.analysis!.actions[0]), "the model's own field isn't stored");
assert.ok(r.usage!.input > 0);

const buyerEmails = () => emails.filter((e) => e.to === "buyer@example.com");
assert.equal(buyerEmails().length, 1, "one 'ready' email");
assert.match(emails[0].subject, /ready/);
assert.ok(emails[0].html.includes(`/deep/${id}`), "email links to the report");
if (process.env.EMAIL_PREVIEW) (await import("node:fs")).writeFileSync(process.env.EMAIL_PREVIEW, emails[0].html);

const pages = await getDeepPages(id);
assert.equal(pages.length, 71);
assert.equal(pages.filter((p) => p.verdict?.quality === "spammy").length, 20);
assert.ok(r.metrics!.sponsoredOrNofollowShare > 0);

// Flagged pages are matched to the action that fixes them, the others are left alone.
const matchedIn = async (reportId: string) => (await getDeepPages(reportId)).filter((p) => p.actionId);
assert.equal(claudeCalls.filter((c) => c === "match").length, 1, "20 flagged pages in one call");
const matched = await matchedIn(id);
assert.equal(matched.length, 17, "no match, an unknown action and a forgotten page stay unmatched");
assert.ok(matched.every((p) => p.url.includes("/coupons/") && p.actionId === firstActionId));
assert.equal(r.matchCursor, undefined);

// A site that's down fails cleanly, with a user-facing reason.
const down = await startPaid("https://down.test/");
const d = (await runStep(down))!;
assert.equal(d.status, "failed");
assert.match(d.error!, /HTTP 500/);
assert.equal(buyerEmails().length, 1, "no 'ready' email for a failed report");
assert.ok(
  emails.some((e) => e.to === "hello@spamlyze.com" && e.subject.includes("failed: down.test")),
  "the team is told about failed reports",
);

// Daily stats
const { lastDays, apiCostUsd } = await import("../src/lib/stats");
const [day] = await lastDays(1);
assert.equal(day.deepDone, 1);
assert.equal(day.deepFailed, 1);
assert.equal(day.opusInputTokens, 8000, "token usage counted per call");
assert.ok(apiCostUsd(day) > 0);

// Search Console connected after the report was delivered: the losing pages are added,
// reviewed, and the plan is rewritten with them, without a second email.
const gscData = {
  property: "sc-domain:shop.test",
  importedAt: new Date().toISOString(),
  daily: [],
  updates: [],
  losers: { update: "March 2024 spam update", pages: [] },
  lostPages: 8,
};
const losses = [
  { url: "https://www.shop.test/coupons/code-3/", before: 120, after: 15 }, // already crawled (www + slash)
  ...Array.from({ length: 6 }, (_, i) => ({ url: `https://shop.test/old/page-${i}`, before: 50 - i, after: 5 })),
  { url: "https://other.test/x", before: 40, after: 0 }, // another site: ignored
];
await attachSearchConsole(id, gscData, losses);
r = (await getDeepReport(id))!;
assert.equal(r.status, "running", "a delivered report is reopened");
for (let i = 0; i < 30 && r.status === "running"; i++) r = (await runStep(id))!;
assert.equal(r.status, "done", `update ended in ${r.status}: ${r.error}`);
assert.equal(r.urls!.length, 77, "6 missing losing pages added");
assert.equal(r.pagesCrawled, 77);
assert.equal(r.pagesAnalyzed, 77, "only the new pages are reviewed again");
assert.equal(r.gscMerged, true);
assert.ok(lastPlanInput.includes('"searchConsole"'), "the plan sees Search Console data");
assert.ok(lastPlanInput.includes("coupons/code-3") && lastPlanInput.includes('"before": 120'), "losses joined with verdicts");
assert.equal(r.analysis!.actions[0].id, firstActionId, "an action keeps its id when the plan is rewritten");
assert.equal(buyerEmails().length, 1, "no second 'ready' email");

// A refresh only updates the figures.
await attachSearchConsole(id, { ...gscData, lostPages: 9 }, losses);
r = (await getDeepReport(id))!;
assert.equal(r.status, "done");
assert.equal(r.gsc!.lostPages, 9);

// Clicks fell outside any Google update: the model is told, and its diagnosis goes in the report.
{
  const level = (from: string, to: string, clicks: number) => ({ from, to, clicks, impressions: clicks * 40, ctr: 0.025, position: 9 });
  const trafficDrop = {
    kind: "drop" as const, start: "2026-07-20", change: -0.45, strength: "clear" as const, gradual: false,
    before: level("2026-06-22", "2026-07-19", 200), after: level("2026-07-20", "2026-08-16", 110),
    now: { level: level("2026-11-01", "2026-11-28", 105), change: -0.475 },
    fell: "visibility" as const, updates: [], yearAgo: null, seasonal: false, impressionsUnreliable: false, lostPages: 7,
    topLosingPages: [], topLosingQueries: [{ query: "coupon shop", clicksBefore: 40, clicksAfter: 4, changePct: -90, positionBefore: 3, positionAfter: 12 }],
  };
  const cause = { cause: "Pages dropped from the index", likelihood: "possible", evidence: "Impressions halved.", check: "Open the Page indexing report." };
  const run = async (drop: unknown) => {
    const dropId = await startPaid("https://shop.test/");
    await attachSearchConsole(dropId, { ...gscData, losers: null, lostPages: 0, trafficDrop: drop as never }, losses.slice(0, 3));
    let x = (await getDeepReport(dropId))!;
    for (let i = 0; i < 40 && x.status === "running"; i++) x = (await runStep(dropId))!;
    assert.equal(x.status, "done");
    return x;
  };
  diagnosis = { causes: [cause], outlook: "encouraging", outlookWhy: "It could be a technical fault." };
  let x = await run(trafficDrop);
  assert.ok(lastOverviewInput.includes('"updatesAtThatTime": []') && lastOverviewInput.includes("coupon shop"));
  assert.ok(lastPlanInput.includes('"stillDown": true'));
  assert.equal(x.analysis!.trafficDiagnosis!.causes.length, 1);
  assert.equal(x.analysis!.trafficDiagnosis!.outlook, "uncertain", "no likely cause: nothing to be encouraging about");
  diagnosis = { causes: [{ ...cause, likelihood: "likely" }], outlook: "encouraging", outlookWhy: "It could be a technical fault." };
  x = await run(trafficDrop);
  assert.equal(x.analysis!.trafficDiagnosis!.outlook, "encouraging");
  // Back to its earlier level: whatever the model says, there is nothing to explain.
  x = await run({ ...trafficDrop, now: { ...trafficDrop.now, change: 0.02 } });
  assert.equal(x.analysis!.trafficDiagnosis, undefined);
  diagnosis = null;
}

// Connected while the pages are being matched: the plan is rewritten first, then they are matched again.
const midMatch = await startPaid("https://shop.test/");
do r = (await runStep(midMatch))!;
while (r.status === "running" && r.matchCursor === undefined);
assert.equal(r.phase, "synthesize");
const plansBefore = claudeCalls.filter((c) => c === "plan").length;
await attachSearchConsole(midMatch, gscData, losses.slice(0, 1));
for (let i = 0; i < 10 && r.status === "running"; i++) r = (await runStep(midMatch))!;
assert.equal(r.status, "done");
assert.equal(claudeCalls.filter((c) => c === "plan").length - plansBefore, 1, "the plan takes the new data into account");
assert.equal((await matchedIn(midMatch)).length, 17);

// Matching fails: the report is delivered all the same, without a refund or a retry.
matchFails = true;
const readyBefore = buyerEmails().length;
const unmatched = await startPaid("https://shop.test/");
for (let i = 0, s = "running"; i < 30 && s === "running"; i++) s = (r = (await runStep(unmatched))!).status;
assert.equal(r.status, "done", `ended in ${r.status}: ${r.error}`);
assert.equal((await matchedIn(unmatched)).length, 0);
assert.equal(buyerEmails().length - readyBefore, 1, "the 'ready' email still goes out");
matchFails = false;

// Opus 5.6 can stop with schema_enforcement_failed: the call is sent again once on the fallback model
// (Opus 5.5) and the report is delivered without a failed step.
const { DEEP_MODEL, DEEP_FALLBACK_MODEL } = await import("../src/lib/deep/analyze");
assert.equal(DEEP_MODEL(), "claude-opus-5-6", "Deep Reports run on Opus 5.6 by default");
assert.equal(DEEP_FALLBACK_MODEL(), "claude-opus-5-5");
schemaFailsLeft = 1;
const schemaRetry = await startPaid("https://shop.test/");
r = (await getDeepReport(schemaRetry))!;
for (let i = 0; i < 30 && r.status === "running"; i++) {
  r = (await runStep(schemaRetry))!;
  assert.notEqual(r.status, "failed", `ended in ${r.status}: ${r.error}`);
  assert.equal(r.failures ?? 0, 0, "no failed step");
}
assert.equal(r.status, "done");
const failedAt = claudeCalls.lastIndexOf("overview-schema-failed");
assert.ok(failedAt >= 0, "the failed answer was seen");
assert.equal(claudeModels[failedAt], "claude-opus-5-6");
assert.equal(claudeCalls.lastIndexOf("overview") > failedAt, true, "the overview was asked again");
assert.equal(claudeModels[claudeCalls.lastIndexOf("overview")], "claude-opus-5-5", "…on the fallback model");
assert.equal(r.analysis!.riskScore, 80, "the cut-off answer was not used");
assert.ok(r.usage!.input >= 1000, "the failed attempt's tokens are counted too");

// Both attempts fail: the step fails like any other and the next one succeeds.
schemaFailsLeft = 2;
const schemaTwice = await startPaid("https://shop.test/");
let sawRetry = false;
r = (await getDeepReport(schemaTwice))!;
for (let i = 0; i < 30 && r.status === "running"; i++) {
  r = (await runStep(schemaTwice))!;
  if (r.error === "A step failed. Retrying…") sawRetry = true;
}
assert.equal(r.status, "done", `ended in ${r.status}: ${r.error}`);
assert.ok(sawRetry, "the step was retried");
assert.equal(schemaFailsLeft, 0);

// Many flagged pages: 240 per step, in calls of 60.
const many = await createDeepReport(new URL("https://shop.test/"));
const manyRef = db().collection("deepReports").doc(many);
await manyRef.update({ status: "running", phase: "synthesize", matchCursor: 0, analysis: (await getDeepReport(id))!.analysis });
const thin = db().batch();
for (let index = 0; index < 250; index++) {
  const verdict = { url: `https://shop.test/t/${index}`, quality: "weak", signals: [], note: "Thin." };
  thin.set(manyRef.collection("pages").doc(String(index)), { index, url: verdict.url, wordCount: 50, verdict });
}
await thin.commit();
const matchesBefore = claudeCalls.filter((c) => c === "match").length;
r = (await runStep(many))!;
assert.equal(r.status, "running");
assert.equal(r.matchCursor, 240);
r = (await runStep(many))!;
assert.equal(r.status, "done");
assert.equal(claudeCalls.filter((c) => c === "match").length - matchesBefore, 5);
assert.equal((await matchedIn(many)).length, 250);

// Connected before the job starts: losing pages are crawled first.
const early = await startPaid("https://shop.test/");
await attachSearchConsole(early, gscData, losses);
r = (await runStep(early))!; // folds in (nothing crawled yet)
assert.equal(r.gscPending, false);
r = (await runStep(early))!; // discover
assert.deepEqual(
  r.urls!.slice(1, 8),
  losses.slice(0, 7).map((l) => l.url),
  "losing pages right after the homepage",
);
assert.equal(r.urls!.length, 77);

// Brand, suspicious queries and the pages Google showed: compared with the sitemap at the end.
{
  const signals = {
    recent: { from: "2026-09-01", to: "2026-11-29" },
    brand: null,
    suspicious: { queries: 1, pages: 1, impressions: 500, shareOfImpressions: 0.01, rows: [{ query: "casino bonus", url: "https://shop.test/x/casino", clicks: 1, impressions: 500 }] },
    pagesWithImpressions: 3,
    pagesCapped: false,
  };
  const shown: [string, number, number][] = [
    ["shop.test/guides/guide-0", 10, 300],
    ["shop.test/guides/guide-1", 5, 200],
    ["shop.test/x/casino", 1, 500],
  ];
  const withSignals = await startPaid("https://shop.test/");
  await attachSearchConsole(withSignals, { ...gscData, signals }, losses, shown);
  for (let i = 0; i < 40 && r.status !== "done"; i++) r = (await runStep(withSignals))!;
  r = (await getDeepReport(withSignals))!;
  assert.equal(r.status, "done", `ended in ${r.status}: ${r.error}`);
  const c = r.indexCoverage!;
  assert.equal(c.sitemapPages, 70);
  assert.equal(c.withoutImpressions, 68);
  assert.equal(c.outsideSitemap, 1);
  assert.equal(c.topOutside[0].url, "https://shop.test/x/casino");
  assert.deepEqual(c.sections[0], { section: "/guides", pages: 50, withoutImpressions: 48 });
  assert.ok(lastPlanInput.includes('"indexCoverage"') && lastPlanInput.includes("casino bonus"), "the plan sees the new signals");
  // Connected after delivery with no losing page: the plan is still rewritten with the new signals, once,
  // without crawling or reviewing anything again and without a second email.
  const late = await startPaid("https://shop.test/");
  r = (await getDeepReport(late))!;
  for (let i = 0; i < 40 && r.status === "running"; i++) r = (await runStep(late))!;
  assert.equal(r.status, "done", `ended in ${r.status}: ${r.error}`);
  assert.equal(r.indexCoverage, undefined);
  const count = (kind: string) => claudeCalls.filter((c) => c === kind).length;
  const before = { plan: count("plan"), judge: count("judge"), emails: buyerEmails().length };
  const lateData = { ...gscData, losers: null, lostPages: 0, signals };
  await attachSearchConsole(late, lateData, [], shown);
  r = (await getDeepReport(late))!;
  assert.equal(r.status, "running", "reopened without any losing page");
  for (let i = 0; i < 10 && r.status === "running"; i++) r = (await runStep(late))!;
  assert.equal(r.status, "done", `update ended in ${r.status}: ${r.error}`);
  assert.equal(r.indexCoverage!.withoutImpressions, 68);
  assert.ok(lastPlanInput.includes("casino bonus"), "the rewritten plan sees the suspicious queries");
  assert.equal(count("plan") - before.plan, 1);
  assert.equal(count("judge"), before.judge, "no page is reviewed again");
  assert.equal(r.pagesCrawled, 71);
  assert.equal(buyerEmails().length, before.emails, "no second 'ready' email");
  await attachSearchConsole(late, lateData, [], shown);
  assert.equal((await getDeepReport(late))!.status, "done", "a refresh doesn't rewrite the plan again");
  // Without the extra signals and without losing pages there is nothing to rewrite.
  await db().collection("deepReports").doc(late).update({ gscMerged: false });
  await attachSearchConsole(late, { ...gscData, losers: null, lostPages: 0 }, []);
  assert.equal((await getDeepReport(late))!.status, "done");
  await db().collection("deepReports").doc(late).update({ unchanged: true });
  await attachSearchConsole(late, lateData, [], shown);
  assert.equal((await getDeepReport(late))!.status, "done", "an unchanged follow-up is never reopened for signals");
  // Read again from the Monitoring dashboard: the plan is rewritten though Search Console was already used, its cost
  // goes to the site's month and the date of the last full analysis stays. Then limits: once a week, and the budget.
  {
    const { refreshSearchConsole } = await import("../src/lib/monitoring/search-console");
    const { tracesOf } = await import("../src/lib/deep/traces");
    const siteRef = db().collection("monitoredSites").doc("refreshSite0001");
    const lateRef = db().collection("deepReports").doc(late);
    await siteRef.set({ email: "buyer@example.com", domain: "shop.test", maxPages: 500, status: "active", startDeepId: late });
    await lateRef.update({ unchanged: false, gscMerged: true });
    const start = (await getDeepReport(late))!;
    const plans = count("plan");
    const hacked = { ...lateData, signals: { ...signals, suspicious: { ...signals.suspicious, queries: 7 } } };
    const month = async () => (await siteRef.collection("spend").get()).docs[0]?.data();
    assert.equal(await refreshSearchConsole(siteRef.id, late, hacked, [], shown), "connected");
    r = (await getDeepReport(late))!;
    assert.equal(r.status, "running");
    for (let i = 0; i < 10 && r.status === "running"; i++) r = (await runStep(late))!;
    r = (await getDeepReport(late))!;
    assert.equal(r.status, "done", `refresh ended in ${r.status}: ${r.error}`);
    assert.equal(count("plan") - plans, 1);
    assert.equal(count("judge"), before.judge, "no page is reviewed again");
    assert.equal(buyerEmails().length, before.emails);
    assert.equal(r.finishedAt!.toMillis(), start.finishedAt!.toMillis(), "the last full analysis keeps its date");
    assert.equal(r.gscRefresh!.running, false);
    const spent = await month();
    assert.equal(spent.inputTokens, r.usage!.input - start.usage!.input, "only the rewrite is counted");
    assert.ok(spent.usd > 0);
    const traces = tracesOf(r);
    assert.deepEqual(traces.filter((t) => t.warning).map((t) => t.id).sort(), ["hacked", "not_shown"]);
    assert.match(traces.find((t) => t.id === "hacked")!.text, /^7 casino/);

    // Again the same week: figures and index coverage only, no Claude call.
    assert.equal(await refreshSearchConsole(siteRef.id, late, { ...hacked, lostPages: 3 }, [], shown.slice(0, 1)), "figures");
    r = (await getDeepReport(late))!;
    assert.equal(r.status, "done");
    assert.equal(r.gsc!.lostPages, 3);
    assert.equal(r.indexCoverage!.withoutImpressions, 69, "index coverage follows the new figures");

    await lateRef.update({ "gscRefresh.at": Date.now() - 3 * 86_400_000 });
    assert.equal(await refreshSearchConsole(siteRef.id, late, hacked, [], shown), "figures", "three days later: too soon");
    const { createFollowUpReport } = await import("../src/lib/deep/job");
    const next = (await getDeepReport(await createFollowUpReport(siteRef.id, late, (await getDeepReport(late))!, 500)))!;
    assert.equal(next.gscRefresh!.at, (await getDeepReport(late))!.gscRefresh!.at, "a new report doesn't reset the limit");

    // More than a week later, but the month's budget is used up. Then with budget, while a full analysis runs.
    await lateRef.update({ "gscRefresh.at": Date.now() - 8 * 86_400_000 });
    await siteRef.collection("spend").doc(new Date().toISOString().slice(0, 7)).set({ usd: 14.9 });
    assert.equal(await refreshSearchConsole(siteRef.id, late, hacked, [], shown), "figures", "over budget");
    await siteRef.collection("spend").doc(new Date().toISOString().slice(0, 7)).set({ usd: 0 });
    const busy = await startPaid("https://shop.test/");
    await siteRef.update({ followUpDeepId: busy });
    assert.equal(await refreshSearchConsole(siteRef.id, late, hacked, [], shown), "figures", "a full analysis is running");
    await db().collection("deepReports").doc(busy).update({ status: "failed" });
    assert.equal(await refreshSearchConsole(siteRef.id, late, hacked, [], shown), "connected");
    for (let i = 0, s = "running"; i < 10 && s === "running"; i++) s = (await runStep(late))!.status;
    assert.equal((await getDeepReport(late))!.status, "done");
    assert.equal(count("plan") - plans, 2);
  }
  // Sitemap URLs to inspect, rebuilt on the site's origin from the stored keys.
  const { sitemapUrlsFor } = await import("../src/lib/deep/job");
  const toInspect = await sitemapUrlsFor(withSignals);
  assert.equal(toInspect.length, 70);
  assert.ok(toInspect.includes("https://shop.test/guides/guide-3"), toInspect[0]);
  // Connected before the job started: read from the site now.
  const fresh = await startPaid("https://shop.test/");
  assert.equal((await sitemapUrlsFor(fresh)).length, 70);
  r = (await getDeepReport(early))!;
}

// Connected mid-crawl: the remaining losing pages jump the queue.
const mid = await startPaid("https://shop.test/");
r = (await runStep(mid))!; // discover
r = (await runStep(mid))!; // first crawl slice (40 pages)
assert.equal(r.crawlCursor, 31);
await attachSearchConsole(mid, gscData, losses);
r = (await runStep(mid))!;
const { pageKey } = await import("../src/lib/gsc/data");
const crawledKeys = new Set(r.urls!.slice(0, 31).map(pageKey));
const pending = losses.slice(0, 7).filter((l) => !crawledKeys.has(pageKey(l.url))).map((l) => l.url);
assert.deepEqual(r.urls!.slice(31, 31 + pending.length), pending, "losing pages not crawled yet go next");
assert.equal(new Set(r.urls!.map(pageKey)).size, r.urls!.length, "no duplicates");
assert.equal(r.crawlCursor, 31);

// Anti-bot firewall: caught before payment, and a job that hits it fails (refund + alert) instead of
// delivering a report built on a handful of pages.
const { discoverSite, probeCrawlable } = await import("../src/lib/check/crawl");
const fwSite = await discoverSite(new URL("https://fw.test/"));
assert.equal(fwSite.sitemapStatus, "unreadable", "a challenged sitemap is not a missing one");
assert.equal(fwSite.sitemapChallenged, true);
assert.ok(fwSite.pool.includes("https://fw.test/contact"), "www links count as the same site");
assert.equal((await probeCrawlable(fwSite)).blocked, true, "probe sees the challenge");
const fw = await startPaid("https://fw.test/");
for (let i = 0; i < 20; i++) {
  r = (await runStep(fw))!;
  if (r.status !== "running") break;
}
assert.equal(r.status, "failed", "low coverage fails instead of delivering");
assert.match(r.error ?? "", /anti-bot challenge/);
assert.ok((r.crawlErrors?.challenge ?? 0) >= 40, "reasons are recorded");
assert.ok(
  emails.some((e) => e.to === "hello@spamlyze.com" && e.subject.includes("failed: fw.test")),
  "admin alerted",
);

const apexSite = await discoverSite(new URL("https://apex.test/"));
assert.equal(apexSite.sitemapStatus, "found");
assert.equal(apexSite.sitemapUrlCount, 12, "www sitemap URLs kept and moved onto the apex origin");
assert.ok(apexSite.pool.every((u) => u.startsWith("https://apex.test/")));

// Small tier: the crawl stops at the tier's page cap, homepage included.
const small = await startPaid("https://shop.test/", { tier: "small", maxPages: 30, priceCents: 1400 });
r = (await runStep(small))!; // discover
assert.equal(r.urls!.length, 30, "capped at the tier's pages");
assert.equal(r.priceCents, 1400);

// XL tier: 2,500 pages reviewed on a 3,000-page site, four judge batches per step.
const judgesBefore = claudeCalls.filter((c) => c === "judge").length;
const xl = await startPaid("https://big.test/", { tier: "xl", maxPages: 2500, priceCents: 5900 });
r = (await runStep(xl))!; // discover
assert.equal(r.sitemapUrlCount, 3000);
assert.equal(r.urls!.length, 2500, "capped at the XL tier's pages");
let xlSteps = 1;
while (r.status === "running" && xlSteps < 400) {
  r = (await runStep(xl))!;
  xlSteps++;
}
assert.equal(r.status, "done", `XL ended in ${r.status}: ${r.error}`);
assert.equal(r.pagesCrawled, 2500);
assert.equal(r.pagesAnalyzed, 2500);
assert.equal(claudeCalls.filter((c) => c === "judge").length - judgesBefore, Math.ceil(2500 / 15));
assert.ok(xlSteps <= 1 + Math.ceil(2499 / 30) + Math.ceil(2500 / 60) + 2, `XL took ${xlSteps} steps`);
assert.equal((await getDeepPages(xl)).filter((p) => p.verdict).length, 2500);

// 500 pages chosen on a 3,000-page site: the pages losing clicks first (up to half the tier), then a spread sample.
const bigLosses = Array.from({ length: 400 }, (_, i) => ({ url: `https://big.test/p/${i * 7}`, before: 900 - i, after: 10 }));
const sampled500 = await startPaid("https://big.test/", { tier: "large", maxPages: 500, priceCents: 3900 });
await attachSearchConsole(sampled500, gscData, bigLosses);
r = (await runStep(sampled500))!; // folds in (nothing crawled yet)
r = (await runStep(sampled500))!; // discover
assert.equal(r.urls!.length, 500, "capped at 500 pages");
assert.deepEqual(r.urls!.slice(1, 251), bigLosses.slice(0, 250).map((l) => l.url), "250 losing pages right after the homepage");
assert.equal(new Set(r.urls!.map(pageKey)).size, 500, "no duplicates");
assert.ok(r.urls!.slice(251).some((u) => Number(u.split("/p/")[1]) > 2900), "the rest is spread across the sitemap");

// Pricing tiers
const { tierFor, deepPricing } = await import("../src/lib/pricing");
assert.equal(tierFor(99), "small", "99 sitemap URLs + homepage = 100 pages");
assert.equal(tierFor(100), "large");
assert.equal(tierFor(null), "small", "no sitemap: small by default");
assert.equal(tierFor(null, true), "large", "the buyer can pick the large tier");
assert.equal(tierFor(20, true), "large");
assert.equal(tierFor(499), "large", "499 sitemap URLs + homepage = 500 pages");
assert.equal(tierFor(500), "xl", "over 500 pages: the XL tier");
assert.equal(tierFor(2497), "xl");
assert.equal(tierFor(40_000), "xl", "bigger sites get a 2,500-page sample");
assert.equal(tierFor(800, true), "xl", "the no-sitemap checkbox never downgrades a big site");
assert.equal(tierFor(800, false, true), "large", "a big site can choose a 500-page review");
assert.equal(tierFor(40_000, false, true), "large");
assert.equal(tierFor(200, false, true), "large", "no effect under 500 pages");
assert.equal(tierFor(20, false, true), "small");
Object.assign(process.env, {
  DEEP_REPORT_SMALL_PRICE_CENTS: "1900",
  DEEP_REPORT_PRICE_CENTS: "3900",
  PROMO_PERCENT_OFF: "25",
  PROMO_STARTS_AT: "2026-11-16T00:00:00+01:00",
  PROMO_ENDS_AT: "2026-12-01T00:00:00+01:00",
});
const during = Date.parse("2026-11-30T23:59:00+01:00");
const after = Date.parse("2026-12-01T00:00:00+01:00");
assert.equal(deepPricing(during, "small").cents, 1400, "$19 at -25% is $14");
assert.equal(deepPricing(during, "large").cents, 2900, "$39 at -25% is $29");
assert.equal(deepPricing(after, "small").cents, 1900);
assert.equal(deepPricing(after, "large").cents, 3900);
assert.equal(deepPricing(after, "large").promo, null);
assert.equal(deepPricing(after, "xl").cents, 5900, "XL tier: $59 by default");
assert.equal(deepPricing(during, "xl").cents, 4400, "$59 at -25% is $44");

// Action ids: known ones are kept once, invented ones are replaced.
const { actionId, withActionIds } = await import("../src/lib/deep/actions");
const ids = withActionIds(
  [{ previousId: "b" }, { previousId: "b" }, { previousId: "made-up" }, { previousId: null }, { previousId: "legacy-1" }],
  ["legacy-1", "b"],
).map((a) => a.id);
assert.equal(ids[0], "b");
assert.equal(ids[4], "legacy-1");
assert.ok(ids.slice(1, 4).every((x) => /^[0-9a-f]{12}$/.test(x)));
assert.equal(new Set(ids).size, 5, "no two actions share an id");
assert.equal(actionId({}, 0), "legacy-1", "plans from before ids use the position");

// Follow-up of a Monitoring site: a new report next to the old one, shown to the customer once finished.
const { startFollowUp, reportHistory, FollowUpError } = await import("../src/lib/monitoring/follow-up");
const { sitesCol, deepIdOf } = await import("../src/lib/monitoring/store");
const siteRef = sitesCol().doc("followedSite01");
const followedSite = async () => (await siteRef.get()).data() as Parameters<typeof deepIdOf>[0] & { followUpDeepId?: string };
await siteRef.set({ subscriptionId: "sub_x", email: "buyer@example.com", domain: "shop.test", maxPages: 100, status: "paused", startDeepId: id });
await assert.rejects(startFollowUp("followedSite01"), FollowUpError, "paused site");
await siteRef.update({ status: "active" });
const beforeFollowUp = (await getDeepReport(id))!;
const emailsBefore = emails.length;
const clicks = await Promise.allSettled([startFollowUp("followedSite01"), startFollowUp("followedSite01")]);
assert.equal(clicks.filter((c) => c.status === "fulfilled").length, 1, "two clicks start one follow-up");
const followId = (await followedSite()).followUpDeepId!;
assert.equal((await reportHistory("followedSite01", id)).length, 2, "the losing click leaves no report behind");
assert.equal(deepIdOf(await followedSite()), id, "the customer keeps the old report while it runs");
let f = (await getDeepReport(followId))!;
const followJudges = claudeCalls.filter((c) => c === "judge").length;
for (let i = 0; i < 30 && f.status === "running"; i++) f = (await runStep(followId))!;
assert.equal(f.status, "done", `follow-up ended in ${f.status}: ${f.error}`);
// Nothing changed on the site: every page keeps its verdict, no page goes to Claude again.
assert.equal(claudeCalls.filter((c) => c === "judge").length, followJudges, "unchanged pages aren't judged again");
assert.equal(f.pagesUnchanged, f.pagesAnalyzed, "all pages kept their verdict");
assert.deepEqual(
  (await getDeepPages(followId)).map((p) => p.verdict?.quality).sort(),
  (await getDeepPages(id)).map((p) => p.verdict?.quality).sort(),
  "same verdicts as before",
);
const spend = (await siteRef.collection("spend").get()).docs[0]?.data();
assert.equal(spend?.reports, 1, "the follow-up's cost counts toward the site's budget");
assert.ok(spend.usd > 0);
assert.equal(deepIdOf(await followedSite()), followId, "then gets the new one");
assert.equal(f.analysis!.actions[0].id, actionId(beforeFollowUp.analysis!.actions[0], 0), "the action keeps its id");
assert.deepEqual(await getDeepReport(id), beforeFollowUp, "the old report is untouched");
assert.equal((await getDeepPages(id)).length > 0, true, "with its pages");
assert.equal(emails.length, emailsBefore, "no email");
// A follow-up that fails leaves the customer on the last good report, and another can start.
const failing = await startFollowUp("followedSite01");
await db().collection("deepReports").doc(failing).update({ inputUrl: "https://down.test/" });
let g = (await getDeepReport(failing))!;
for (let i = 0; i < 10 && g.status === "running"; i++) g = (await runStep(failing))!;
assert.equal(g.status, "failed");
assert.equal(deepIdOf(await followedSite()), followId);
const runAll = async (x: string) => {
  let z = (await getDeepReport(x))!;
  for (let i = 0; i < 30 && z.status === "running"; i++) z = (await runStep(x))!;
  return z;
};
const third = await startFollowUp("followedSite01");
assert.notEqual(third, failing);
assert.equal((await runAll(third)).status, "done");

// A follow-up that started on its own stops before Claude when nothing changed, except after an update,
// and is held when the pages to read would go past the site's budget.
{
  const spendNow = async () => ((await siteRef.collection("spend").get()).docs[0]?.get("usd") as number) ?? 0;
  const calls = () => claudeCalls.length;
  const [c0, usd0] = [calls(), await spendNow()];
  const same = await runAll(await startFollowUp("followedSite01", { reason: "monthly", detail: "test" }));
  assert.equal(same.status, "done");
  assert.equal(same.unchanged, true);
  assert.equal(same.analysis, undefined);
  assert.equal(calls(), c0, "nothing changed: no Claude call");
  assert.equal(await spendNow(), usd0, "and no cost");
  assert.equal(deepIdOf(await followedSite()), third, "the customer keeps their report");

  const afterUpdate = await runAll(await startFollowUp("followedSite01", { reason: "update", detail: "Some spam update" }));
  assert.equal(afterUpdate.unchanged, undefined);
  assert.ok(afterUpdate.analysis, "after an update the plan is written again");
  const updateId = deepIdOf(await followedSite())!;
  assert.notEqual(updateId, third);

  // One page changed since: only that one is read, and the report is delivered.
  const page = (await getDeepPages(updateId)).find((x) => x.index > 0)!;
  const pageDoc = db().collection("deepReports").doc(updateId).collection("pages").doc(String(page.index));
  await pageDoc.update({ excerpt: "it used to say something else" });
  const c1 = calls();
  const changed = await runAll(await startFollowUp("followedSite01", { reason: "actions", detail: "1 fix confirmed" }));
  assert.ok(changed.analysis);
  assert.equal(changed.pagesUnchanged, changed.pagesAnalyzed! - 1);
  assert.equal(claudeCalls.slice(c1).filter((c) => c === "judge").length, 1);

  // Held: over budget once the changed pages are counted. The admin's button isn't capped.
  const currentId = deepIdOf(await followedSite())!;
  await db().collection("deepReports").doc(currentId).collection("pages").doc(String(page.index)).update({ excerpt: "changed again" });
  process.env.MONITORING_SITE_BUDGET_USD = String((await spendNow()) + 0.6);
  const c2 = calls();
  const held = await runAll(await startFollowUp("followedSite01", { reason: "monthly", detail: "test" }));
  assert.equal(held.status, "failed");
  assert.match(held.error!, /On hold/);
  assert.equal(calls(), c2, "held before Claude");
  assert.ok(emails.some((e) => e.subject === "Monitoring: follow-up of shop.test on hold"), "the team is told");
  assert.equal(deepIdOf(await followedSite()), currentId);
  assert.ok((await runAll(await startFollowUp("followedSite01"))).analysis, "an admin can still run it");
  delete process.env.MONITORING_SITE_BUDGET_USD;
}

// Out of Claude credits: the report pauses (no failure, no refund), the team gets one email,
// and it resumes once credits are back. Past 12 hours it fails and is refunded.
{
  const paused = await startPaid("https://shop.test/");
  let p = (await getDeepReport(paused))!;
  for (let i = 0; i < 10 && p.phase !== "analyze"; i++) p = (await runStep(paused))!;
  assert.equal(p.phase, "analyze");
  noCredits = true;
  const alertsBefore = emails.filter((e) => e.subject.includes("credit balance")).length;
  p = (await runStep(paused))!;
  assert.equal(p.status, "running", "paused, not failed");
  assert.ok(p.retryAt! > Date.now() + 30_000, "waits before the next try");
  assert.equal(p.failures ?? 0, 0, "a pause isn't a failure");
  const refusedCalls = claudeCalls.filter((c) => c === "refused").length;
  p = (await runStep(paused))!;
  assert.equal(claudeCalls.filter((c) => c === "refused").length, refusedCalls, "no Claude call during the pause");
  await db().collection("deepReports").doc(paused).update({ retryAt: 0 });
  p = (await runStep(paused))!;
  assert.equal(p.outagePauses, 2, "longer pause the second time");
  assert.equal(emails.filter((e) => e.subject.includes("credit balance")).length - alertsBefore, alertsBefore ? 0 : 1, "one alert per hour");
  noCredits = false;
  await db().collection("deepReports").doc(paused).update({ retryAt: 0 });
  for (let i = 0; i < 30 && p.status === "running"; i++) p = (await runStep(paused))!;
  assert.equal(p.status, "done", `resumed and ended in ${p.status}: ${p.error}`);
  assert.equal(p.outageSince, undefined, "pause cleared");

  const late = await startPaid("https://shop.test/");
  let q = (await getDeepReport(late))!;
  for (let i = 0; i < 10 && q.phase !== "analyze"; i++) q = (await runStep(late))!;
  noCredits = true;
  await db().collection("deepReports").doc(late).update({ outageSince: Date.now() - 13 * 3_600_000, outagePauses: 20 });
  q = (await runStep(late))!;
  noCredits = false;
  assert.equal(q.status, "failed", "gives up after 12 hours");
  assert.ok(emails.some((e) => e.subject.includes(`failed: shop.test`) && e.html.includes("out of credits")), "the team is told why");
}

// Paid on the site, then blocked by robots.txt: no "ready" email, the buyer is told how to get a free re-run and the team is told.
{
  const blocked = await startPaid("https://closed.test/");
  await db().collection("deepReports").doc(blocked).update({ stripeSessionId: "cs_test_closed" });
  const before = emails.length;
  let b = (await runStep(blocked))!;
  for (let i = 0; i < 5 && b.status === "running"; i++) b = (await runStep(blocked))!;
  assert.equal(b.robotsBlocked, true);
  const sent = emails.slice(before);
  assert.ok(!sent.some((e) => e.to === "buyer@example.com" && /ready/.test(e.subject)), "no 'ready' email for a blocked site");
  assert.ok(sent.some((e) => e.to === "buyer@example.com" && e.subject === "We couldn't analyze closed.test" && e.html.includes("SpamlyzeBot")), "the buyer is told why");
  assert.ok(sent.some((e) => e.to === "hello@spamlyze.com" && e.subject.includes("blocked by robots.txt: closed.test")), "the team is told");
}

// The report explains a score that lands in a higher level than its worst signal.
const { raisedFrom } = await import("../src/lib/check/scoring");
const sig = (score: number, level: "low" | "moderate" | "high" | "unknown") => ({ score, level });
assert.equal(raisedFrom(64, [sig(38, "moderate"), sig(58, "moderate"), sig(3, "low")])?.score, 58);
assert.equal(raisedFrom(66, [sig(60, "high"), sig(40, "moderate")]), null, "same level: nothing to explain");
assert.equal(raisedFrom(75, [sig(58, "moderate")]), null, "not the computed score");

console.log("all deep report tests passed", { steps: claudeCalls.length });
process.exit(0);
