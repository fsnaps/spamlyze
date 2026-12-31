// Search Console before/after figures per Google update (importSearchData with details), against a fake API.
import assert from "node:assert/strict";

const NOW = Date.parse("2026-12-06T12:00:00Z");
Date.now = () => NOW;
const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const HIT = Date.parse("2026-10-09T00:00:00Z"); // day after the September spam update rollout

// 40 clicks / 1600 impressions / position 8 a day, then 20 / 1300 / 14 after the September spam update.
const dayRow = (d: string) =>
  Date.parse(`${d}T00:00:00Z`) >= HIT
    ? { keys: [d], clicks: 20, impressions: 1300, position: 14 }
    : { keys: [d], clicks: 40, impressions: 1600, position: 8 };
const calls: { dimensions: string[]; startDate: string; endDate: string }[] = [];

globalThis.fetch = (async (_url: string, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body));
  calls.push(body);
  const from = Date.parse(`${body.startDate}T00:00:00Z`);
  const to = Date.parse(`${body.endDate}T00:00:00Z`);
  if (body.dimensions[0] === "date") {
    const rows = [];
    for (let t = from; t <= to; t += DAY) rows.push(dayRow(iso(t)));
    return Response.json({ rows });
  }
  const after = from >= HIT;
  const days = (to - from) / DAY + 1;
  const rows =
    body.dimensions[0] === "page"
      ? [
          { keys: ["https://ex.com/best-a"], clicks: (after ? 1 : 10) * days, impressions: 100 * days, position: after ? 20 : 4 },
          { keys: ["https://ex.com/best-b"], clicks: (after ? 2 : 5) * days, impressions: 80 * days, position: after ? 12 : 6 },
          { keys: ["https://ex.com/good"], clicks: (after ? 9 : 8) * days, impressions: 90 * days, position: 3 },
        ]
      : [
          { keys: ["best a"], clicks: (after ? 0.5 : 6) * days, impressions: 60 * days, position: after ? 25 : 3 },
          ...(after ? [] : [{ keys: ["gone query"], clicks: 1 * days, impressions: 10 * days, position: 9 }]),
        ];
  return Response.json({ rows });
}) as typeof fetch;

const { importSearchData } = await import("../src/lib/gsc/data");
const known = [
  { name: "December 2026 core update", kind: "core", start: "2026-12-03", end: null, status: "rolling" },
  { name: "November 2026 core update", kind: "core", start: "2026-11-10", end: "2026-11-24", status: "done" },
  { name: "September 2026 spam update", kind: "spam", start: "2026-09-24", end: "2026-10-08", status: "done" },
  { name: "June 2026 spam update", kind: "spam", start: "2026-06-24", end: "2026-06-26", status: "done" },
  { name: "February 2026 Discover core update", kind: "other", start: "2026-02-05", end: "2026-02-27", status: "done" },
  { name: "January 2025 spam update", kind: "spam", start: "2025-01-10", end: "2025-01-12", status: "done" },
] as const;

// Quick Checks: no detail, no extra calls.
calls.length = 0;
const quick = await importSearchData("t", "sc-domain:ex.com", [...known]);
assert.equal(quick.data.updateMetrics, undefined);
const quickCalls = calls.length;

calls.length = 0;
const { data, losses } = await importSearchData("t", "sc-domain:ex.com", [...known], { details: true });
const m = data.updateMetrics!;
assert.deepEqual(
  m.map((u) => [u.name, u.status]),
  [
    ["December 2026 core update", "rolling"],
    ["November 2026 core update", "too_recent"],
    ["September 2026 spam update", "measured"],
    ["June 2026 spam update", "measured"],
  ],
  "spam and core only, newest first, none before the data starts",
);
const [dec, nov, sep, jun] = m;
assert.equal(dec.clicks, null);
assert.equal(dec.windows.after, null);
assert.equal(nov.ctr, null);
assert.deepEqual(nov.windows.before, { from: "2026-10-13", to: "2026-11-09" });

