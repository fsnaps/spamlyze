import "server-only";
import { CrawlError, botChallengeMessage, discoverSite, probeCrawlable, type SiteDiscovery } from "@/lib/check/crawl";
import { testSiteAccess, type AccessTest } from "@/lib/check/access-test";
import { FetchBlockedError } from "@/lib/check/safe-fetch";
import { takeAccessTestQuota } from "@/lib/check/guard";
import { createDeepReport } from "@/lib/deep/job";
import { recordCheckoutBlock } from "@/lib/deep/blocks";
import { site } from "@/lib/site";
import { track } from "@/lib/stats";
import { deepPricing, tierFor, tierMaxPages, type DeepPricing, type DeepTier } from "@/lib/pricing";
import { stripe } from "@/lib/stripe";
import { hasDeepReport } from "@/lib/check/history";
import { monitoringEnabled } from "@/lib/monitoring/config";
import { discountedCents } from "@/lib/monitoring/plans";
import type { Acquisition } from "@/lib/ads/source";
import { visitorDiscount, visitorReward } from "@/lib/referrals/visitor";
import { percentCoupon } from "@/lib/referrals/stripe";
import type { CheckoutReward, FriendDiscount } from "@/lib/referrals/program";

export type AccessResult =
  | { ok: true; site: SiteDiscovery; test: AccessTest | null }
  | { ok: false; error: string; reason: "robots" | "challenge" | "unreachable" | "invalid"; test?: AccessTest };

/**
 * Before taking payment: loads the homepage, robots.txt and sitemaps, then runs the free access test
 * (up to ~100 pages at the crawl's pace). No Claude call. Past the daily caps of the access test, falls
 * back to the light 4-page probe rather than refusing a sale. With `full: false`, only the 4-page probe:
 * the checkout uses that to show the price at once, while the form runs the full test alongside.
 */
export async function checkSiteAccess(url: URL, ip: string, { full = true, recordOthers = true }: { full?: boolean; recordOthers?: boolean } = {}): Promise<AccessResult> {
  const host = url.hostname;
  let found: SiteDiscovery;
  try {
    found = await discoverSite(url);
  } catch (err) {
    const error =
      err instanceof FetchBlockedError || err instanceof CrawlError ? err.message : "We couldn't load your homepage. Is the site online?";
    // An invalid address isn't worth listing: only sites we found but couldn't crawl.
    if (err instanceof FetchBlockedError) return { ok: false, error, reason: "invalid" };
    const reason = /anti-bot/.test(error) ? "challenge" : "unreachable";
    if (recordOthers) await recordCheckoutBlock(host, reason, error);
    return { ok: false, error, reason };
  }
  if (found.robotsBlocked) {
    const error = `${host} blocks crawlers in its robots.txt, so we can't analyze it.`;
    if (recordOthers) await recordCheckoutBlock(host, "robots", error);
    return { ok: false, error, reason: "robots" };
  }
  if (full && (await takeAccessTestQuota(ip, host))) {
    const test = await testSiteAccess(found);
    await track({ accessTests: 1, ...(!test.ok && { accessTestsBlocked: 1 }) });
    if (!test.ok) {
      const error = test.message ?? botChallengeMessage(host);
      await recordCheckoutBlock(host, "challenge", `${error} (access test: ${test.challenged} of ${test.tried} pages challenged, first at request ${test.firstChallengeAt})`);
      return { ok: false, error, reason: "challenge", test };
    }
    return { ok: true, site: found, test };
  }
  // Some firewalls let the homepage through and challenge every other page: check before charging.
  if ((await probeCrawlable(found)).blocked) {
    const error = botChallengeMessage(host);
    await recordCheckoutBlock(host, "challenge", error);
    return { ok: false, error, reason: "challenge" };
  }
  return { ok: true, site: found, test: null };
}

