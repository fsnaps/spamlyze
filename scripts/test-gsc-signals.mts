// Deep Report Search Console signals (brand searches, suspicious queries, sitemap vs pages shown), against a fake API.
import assert from "node:assert/strict";

const NOW = Date.parse("2026-12-06T12:00:00Z");
Date.now = () => NOW;
const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const HIT = Date.parse("2026-10-09T00:00:00Z"); // day after the September spam update rollout

const bodies: Record<string, unknown>[] = [];
globalThis.fetch = (async (_url: string, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body));
  bodies.push(body);
  const from = Date.parse(`${body.startDate}T00:00:00Z`);
  const to = Date.parse(`${body.endDate}T00:00:00Z`);
  const expr: string | undefined = body.dimensionFilterGroups?.[0]?.filters?.[0]?.expression;
  const dims = body.dimensions.join(",");
  const rows = [];
  if (dims === "date") {
    for (let t = from; t <= to; t += DAY) {
      const after = t >= HIT;
      // Brand searches: 10 clicks a day at position 1, then 2 at position 6 after the spam update.
      if (expr) rows.push({ keys: [iso(t)], clicks: after ? 2 : 10, impressions: after ? 60 : 50, position: after ? 6 : 1 });
      else rows.push({ keys: [iso(t)], clicks: after ? 20 : 40, impressions: after ? 1300 : 1600, position: after ? 14 : 8 });
    }
  } else if (dims === "query" && expr) {
    rows.push({ keys: ["acme tools"], clicks: 50, impressions: 400, position: 5.8 });
  } else if (dims === "query,page") {
    assert.ok(expr?.includes("casino"));
    rows.push(
      { keys: ["best online casino bonus", "https://acme-tools.com/wp-content/x/casino-bonus"], clicks: 3, impressions: 900 },
      { keys: ["カジノ", "https://acme-tools.com/jp/casino"], clicks: 0, impressions: 300 },
    );
  } else if (dims === "page") {
    rows.push(
      { keys: ["https://acme-tools.com/"], clicks: 500, impressions: 9000 },
      { keys: ["https://www.acme-tools.com/hammers/"], clicks: 90, impressions: 3000 },
      { keys: ["https://acme-tools.com/wp-content/x/casino-bonus"], clicks: 3, impressions: 900 },
    );
  }
  return Response.json({ rows });
}) as typeof fetch;

const { importSearchData } = await import("../src/lib/gsc/data");
const { importSearchSignals, indexCoverage, brandTerm, brandRegex, pack, unpack } = await import("../src/lib/gsc/signals");

// Brand names
assert.equal(brandTerm("acme-tools.com"), "acmetools");
assert.equal(brandTerm("www.findmyschool.co.uk"), "findmyschool");
assert.equal(brandTerm("blog.example.org"), "example");
assert.equal(brandTerm("abc.io"), null);
assert.match("acme tools", new RegExp(brandRegex("acmetools")));
assert.match("acme-tools", new RegExp(brandRegex("acmetools")));

const known = [
  { name: "November 2026 core update", kind: "core", start: "2026-11-10", end: "2026-11-24", status: "done" },
  { name: "September 2026 spam update", kind: "spam", start: "2026-09-24", end: "2026-10-08", status: "done" },
] as const;
const { data } = await importSearchData("t", "sc-domain:acme-tools.com", [...known]);
bodies.length = 0;
const { signals, pages } = await importSearchSignals("t", "sc-domain:acme-tools.com", "acme-tools.com", data);
assert.equal(bodies.length, 4);
assert.ok(String((bodies[0] as { dimensionFilterGroups: { filters: { expression: string }[] }[] }).dimensionFilterGroups[0].filters[0].expression).startsWith("(?i)a[ .\\-_]?c"));