assert.deepEqual(sep.windows, { before: { from: "2026-08-27", to: "2026-09-23" }, after: { from: "2026-10-09", to: "2026-11-05" } });
assert.deepEqual(sep.clicks, { before: 1120, after: 560, changePct: -50 });
assert.deepEqual(sep.impressions, { before: 44800, after: 36400, changePct: -18.7 });
assert.deepEqual(sep.ctr, { before: 2.5, after: 1.54, changePts: -0.96, changePct: -38.4 });
assert.deepEqual(sep.position, { before: 8, after: 14, change: 6 });
assert.equal(sep.verdict, "hit");
assert.deepEqual(
  sep.topLosingPages.map((p) => [p.url, p.clicksBefore, p.clicksAfter, p.changePct, p.positionBefore, p.positionAfter]),
  [
    ["https://ex.com/best-a", 280, 28, -90, 4, 20],
    ["https://ex.com/best-b", 140, 56, -60, 6, 12],
  ],
  "only pages that lost clicks, biggest loss first",
);
assert.deepEqual(
  sep.topLosingQueries.map((q) => [q.query, q.clicksBefore, q.clicksAfter, q.positionAfter]),
  [
    ["best a", 168, 14, 25],
    ["gone query", 28, 0, null],
  ],
);
assert.deepEqual(jun.clicks, { before: 1120, after: 1120, changePct: 0 });
assert.equal(jun.verdict, "stable");
assert.deepEqual(jun.topLosingPages, []);

// The worst update's pages reuse the per-update query: 1 daily call + 4 per measured update + 4 for the drop itself.
assert.equal(data.losers?.update, "September 2026 spam update");
assert.equal(data.lostPages, 2);
assert.deepEqual(losses[0], { url: "https://ex.com/best-a", before: 280, after: 28 });
assert.equal(calls.length, 1 + 4 * 2 + 4);
const fall = data.trafficDrop!;
assert.ok(fall.kind === "drop");
assert.equal(fall.start, "2026-10-09");
assert.equal(fall.fell, "rankings");
assert.deepEqual(fall.updates.map((u) => u.name), ["September 2026 spam update"]);
assert.equal(fall.lostPages, 2);
assert.equal(fall.topLosingPages![0].url, "https://ex.com/best-a");
assert.equal(fall.topLosingQueries![0].query, "best a");
const quickFall = quick.data.trafficDrop!;
assert.ok(quickFall.kind === "drop" && quickFall.topLosingPages === undefined && quickFall.lostPages === null);
assert.equal(quickCalls, 3, "Quick Checks: daily + pages of the worst update");
assert.equal(data.daily.find((d) => d.d === "2026-10-20")?.p, 14);

// The same drop with no update at that time: its pages are reviewed first, and no update is blamed.
{
  const others = known.filter((u) => u.name !== "September 2026 spam update");
  calls.length = 0;
  const alone = await importSearchData("t", "sc-domain:ex.com", [...others], { details: true });
  assert.equal(alone.data.losers, null);
  assert.ok(alone.data.trafficDrop?.kind === "drop" && !alone.data.trafficDrop.updates.length);
  assert.deepEqual(alone.losses.map((l) => l.url), ["https://ex.com/best-a", "https://ex.com/best-b"]);
  // An update that ended days before the drop isn't blamed for it either.
  const near = [...others, { name: "Late September spam update", kind: "spam", start: "2026-09-28", end: "2026-09-30", status: "done" }] as const;
  const spill = await importSearchData("t", "sc-domain:ex.com", [...near]);
  assert.equal(spill.data.updates.find((u) => u.name.startsWith("Late"))?.verdict, "hit");
  assert.equal(spill.data.losers, null);
  assert.ok(spill.data.trafficDrop?.kind === "drop" && spill.data.trafficDrop.lostPages === 2);
  const { reviewOf } = await import("../src/lib/deep/review");
  const review = reviewOf({ gsc: alone.data, gscLosses: alone.losses } as never, []);
  assert.equal(review.lossNote, "Clicks are per 28 days, before and after the drop that started around October 9, 2026.");
  const { publicDrop } = await import("../src/lib/traffic-drop/analyze");
  assert.ok(!JSON.stringify(publicDrop(alone.data.trafficDrop!)).includes("undefined"));
}

