import "server-only";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { db } from "@/lib/firebase-admin";
import { CrawlError, botChallengeMessage, discoverSite, probeCrawlable } from "@/lib/check/crawl";
import { FetchBlockedError, normalizeInputUrl } from "@/lib/check/safe-fetch";
import { createSubscriberReport, deleteUnstartedReport, startSubscriberReport } from "@/lib/deep/job";
import type { DeepReport } from "@/lib/deep/types";
import { notifyAdmin } from "@/lib/notify";
import { site as brand } from "@/lib/site";
import { today } from "@/lib/stats";
import { addSite, isLive, siteDomain, SiteLimitReached, sitesFor, subscriptionsFor, type MonitoredSite, type MonitoringSubscription } from "./store";

// A subscriber adds a site from the dashboard. It starts from the Deep Report they just bought for
// it when there is one, and from a new one, included in the subscription, otherwise.
// A new report costs real Claude credits: there is one per site added, and a site can't be removed
// or swapped from the dashboard, so the plan's number of sites is also the cap on those reports.

/** A finished Deep Report this recent is a good enough starting point. */
const REUSE_DAYS = 30;
/** Addresses a customer can submit per day: each one makes us load pages of a site. */
const TRIES_PER_DAY = 20;

/** A message for the customer. */
export class AddSiteError extends Error {}

/** Sites the plan still has room for. */
export const roomLeft = (subscription: Pick<MonitoringSubscription, "sites">, sites: Pick<MonitoredSite, "status">[]) =>
  Math.max(0, subscription.sites - sites.filter((s) => s.status === "active").length);

/** The customer's latest finished report of this domain, if it covers what the plan follows. */
async function recentReport(email: string, domain: string, maxPages: number): Promise<string | null> {
  const snap = await db().collection("deepReports").where("domain", "==", domain).select("email", "status", "robotsBlocked", "finishedAt", "maxPages", "sitemapUrlCount").get();
  const since = Date.now() - REUSE_DAYS * 86_400_000;
  const found = snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as DeepReport) }))
    .filter((r) => {
      const covered = r.maxPages ?? 500;
      const wholeSite = r.sitemapUrlCount ? r.sitemapUrlCount < covered : false;
      return (
        r.email?.toLowerCase() === email && r.status === "done" && !r.robotsBlocked && (r.finishedAt?.toMillis() ?? 0) >= since && (covered >= maxPages || wholeSite)
      );
    })
    .sort((a, b) => b.finishedAt!.toMillis() - a.finishedAt!.toMillis());
  return found[0]?.id ?? null;
}

async function countTry(subscriptionId: string) {
  const ref = db().collection("rateLimits").doc(`monitoring_add_${subscriptionId}_${today()}`);
  const allowed = await db().runTransaction(async (tx) => {
    const count = ((await tx.get(ref)).get("count") as number) ?? 0;
    if (count >= TRIES_PER_DAY) return false;
    tx.set(ref, { count: FieldValue.increment(1), expiresAt: Timestamp.fromMillis(Date.now() + 2 * 86_400_000) }, { merge: true });
    return true;
  });
  if (!allowed) throw new AddSiteError("Too many attempts today. Please try again tomorrow.");
}

/** Makes sure we can read the site before its place in the plan is used. */
async function checkReadable(url: URL) {
  let blocked: string | null = null;
  try {
    const found = await discoverSite(url);
    if (found.robotsBlocked) blocked = `${url.hostname} blocks crawlers in its robots.txt, so we can't analyze it.`;
    else if ((await probeCrawlable(found)).blocked) blocked = botChallengeMessage(url.hostname);
  } catch (err) {
    blocked = err instanceof FetchBlockedError || err instanceof CrawlError ? err.message : "We couldn't load your homepage. Is the site online?";
  }
  if (blocked) throw new AddSiteError(blocked);
}

/** Adds a site to the customer's live subscription and returns its id. Throws AddSiteError with a message to show. */
export async function addCustomerSite(emailInput: string, address: string): Promise<string> {
  const email = emailInput.trim().toLowerCase();
  const subscription = (await subscriptionsFor(email)).find((s) => isLive(s.status));
  if (!subscription) throw new AddSiteError("You don't have an active Monitoring subscription.");
  // A new site starts a Deep Report (real Claude credits): not while the card is being retried.
  if (subscription.status === "past_due") throw new AddSiteError("Your last payment failed. Please update your card before adding a site.");
  let url: URL;
  try {
    url = normalizeInputUrl(address);
  } catch (err) {
    throw new AddSiteError(err instanceof Error ? err.message : "That doesn't look like a valid website address.");
  }
  const domain = siteDomain(url.hostname);
  const sites = await sitesFor(subscription.id);
  const known = sites.find((s) => s.domain === domain);
  if (known?.status === "active") return known.id;
  if (known) throw new AddSiteError(`${domain} is already on your account, but paused: your plan has no room for it.`);
  const full = `Your plan follows ${subscription.sites === 1 ? "1 site" : `${subscription.sites} sites`}, and you've added ${subscription.sites === 1 ? "it" : "them all"}.`;
  if (!roomLeft(subscription, sites)) throw new AddSiteError(full);
  await countTry(subscription.id);

  const reused = await recentReport(email, domain, subscription.pagesPerSite);
  if (!reused) await checkReadable(url);
  // The report exists before the site but starts after it: no run without a place in the plan.
  const deepId = reused ?? (await createSubscriberReport(url, subscription.pagesPerSite));
  let added: { id: string; created: boolean };
  try {
    added = await addSite(subscription.id, domain, deepId);
  } catch (err) {
    if (!reused) await deleteUnstartedReport(deepId);
    if (err instanceof SiteLimitReached) throw new AddSiteError(full);
    throw err;
  }
  // Sent twice at once: the first one won, its report is the one that runs.
  if (!added.created) {
    if (!reused) await deleteUnstartedReport(deepId);
    return added.id;
  }
  if (!reused) await startSubscriberReport(deepId, email);
  await notifyAdmin(
    "deep",
    `Monitoring site added: ${domain}`,
    [`Customer: ${email}`, reused ? "Starts from the Deep Report they already had." : `First Deep Report started (up to ${subscription.pagesPerSite.toLocaleString("en-US")} pages).`],
    `${brand.url}/deep/${deepId}`,
  );
  return added.id;
}