/** A priced offer for every size that fits the site, each with its Stripe session. */
export async function buildQuote(
  url: URL,
  sitemapUrlCount: number | null,
  large: boolean,
  acquisition?: Acquisition,
  /** The failed report this purchase replaces ("Test access again"), for /admin. */
  retryOf?: string,
  fromTrafficDrop?: boolean,
  gscCarry?: string,
) {
  // The tier that fits the site's size is recommended and pre-selected; the buyer can still pick a
  // smaller one (never a larger one than the site needs). Without a count, 100 or 500 pages, 100 by default.
  const counted = typeof sitemapUrlCount === "number" && sitemapUrlCount > 0;
  const recommended = tierFor(sitemapUrlCount, large);
  const tiers = sizeChoices(counted ? recommended : "large");
  // A second Deep Report of the same site is never refused (it's paid for), but the form suggests
  // Monitoring first. Checked before createOffer, which adds a pending report of this domain.
  const repeat = monitoringEnabled() && (await hasDeepReport(url.hostname.toLowerCase().replace(/^www\./, "")));
  // A referral reward they activated, or a newcomer who came through a customer's referral link.
  const reward = await visitorReward("deep");
  const referral = reward ? null : await visitorDiscount(url.hostname.toLowerCase().replace(/^www\./, ""));
  const options = await Promise.all(tiers.map((t) => createOffer(url, t, sitemapUrlCount, acquisition, retryOf, referral, reward, fromTrafficDrop, gscCarry)));
  const offer = options.find((o) => o.tier === recommended) ?? options[0];
  await track({ deepCheckouts: 1, ...(acquisition && { adsDeepCheckouts: 1 }), ...(fromTrafficDrop && { dropCheckouts: 1 }), ...(fromTrafficDrop && acquisition && { adsDropCheckouts: 1 }) });
  // The form shows this before sending the buyer to Stripe: every size, the right one pre-selected.
  return {
    ...offer,
    // null: no sitemap, 0: a sitemap we couldn't read. Either way we couldn't count.
    sitemapUrlCount,
    domain: url.hostname,
    options,
    ...(repeat && { monitoringSuggested: true }),
  };
}

/** Every tier up to `top`, smallest first. */
const sizeChoices = (top: DeepTier): DeepTier[] =>
  top === "xl" ? ["small", "large", "xl"] : top === "large" ? ["small", "large"] : ["small"];

/** A pending Deep Report and its Stripe session, for one size tier. */
async function createOffer(url: URL, tier: DeepTier, sitemapUrlCount: number | null, acquisition?: Acquisition, retryOf?: string, referral?: FriendDiscount | null, reward?: CheckoutReward | null, fromTrafficDrop?: boolean, gscCarry?: string) {
  const maxPages = tierMaxPages(tier);
  // Priced at request time, so a promo starts and ends on schedule without a redeploy.
  let pricing: Pick<DeepPricing, "cents" | "regularCents" | "promo"> = deepPricing(Date.now(), tier);
  let promo = pricing.promo;
  // A referral discount and a sale don't add up: the better of the two applies. The referral counts either
  // way, and a reward that loses to a sale isn't spent.
  let discount: { coupon: string } | { promotion_code: string } | null = null;
  const percentOff = reward?.percentOff ?? referral?.percentOff ?? 0;
  if (percentOff > (promo?.percentOff ?? 0)) {
    try {
      discount = reward ? { promotion_code: reward.promotionCodeId } : { coupon: await percentCoupon("friend", percentOff) };
      promo = null;
      pricing = { cents: discountedCents(pricing.regularCents, percentOff), regularCents: pricing.regularCents, promo: null };
    } catch (err) {
      // Without its coupon, the price shown and paid is the usual one.
      console.error("referral coupon failed", err instanceof Error ? err.message : err);
    }
  }
  const id = await createDeepReport(url, {
    tier,
    maxPages,
    priceCents: pricing.cents,
    sitemapUrlCountAtCheckout: sitemapUrlCount,
    ...(acquisition && { acquisition }),
    ...(retryOf && { retryOf }),
    ...(fromTrafficDrop && { fromTrafficDrop }),
    ...(gscCarry && { gscCarry }),
  });
  const found =
    sitemapUrlCount === null
      ? "No sitemap found"
      : `${sitemapUrlCount.toLocaleString("en-US")} page${sitemapUrlCount === 1 ? "" : "s"} found in your sitemap`;
  const session = await stripe().checkout.sessions.create({
    mode: "payment",
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          // Stripe takes a referral discount off by itself.
          unit_amount: discount ? pricing.regularCents : pricing.cents,
          product_data: {
            name: `Spamlyze Deep Report, up to ${maxPages.toLocaleString("en-US")} pages${promo ? ` (${promo.label} -${promo.percentOff}%)` : ""}`,
            description: `Page-by-page spam risk analysis of ${url.hostname}. ${found}.`,
          },
        },
      },
    ],
    metadata: {
      deepId: id,
      domain: url.hostname,
      tier,
      sitemapUrls: String(sitemapUrlCount ?? "none"),
      ...(promo && { promo: `${promo.label} -${promo.percentOff}%` }),
      ...(acquisition && { acquisition }),
      ...(retryOf && { retryOf }),
      ...(referral && { referralCode: referral.code }),
    },
    payment_intent_data: { metadata: { deepId: id, domain: url.hostname } },
    // One or the other, says Stripe.
    ...(discount ? { discounts: [discount] } : { allow_promotion_codes: true }),
    success_url: `${site.url}/deep/${id}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${site.url}/?canceled=1#deep-report`,
  });
  return {
    url: session.url,
    cents: pricing.cents,
    regularCents: pricing.regularCents,
    promo: discount ? { label: "Referral", percentOff } : promo ? { label: promo.label, percentOff: promo.percentOff } : null,
    tier,
    maxPages,
  };
}