// Traffic drop checker: every site of the account in one go, busiest first, broken or empty ones left out.
{
  const real = globalThis.fetch;
  const list = ["https://www.small.com/blog/", "sc-domain:big.com", "sc-domain:empty.com", "sc-domain:broken.com"];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (!init?.body) return Response.json({ siteEntry: [...list.map((siteUrl) => ({ siteUrl, permissionLevel: "siteOwner" })), { siteUrl: "sc-domain:not-mine.com", permissionLevel: "siteUnverifiedUser" }] });
    const u = decodeURIComponent(url);
    if (u.includes("broken")) return new Response("no", { status: 403 });
    if (u.includes("empty")) return Response.json({});
    return Response.json({ rows: [{ keys: ["2026-11-01"], clicks: u.includes("big") ? 90 : 3, impressions: 100, position: 5 }] });
  }) as typeof fetch;
  const { allSitesDaily } = await import("../src/lib/gsc/data");
  const r = await allSitesDaily("t");
  assert.deepEqual(r.sites.map((s) => s.site), ["big.com", "www.small.com/blog"]);
  assert.equal(r.more, 0);
  list.splice(0, 4, "sc-domain:broken.com");
  await assert.rejects(allSitesDaily("t"), /api/);
  list.length = 0;
  await assert.rejects(allSitesDaily("t"), /no_property/);
  globalThis.fetch = real;
}

// The access left in the visitor's browser for a Deep Report: sealed, short-lived, and tied to its order.
{
  process.env.GOOGLE_OAUTH_CLIENT_ID = "id";
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = "secret";
  const { carryCookie, carryMark, readCarry } = await import("../src/lib/gsc/carry");
  const c = carryCookie("ya29.token.with.dots", 3599);
  assert.ok(c.httpOnly && c.secure && c.maxAge === 3539);
  assert.ok(!Buffer.from(c.value, "base64url").toString("latin1").includes("ya29"), "never readable");
  assert.equal(readCarry(c.value), "ya29.token.with.dots");
  const raw = Buffer.from(c.value, "base64url");
  raw[raw.length - 1] ^= 1;
  assert.equal(readCarry(raw.toString("base64url")), null, "changed");
  assert.equal(readCarry(carryCookie("t", 30).value), null, "expired");
  for (const bad of [undefined, "", "x", "a".repeat(80)]) assert.equal(readCarry(bad), null);
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = "other";
  assert.equal(readCarry(c.value), null, "another key");
  assert.notEqual(carryMark("a"), carryMark("b"));
  delete process.env.GOOGLE_OAUTH_CLIENT_ID;
  delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
}

// A brand-new site: data starts 4 days before a core update, impressions collapse, almost no clicks.
const { trafficSummary } = await import("../src/lib/gsc/data");
const young = Array.from({ length: 40 }, (_, k) => {
  const d = iso(Date.parse("2026-11-06T00:00:00Z") + k * DAY);
  return { d, c: k < 8 ? 1 : 0, i: k < 8 ? 120 : 2 };
});
const t = trafficSummary([{ d: "2026-11-01", c: 0, i: 0 }, ...young]);
assert.equal(t.firstDataDay, "2026-11-06", "starts at the first impression, not the first row");
assert.equal(t.daysOfData, 40);
assert.equal(t.weekly.reduce((s, w) => s + w.impressions, 0), 8 * 120 + 32 * 2);
assert.equal(t.weekly[t.weekly.length - 1].impressions, 14, "last week: 7 days × 2");
assert.deepEqual(trafficSummary([]), { firstDataDay: null, daysOfData: 0, weekly: [] });
console.log("gsc metrics tests passed");
