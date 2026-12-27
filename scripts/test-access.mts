// The free access test before a Deep Report payment: catches firewalls that only challenge after a
// burst of requests, without any Claude call. Fake site, fake DNS. Run: npm run test:access
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(dns as any).lookup = async () => [{ address: "93.184.215.14", family: 4 }];
syncBuiltinESMExports();

const { testSiteAccess, accessBlocked } = await import("../src/lib/check/access-test");
type Site = Parameters<typeof testSiteAccess>[0];

const page = () => new Response("<html><body><h1>Hi</h1></body></html>", { headers: { "content-type": "text/html" } });
const challenge = () =>
  new Response("<html><title>Vercel Security Checkpoint</title></html>", {
    status: 429,
    headers: { "content-type": "text/html", "x-vercel-mitigated": "challenge" },
  });

let requests = 0;
let behaviour: (n: number) => Response = page;
globalThis.fetch = (async () => behaviour(++requests)) as typeof fetch;

const site = (n: number, extra: Partial<Site> = {}): Site => ({
  origin: "https://shop.test",
  homepage: {} as Site["homepage"],
  robotsBlocked: false,
  sitemapUrlCount: n,
  sitemapUrls: [],
  sitemapStatus: "found",
  sitemapErrors: [],
  sitemapChallenged: false,
  pool: Array.from({ length: n }, (_, i) => `https://shop.test/p/${i}`),
  ...extra,
});

// Open site: up to 100 pages loaded, no challenge.
requests = 0;
let t = await testSiteAccess(site(856));
assert.equal(t.ok, true);
assert.equal(t.tried, 100, "a burst of 100 pages, like the start of the crawl");
assert.equal(t.loaded, 100);

// Rate rule: the first 60 requests go through, then everything is challenged (the miracleparade.com case).
requests = 0;
behaviour = (n) => (n > 60 ? challenge() : page());
t = await testSiteAccess(site(856));
assert.equal(t.ok, false, "a firewall that reacts after a burst is caught before payment");
assert.ok(t.firstChallengeAt! > 55, `first challenge late in the burst (${t.firstChallengeAt})`);
assert.ok(t.tried < 100, "stops sending requests once the block is clear");
assert.match(t.message!, /SpamlyzeBot/);

// Everything challenged but the homepage.
requests = 0;
behaviour = challenge;
t = await testSiteAccess(site(40));
assert.equal(t.ok, false);
assert.ok(t.tried <= 12, `stops early (${t.tried} requests)`);

// A threshold above what the test sends is not seen: honest limit, the crawl can still be refunded.
requests = 0;
behaviour = (n) => (n > 150 ? challenge() : page());
t = await testSiteAccess(site(856));
assert.equal(t.ok, true);

// Small site: every page tested, one challenged page out of 30 isn't a block.
requests = 0;
behaviour = (n) => (n === 7 ? challenge() : page());
t = await testSiteAccess(site(30));
assert.equal(t.ok, true);
assert.equal(t.tried, 30);

// Plain 429 (no challenge): the crawl slows down and retries, not a block.
requests = 0;
behaviour = (n) => (n % 3 === 0 ? new Response("slow down", { status: 429 }) : page());
t = await testSiteAccess(site(90));
assert.equal(t.ok, true);
assert.ok(t.rateLimited > 0);

// No other page than the homepage, sitemap challenged: blocked.
t = await testSiteAccess(site(0, { sitemapChallenged: true }));
assert.equal(t.ok, false);

assert.equal(accessBlocked(4, 2), true);
assert.equal(accessBlocked(4, 1), false);
assert.equal(accessBlocked(100, 2), false);
assert.equal(accessBlocked(100, 3), true);

console.log("access test: ok");
