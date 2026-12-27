import { botChallengeMessage, mapLimit, spreadSample, type SiteDiscovery } from "./crawl";
import { FetchBlockedError, safeFetch } from "./safe-fetch";

/**
 * Free access test, run before taking payment for a Deep Report (and on a report that failed
 * behind a firewall). No Claude call: it only loads pages the way the crawl will.
 *
 * Many firewalls (Vercel, Cloudflare rate limiting rules...) let the first requests through and
 * only start answering with a challenge after a burst. So the test loads up to ACCESS_TEST_PAGES
 * pages at the same pace as the crawl, not just a handful. What it can't see: a rule that only
 * reacts after more requests than the test sends, or over a longer window. The crawl can still be
 * blocked then, and the report is refunded automatically.
 */
export const ACCESS_TEST_PAGES = Math.max(4, Number(process.env.ACCESS_TEST_PAGES ?? 100) || 100);
/** Same parallelism as the Deep Report crawl, so the test hits the site as hard as the crawl will. */
const CONCURRENCY = 6;
const PAGE_TIMEOUT_MS = 8000;
/** The whole test stays well under a request timeout. */
const TOTAL_MS = 30_000;
/** A challenge page is small: no need to download whole pages to test access. */
const MAX_BYTES = 64_000;
/** Enough challenged pages to call the site blocked: stop sending requests from there. */
const STOP_AFTER_CHALLENGES = 5;

export type AccessTest = {
  ok: boolean;
  /** Pages requested (homepage not included). */
  tried: number;
  loaded: number;
  challenged: number;
  /** Rate-limited answers (HTTP 429): the crawl slows down and retries those, so not a block. */
  rateLimited: number;
  /** Request number of the first challenge, 1-based: low means always blocked, high means a rate rule. */
  firstChallengeAt: number | null;
  /** Shown to the buyer when ok is false. */
  message: string | null;
};

export function accessBlocked(tried: number, challenged: number): boolean {
  if (challenged === 0) return false;
  // A handful of pages: half of them challenged is a block. A burst: a few challenges already are,
  // because a rate rule challenges every page after its threshold and the crawl sends many more.
  return tried <= 8 ? challenged * 2 >= tried : challenged >= 3;
}

export async function testSiteAccess(site: SiteDiscovery, pages = ACCESS_TEST_PAGES): Promise<AccessTest> {
  const host = new URL(site.origin).hostname;
  const picks = spreadSample(site.pool, pages);
  if (!picks.length) {
    const blocked = site.sitemapChallenged;
    return { ok: !blocked, tried: 0, loaded: 0, challenged: 0, rateLimited: 0, firstChallengeAt: null, message: blocked ? botChallengeMessage(host) : null };
  }
  const deadline = Date.now() + TOTAL_MS;
  let sent = 0;
  let loaded = 0;
  let challenged = 0;
  let rateLimited = 0;
  let firstChallengeAt: number | null = null;
  await mapLimit(picks, CONCURRENCY, async (url) => {
    if (challenged >= STOP_AFTER_CHALLENGES || Date.now() > deadline) return;
    const n = ++sent;
    try {
      const res = await safeFetch(url, PAGE_TIMEOUT_MS, MAX_BYTES);
      if (res.challenged) {
        challenged++;
        firstChallengeAt = firstChallengeAt === null ? n : Math.min(firstChallengeAt, n);
      } else if (res.status === 429) rateLimited++;
      else if (res.status < 400) loaded++;
    } catch (err) {
      // Timeouts and network errors are retried by the crawl: they don't make a site blocked.
      if (err instanceof FetchBlockedError) return;
    }
  });
  const blocked = accessBlocked(sent, challenged) || (site.sitemapChallenged && loaded === 0);
  return {
    ok: !blocked,
    tried: sent,
    loaded,
    challenged,
    rateLimited,
    firstChallengeAt,
    message: blocked ? botChallengeMessage(host) : null,
  };
}