const brand = signals.brand!;
assert.equal(brand.term, "acmetools");
const spam = brand.updates.find((u) => u.name === "September 2026 spam update")!;
assert.equal(spam.verdict, "lost");
assert.equal(spam.clicksBefore, 10);
assert.equal(spam.clicksAfter, 2);
assert.equal(spam.positionBefore, 1);
assert.equal(spam.positionAfter, 6);
assert.equal(brand.weekly.length, 26);
assert.ok(brand.shareOfClicks! > 0.1 && brand.shareOfClicks! < 0.25);
assert.equal(brand.topQueries[0].query, "acme tools");

assert.equal(signals.suspicious.queries, 2);
assert.equal(signals.suspicious.pages, 2);
assert.equal(signals.suspicious.rows[0].query, "best online casino bonus");
assert.ok(signals.suspicious.shareOfImpressions! < 0.02);

assert.equal(signals.pagesWithImpressions, 3);
assert.deepEqual(pages[1], ["acme-tools.com/hammers", 90, 3000]);
assert.deepEqual(unpack(pack(pages)), pages);

// Sitemap against pages shown: /hammers shown, /saws and /tag/* never, the casino page outside the sitemap.
const sitemap = ["acme-tools.com/", "acme-tools.com/hammers", "acme-tools.com/saws", "acme-tools.com/tag/a", "acme-tools.com/tag/b"];
const c = indexCoverage(sitemap, true, pages, signals)!;
assert.equal(c.sitemapPages, 5);
assert.equal(c.withoutImpressions, 3);
assert.equal(c.withoutImpressionsShare, 0.6);
assert.deepEqual(c.sections[0], { section: "/tag", pages: 2, withoutImpressions: 2 });
assert.equal(c.outsideSitemap, 1);
assert.equal(c.topOutside[0].url, "https://acme-tools.com/wp-content/x/casino-bonus");
assert.equal(c.outsideSections[0].section, "/wp-content");
// A sampled sitemap can't say which shown pages are missing from it.
assert.equal(indexCoverage(sitemap, false, pages, signals)!.outsideSitemap, null);
assert.equal(indexCoverage([], true, pages, signals), null);

// No brand to look for: no brand calls.
bodies.length = 0;
const short = await importSearchSignals("t", "sc-domain:abc.io", "abc.io", data);
assert.equal(short.signals.brand, null);
assert.equal(bodies.length, 2);

// URL Inspection on a sample of sitemap pages with no impression.
const { inspectUrls, inspectionCandidates } = await import("../src/lib/gsc/signals");
const sitemapUrls = Array.from({ length: 100 }, (_, i) => `https://www.acme-tools.com/p/${i}`).concat("https://www.acme-tools.com/hammers/");
const candidates = inspectionCandidates(sitemapUrls, pages);
assert.equal(candidates.length, 40);
assert.ok(!candidates.includes("https://www.acme-tools.com/hammers/"), "shown pages aren't inspected");
const inspected: string[] = [];
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  assert.equal(url, "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect");
  const body = JSON.parse(String(init?.body));
  inspected.push(body.inspectionUrl);
  if (body.inspectionUrl.endsWith("/p/0")) return new Response("", { status: 500 });
  const n = Number(body.inspectionUrl.split("/").pop());
  return Response.json({ inspectionResult: { indexStatusResult: { coverageState: n % 3 ? "Crawled - currently not indexed" : "Submitted and indexed" } } });
}) as typeof fetch;
const ins = (await inspectUrls("t", "sc-domain:acme-tools.com", candidates))!;
assert.equal(inspected.length, 40);
assert.equal(ins.inspected, 39);
assert.equal(ins.states[0].state, "Crawled - currently not indexed");
assert.equal(ins.states[0].pages + ins.states[1].pages, 39);
assert.equal(ins.states[0].examples.length, 3);
// URL-prefix property: only its URLs; a quota error stops the rest.
inspected.length = 0;
assert.equal(await inspectUrls("t", "https://other.com/", candidates), null);
assert.equal(inspected.length, 0);
globalThis.fetch = (async () => new Response("quota", { status: 429 })) as typeof fetch;
assert.equal(await inspectUrls("t", "sc-domain:acme-tools.com", candidates), null);

console.log("gsc signals ok");
