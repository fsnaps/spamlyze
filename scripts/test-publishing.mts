// Publishing pace from sitemap <lastmod> dates (publishingPace) and their reading (readSitemaps).
import assert from "node:assert/strict";
import dns from "node:dns/promises";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(dns as any).lookup = async () => [{ address: "93.184.215.14", family: 4 }];

const NOW = Date.parse("2026-12-29T12:00:00Z");
const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const { publishingPace, isMassPublishing } = await import("../src/lib/deep/publishing");

// A blog posting ~4 articles a month for 2 years, then 300 "best-x-in-city" pages in 3 weeks.
const lastmods = new Map<string, string>();
for (let i = 0; i < 96; i++) lastmods.set(`https://ex.com/blog/post-${i}`, iso(NOW - 700 * DAY + i * 7 * DAY));
for (let i = 0; i < 300; i++) lastmods.set(`https://ex.com/best/best-plumber-city-${i}`, iso(Date.parse("2026-10-01") + (i % 21) * DAY));
const p = publishingPace(lastmods, 400, NOW)!;
assert.equal(p.dated, 396);
assert.equal(p.sameDate, false);
assert.equal(p.monthly.length, 24);
assert.equal(p.monthly[23].month, "2026-12");
assert.equal(p.burst!.to.slice(0, 7), "2026-10");
assert.ok(p.burst!.pages >= 300);
assert.deepEqual(p.burst!.sections[0], { section: "/best", pages: 300 });
assert.ok(p.burst!.usualPer30Days > 3 && p.burst!.usualPer30Days < 6);
assert.ok(p.burst!.examplePaths.every((x) => x.startsWith("/")));
assert.ok(isMassPublishing(p.burst));

// Steady blog only: a burst exists (the busiest 30 days) but it isn't mass publishing.
const steady = new Map([...lastmods].filter(([u]) => u.includes("/blog/")));
assert.equal(isMassPublishing(publishingPace(steady, 96, NOW)!.burst), false);

// Every URL stamped with the sitemap's build date: means nothing.
const stamped = new Map([...lastmods.keys()].map((u) => [u, "2026-12-28T03:00:00+00:00"]));
const s = publishingPace(stamped, 396, NOW)!;
assert.equal(s.sameDate, true);
assert.equal(s.burst, null);

// Too few dates, garbage and future dates.
assert.equal(publishingPace(new Map([["https://ex.com/a", "2026-01-01"]]), 1, NOW), null);
assert.equal(publishingPace(new Map(Array.from({ length: 30 }, (_, i) => [`https://ex.com/${i}`, i % 2 ? "nope" : "2099-01-01"])), 30, NOW), null);

// readSitemaps keeps <lastmod> per URL, on the site's origin.
globalThis.fetch = (async () =>
  new Response(
    `<?xml version="1.0"?><urlset><url><loc>https://www.ex.com/a</loc><lastmod>2026-11-02</lastmod></url><url><loc>https://ex.com/b</loc></url><url>\n<lastmod>2026-10-01T10:00:00Z</lastmod><loc><![CDATA[https://ex.com/c]]></loc></url></urlset>`,
    { headers: { "content-type": "application/xml" } },
  )) as typeof fetch;
const { readSitemaps } = await import("../src/lib/check/crawl");
const r = await readSitemaps(["https://ex.com/sitemap.xml"], "https://ex.com");
assert.equal(r.count, 3);
assert.equal(r.lastmods.get("https://ex.com/a"), "2026-11-02");
assert.equal(r.lastmods.get("https://ex.com/c"), "2026-10-01T10:00:00Z");
assert.equal(r.lastmods.has("https://ex.com/b"), false);

console.log("publishing pace ok");
