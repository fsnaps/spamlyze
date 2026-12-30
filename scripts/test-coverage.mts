// Pure checks of the Quick Check headline: a sample score never leads unless every page was checked.
import assert from "node:assert/strict";
import { coverage, quickHeadline } from "../src/lib/check/coverage";

const partial = coverage(15, { sitemapUrlCount: 399, knownPageCount: 400 });
assert.equal(partial.complete, false);
let h = quickHeadline(15, partial, 0);
assert.equal(h.scoreIsVerdict, false);
assert.equal(h.title, "No major warning sign on the 15 pages we checked");
assert.equal(h.detail, "385 of your 400 pages weren't checked, so this doesn't clear the rest of your site.");
h = quickHeadline(15, partial, 2);
assert.equal(h.title, "2 warning signs on the 15 pages we checked");
assert.match(h.detail, /can't tell how far these go/);

const unknown = coverage(15, { sitemapUrlCount: null, knownPageCount: null });
h = quickHeadline(15, unknown, 1);
assert.equal(h.scoreIsVerdict, false);
assert.equal(h.title, "1 warning sign on the 15 pages we checked");
assert.match(h.detail, /no sitemap/);

const whole = coverage(12, { sitemapUrlCount: 11, knownPageCount: 12 });
assert.equal(quickHeadline(12, whole, 0).scoreIsVerdict, true);
console.log("coverage headline: ok");

// How far to trust the score, by site size (a Quick Check always samples 15 pages).
const sized = (total: number) => coverage(15, { sitemapUrlCount: total - 1, knownPageCount: total });
for (const [total, confidence, percent] of [
  [15, "whole", "100%"],
  [150, "sample", "10%"],
  [151, "low", "9.9%"],
  [500, "low", "3%"],
  [501, "none", "3%"],
  [3449, "none", "0.4%"],
  [40_000, "none", "<0.1%"],
] as const) {
  const c = sized(total);
  assert.equal(c.confidence, confidence, `${total} pages`);
  assert.equal(c.percent, percent, `${total} pages`);
}
assert.equal(unknown.confidence, "sample");
assert.equal(quickHeadline(15, sized(150), 0).scoreWarning, null);
assert.match(quickHeadline(15, sized(400), 0).scoreWarning!, /3\.8% of your site.*may be wrong/);
assert.equal(quickHeadline(15, sized(400), 0).showScore, true);
h = quickHeadline(15, sized(3449), 0);
assert.equal(h.showScore, false);
assert.equal(h.title, "We checked 0.4% of your site. That's not enough to say it's safe.");
// Warning signs found on a huge site must stay in the headline.
assert.equal(quickHeadline(15, sized(3449), 2).title, "2 warning signs already, on just 0.4% of your site");
console.log("coverage confidence: ok");

// Deep Report on a site bigger than the size bought.
const { partialReview } = await import("../src/lib/deep/partial");
assert.equal(partialReview({ maxPages: 500, sitemapUrlCount: 400 }, 390), null, "pages that failed to load aren't a size limit");
assert.equal(partialReview({ maxPages: 500, sitemapUrlCount: null }, 90), null);
assert.equal(partialReview({ maxPages: 500, sitemapUrlCount: 510 }, 560), null);
const xl = partialReview({ maxPages: 2500, sitemapUrlCount: 3449 }, 2500)!;
assert.equal(xl.most, true);
assert.equal(xl.title, "2,500 of your 3,449 pages reviewed (72%). About 949 pages weren't reviewed.");
const tiny = partialReview({ maxPages: 100, sitemapUrlCount: 3449 }, 100)!;
assert.equal(tiny.most, false);
assert.equal(tiny.percent, "2.9%");
console.log("deep report partial review: ok");
