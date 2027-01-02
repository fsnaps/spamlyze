import "server-only";
import { introduce, recordPurchase } from "@/lib/referrals/program";
import { referralBlock } from "@/lib/referrals/emails";
import { randomBytes } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { db } from "@/lib/firebase-admin";
import { CrawlError, botChallengeMessage, discoverSite, fetchPage, mapLimit, spreadSample, type PageData } from "@/lib/check/crawl";
import { FetchBlockedError } from "@/lib/check/safe-fetch";
import { computeMetrics } from "@/lib/check/metrics";
import { pageKey, type GscData, type PageLoss } from "@/lib/gsc/data";
import { getRankingUpdates } from "@/lib/gsc/update-feed";
import { indexCoverage, pack, unpack, type GscPageRow } from "@/lib/gsc/signals";
import { domainHistory } from "@/lib/check/domain-history";
import { publishingPace } from "./publishing";
import { stripe } from "@/lib/stripe";
import { buildSummaryInput, ClaudeOutageError, DEEP_MODEL, judgePages, matchPages, synthesize, type PageVerdict } from "./analyze";
import { monitoringReminderMinScore, scheduleMonitoringReminder, sendDeepBlocked, sendDeepReady, sendDeepStarted } from "./emails";
import { monitoringUpsellFor } from "@/lib/monitoring/upsell";
import { offerHours } from "@/lib/monitoring/plans";
import { followUpCostUsd, monthSpendUsd, recordSpend, siteBudgetUsd } from "@/lib/monitoring/spend";
import { contentPrint } from "./print";
import { enqueueDeepStep } from "./tasks";
import { gscEnabled } from "@/lib/gsc/oauth";
import { refundCharge } from "@/lib/api/credits";
import { queueReportEvent } from "@/lib/api/webhook-events";
import { recordApiClaudeCost } from "@/lib/api/costs";
import { notifyAdmin } from "@/lib/notify";
import { alertClaudeOutage } from "@/lib/claude-outage";
import { cancelFollowUp, cancelFollowUpsForDomain } from "@/lib/check/follow-up";
import { site } from "@/lib/site";
import { track } from "@/lib/stats";
import { LARGE_TIER_MAX_PAGES, tierOfMaxPages } from "@/lib/pricing";
import { partialReview } from "./partial";
import type { DeepPage, DeepReport } from "./types";
import { AD_SOURCE } from "@/lib/ads/source";

/** Pages analyzed, homepage included: set by the tier paid for (older reports: 500). */
const maxPagesOf = (r: DeepReport) => r.maxPages ?? LARGE_TIER_MAX_PAGES;
/**
 * Losing pages crawled first, before the sitemap sample: at least MAX_GSC_EXTRA, up to half the tier,
 * so a big site reviewed on 500 pages (or 2,500) still spends most of them where it lost clicks.
 */
const gscFirstOf = (r: DeepReport) => Math.min(maxPagesOf(r) - 1, Math.max(MAX_GSC_EXTRA, Math.floor(maxPagesOf(r) / 2)));
/** Losing pages that may be crawled on top of a finished crawl: 20% of the tier, at most MAX_GSC_EXTRA. */
const gscExtraOf = (r: DeepReport) => Math.min(MAX_GSC_EXTRA, Math.floor(maxPagesOf(r) / 5));
const CRAWL_PER_STEP = 30;
const CRAWL_CONCURRENCY = 6;
const CRAWL_TIMEOUT_MS = 10_000;
/** Second chance for pages that timed out or were rate-limited: slower, one small batch per step. */
const RETRY_PER_STEP = 8;
const RETRY_CONCURRENCY = 2;
const RETRY_TIMEOUT_MS = 15_000;
const RETRYABLE = /^(timeout|network|http_429|http_5\d\d)$/;
const JUDGE_BATCH = 15;
const JUDGE_BATCHES_PER_STEP = 2;
/** Big reports (XL tier) review more pages per step, in parallel: same time per step, half the steps. */
const judgeBatchesPerStep = (r: DeepReport) => (maxPagesOf(r) > LARGE_TIER_MAX_PAGES ? 4 : JUDGE_BATCHES_PER_STEP);
/** Flagged pages matched to an action per Claude call, and calls per step, in parallel. */
const MATCH_BATCH = 60;
const MATCH_BATCHES_PER_STEP = 4;
const LEASE_MS = 75_000;
const MAX_FAILURES = 5;
/**
 * Claude API out of credits or overloaded: the step waits and tries again, longer each time, without
 * counting as a failure. Past OUTAGE_MAX_MS the report fails and is refunded like any other.
 */
const OUTAGE_BACKOFF_MS = [60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000, 20 * 60_000, 30 * 60_000];
const OUTAGE_MAX_MS = 12 * 60 * 60_000;
/** Losing pages from Search Console put first in any tier, and the most added on top of a finished crawl. */
const MAX_GSC_EXTRA = 100;
const DEEP_SITEMAP_LIMITS = { maxFiles: 220, maxUrls: 20_000, childrenPerIndex: 200, timeoutMs: 20_000, maxBytes: 15_000_000, concurrency: 8, budgetMs: 120_000 };

/**
 * A report is only worth delivering if we could read enough of the site. Below this, the job
 * fails (refund + admin alert) instead of handing over a report built on a handful of pages.
 */
export function lowCoverage(planned: number, crawled: number): boolean {
  if (planned < 10) return false;
  return crawled < Math.max(8, Math.ceil(planned * 0.3));
}

const reports = () => db().collection("deepReports");
const pagesOf = (id: string) => reports().doc(id).collection("pages");
/** Large lists kept beside a report (gzipped JSON): "sitemap" (page keys) and "gscPages" (GscPageRow[]). */
const extraOf = (id: string) => reports().doc(id).collection("extra");
const RAW_GSC_DAYS = 30;
const HISTORY_BUDGET_MS = 20_000;
const expired = (snap: FirebaseFirestore.DocumentSnapshot) => ((snap.get("expiresAt") as Timestamp | undefined)?.toMillis() ?? Infinity) < Date.now();

export function isDeepId(id: string) {
  return /^[A-Za-z0-9_-]{16,40}$/.test(id);
}

export async function createDeepReport(
  url: URL,
  plan: Pick<DeepReport, "tier" | "maxPages" | "priceCents" | "sitemapUrlCountAtCheckout" | "acquisition" | "retryOf" | "fromTrafficDrop" | "gscCarry"> = {},
): Promise<string> {
  const id = randomBytes(16).toString("base64url");
  await reports()
    .doc(id)
    .set({
      status: "awaiting_payment",
      phase: "discover",
      inputUrl: url.toString(),
      domain: url.hostname.toLowerCase().replace(/^www\./, ""),
      ...plan,
      createdAt: FieldValue.serverTimestamp(),
    });
  return id;
}

/**
 * Starts a free test report (admin only, no Stripe): same job as a paid one, flagged `test`,
 * so nothing to refund if it fails. The caller checks the admin session and the daily cap.
 */
export async function startTestDeepReport(url: URL, maxPages: number, email: string): Promise<string> {
  const id = await createDeepReport(url, { tier: tierOfMaxPages(maxPages), maxPages, priceCents: 0 });
  await reports().doc(id).update({ status: "running", test: true, email, paidAt: FieldValue.serverTimestamp(), failures: 0 });
  await enqueueDeepStep(id, 0);
  return id;
}

/**
 * The first report of a site a Monitoring subscriber adds. Created first, started once the site has
 * its place in the plan (startSubscriberReport), or deleted. No paidAt: nothing was bought, so it
 * gives no first month offer.
 */
export async function createSubscriberReport(url: URL, maxPages: number): Promise<string> {
  const id = await createDeepReport(url, { tier: tierOfMaxPages(maxPages), maxPages, priceCents: 0 });
  await reports().doc(id).update({ source: "monitoring" });
  return id;
}

export async function startSubscriberReport(id: string, email: string) {
  await reports().doc(id).update({ status: "running", email, startedAt: FieldValue.serverTimestamp(), failures: 0 });
  await enqueueDeepStep(id, 0);
}

/**
 * Verdicts of the previous report for the pages that read exactly the same now, by page index. Pages the
 * owner has a note on are always read again: the note may change the verdict.
 */
async function unchangedVerdicts(previousDeepId: string, pages: DeepPage[], notes?: Map<string, string>): Promise<Map<number, PageVerdict>> {
  const col = pagesOf(previousDeepId);
  // Matched by page key: the same page may be written with or without www or the final slash.
  const ids = new Map((await col.select("url").get()).docs.map((d) => [pageKey(d.get("url")), d.id]));
  const wanted = [...new Set(pages.map((p) => ids.get(pageKey(p.url))).filter((x): x is string => Boolean(x)))];
  const before = new Map<string, DeepPage>();
  for (const d of wanted.length ? await db().getAll(...wanted.map((x) => col.doc(x))) : []) {
    if (d.exists) before.set(pageKey(d.get("url")), d.data() as DeepPage);
  }
  const kept = new Map<number, PageVerdict>();
  for (const page of pages) {
    const key = pageKey(page.url);
    const prev = before.get(key);
    if (!prev?.verdict || notes?.has(key)) continue;
    if (contentPrint(prev) === contentPrint(page)) kept.set(page.index, { ...prev.verdict, url: page.url });
  }
  return kept;
}

/**
 * An automatic follow-up, once its pages are loaded and before any Claude call: ends it when nothing changed
 * since the previous report (unless a Google update is the reason to look again), and holds it when reading
 * the changed pages could take the site past its monthly budget. Null: go on.
 */
async function endFollowUpEarly(id: string, r: DeepReport & { followUp: NonNullable<DeepReport["followUp"]>; siteId: string; previousDeepId: string }): Promise<Patch | null> {
  const [previous, pages, notes] = await Promise.all([getDeepReport(r.previousDeepId), getDeepPages(id), followedPageNotes(r.siteId)]);
  const same = await unchangedVerdicts(r.previousDeepId, pages);
  const gone = (x: DeepReport | null) => (x?.crawlErrors?.http_404 ?? 0) + (x?.crawlErrors?.http_410 ?? 0);
  // Only a site reviewed in full tells which pages left it: a sample moves on its own.
  const listed = new Set((r.urls ?? []).map(pageKey));
  const wholeSite = listed.size < maxPagesOf(r);
  const removed = gone(r) > gone(previous) || (wholeSite && (previous?.urls ?? []).some((u) => !listed.has(pageKey(u))));
  if (r.followUp.reason !== "update" && same.size === pages.length && !removed) {
    return { status: "done", phase: "done", unchanged: true, finishedAt: FieldValue.serverTimestamp() };
  }
  // Pages the owner left a note on are read again even when they didn't change.
  const toRead = pages.filter((p) => !same.has(p.index) || notes.has(pageKey(p.url))).length;
  const [spent, cost] = [await monthSpendUsd(r.siteId), followUpCostUsd(toRead)];
  if (spent + cost <= siteBudgetUsd()) return null;
  await notifyAdmin(
    "deep",
    `Monitoring: follow-up of ${r.domain} on hold`,
    [
      `${toRead} of ${pages.length} pages to read again: about $${cost.toFixed(2)} in Claude calls, with $${spent.toFixed(2)} already spent this month (budget $${siteBudgetUsd().toFixed(2)}).`,
      "Nothing was sent to Claude and the customer keeps their current report. The follow-up button on the admin page runs it anyway.",
    ],
    `${site.url}/admin/monitoring`,
  );
  return { status: "failed", error: "On hold: over the site's monthly budget." };
}

/** What we know about a followed site (monitoring/memory.ts), loaded lazily: that module imports this one. */
async function followedSiteMemory(siteId: string) {
  return (await import("@/lib/monitoring/memory")).siteMemory(siteId);
}
async function followedPageNotes(siteId: string) {
  const { ownerPageNotes, siteMemory } = await import("@/lib/monitoring/memory");
  return ownerPageNotes(await siteMemory(siteId));
}

/**
 * A new analysis of a Monitoring site. The previous report stays as it is; the new one starts from its
 * plan, so actions keep their ids, and from its Search Console data. Started with startSubscriberReport.
 */
export async function createFollowUpReport(siteId: string, previousDeepId: string, previous: DeepReport, maxPages: number, followUp?: DeepReport["followUp"]): Promise<string> {
  const id = await createSubscriberReport(new URL(previous.inputUrl), maxPages);
  await reports()
    .doc(id)
    .update({
      siteId,
      previousDeepId,
      previousActions: previous.analysis?.actions ?? [],
      ...(followUp ? { followUp } : {}),
      ...(previous.private ? { private: true } : {}),
      ...(previous.hitAnswer ? { hitAnswer: previous.hitAnswer } : {}),
      ...(previous.fromTrafficDrop ? { fromTrafficDrop: true } : {}),
      ...(previous.gsc ? { gsc: previous.gsc, gscLosses: previous.gscLosses ?? [], gscMerged: true } : {}),
      // The limit on plan rewrites (monitoring/search-console.ts) is per site: a new report doesn't reset it.
      ...(previous.gscRefresh ? { gscRefresh: { ...previous.gscRefresh, running: false } } : {}),
    });
  // Search Console isn't read again: keep the pages it showed, to compare with the new crawl's sitemap.
  const shown = previous.gsc?.signals ? await extraOf(previousDeepId).doc("gscPages").get() : null;
  if (shown?.exists && !expired(shown)) await extraOf(id).doc("gscPages").set(shown.data()!);
  return id;
}

/**
 * Sitemap URLs to inspect when Search Console connects: from the job's discover step if it ran,
 * otherwise read now (at most `budgetMs`, the owner is waiting on the redirect).
 */
export async function sitemapUrlsFor(id: string, budgetMs = 8000): Promise<string[]> {
  const r = await getDeepReport(id);
  if (!r) return [];
  const stored = r.origin ? await extraOf(id).doc("sitemap").get() : null;
  if (stored?.exists) {
    const origin = new URL(r.origin!);
    const bare = origin.host.replace(/^www\./, "");
    return unpack<string[]>(stored.get("gz")).map((key) => {
      const slash = key.indexOf("/");
      const host = key.slice(0, slash);
      return `${origin.protocol}//${host === bare ? origin.host : host}${key.slice(slash)}`;
    });
  }
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), budgetMs));
  const site = await Promise.race([discoverSite(new URL(r.inputUrl)).catch(() => null), timeout]);
  return site?.sitemapUrls ?? [];
}

/** Sitemap pages against the pages Google showed, from the lists kept beside the report. */
async function coverageOf(id: string, signals: NonNullable<GscData["signals"]>) {
  const [sitemap, shown] = await Promise.all([extraOf(id).doc("sitemap").get(), extraOf(id).doc("gscPages").get()]);
  if (!sitemap.exists || !shown.exists || expired(shown)) return null;
  try {
    return indexCoverage(unpack<string[]>(sitemap.get("gz")), Boolean(sitemap.get("complete")), unpack<GscPageRow[]>(shown.get("gz")), signals);
  } catch (err) {
    console.error("index coverage failed", id, err instanceof Error ? err.message : err);
    return null;
  }
}

/** Deletes a report that never started. */
export async function deleteUnstartedReport(id: string) {
  await db().runTransaction(async (tx) => {
    const ref = reports().doc(id);
    if ((await tx.get(ref)).get("status") === "awaiting_payment") tx.delete(ref);
  });
}

export async function getDeepReport(id: string): Promise<DeepReport | null> {
  if (!isDeepId(id)) return null;
  const snap = await reports().doc(id).get();
  return snap.exists ? (snap.data() as DeepReport) : null;
}

export async function getDeepPages(id: string): Promise<DeepPage[]> {
  const snap = await pagesOf(id).orderBy("index").get();
  return snap.docs.map((d) => d.data() as DeepPage);
}

/**
 * Minutes a paid site report waits for Search Console before it starts on its own. The buyer lands on a
 * "connect Search Console before we start" step; connecting starts it at once, and so does "Start without it".
 * 0 starts the report right away, as before.
 */
export const siteGscWaitMs = () => {
  const minutes = Number(process.env.DEEP_GSC_WAIT_MINUTES ?? "10");
  return gscEnabled() && Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : 0;
};

/**
 * Confirms payment with Stripe and opens the job. Safe to call many times
 * (from the success redirect and from the webhook). With Search Console available, the report
 * first waits a few minutes for it (see siteGscWaitMs), then runs with or without it.
 */
export async function confirmPayment(id: string, sessionId: string): Promise<boolean> {
  const session = await stripe().checkout.sessions.retrieve(sessionId);
  if (session.metadata?.deepId !== id || session.payment_status !== "paid") return false;
  // Lowercase like the sign-in emails, so one customer is one address everywhere.
  const email = session.customer_details?.email?.trim().toLowerCase() ?? null;
  const waitMs = siteGscWaitMs();
  const started = await db().runTransaction(async (tx) => {
    const ref = reports().doc(id);
    const snap = await tx.get(ref);
    if (!snap.exists || snap.get("status") !== "awaiting_payment") return null;
    tx.update(ref, {
      status: waitMs ? "waiting_for_search_console" : "running",
      phase: "discover",
      ...(waitMs ? { gscWait: { until: Date.now() + waitMs, onTimeout: "run" } } : {}),
      paidAt: FieldValue.serverTimestamp(),
      // The Monitoring first month offer's window, fixed now so a later change never shortens it.
      monitoringOfferHours: offerHours(),
      stripeSessionId: session.id,
      email,
      failures: 0,
    });
    return {
      domain: snap.get("domain") as string,
      maxPages: (snap.get("maxPages") as number | undefined) ?? LARGE_TIER_MAX_PAGES,
      fromAds: snap.get("acquisition") === AD_SOURCE,
      fromTrafficDrop: snap.get("fromTrafficDrop") === true,
      carried: Boolean(snap.get("gscCarry")),
    };
  });
  // Not only for the call that started the job: if recording failed once, the webhook tries again.
  await recordPurchase(session, "deep", id, session.metadata.domain?.toLowerCase().replace(/^www\./, "") ?? null);
  // Only the call that started the job sends the email.
  if (started) {
    const amount = session.amount_total ?? 0;
    await Promise.all([
      // Waiting: one task at the deadline starts it if the buyer did nothing (closed tab included).
      enqueueDeepStep(id, waitMs ? waitMs + 1_000 : 0),
      email ? sendDeepStarted(email, id, started.domain, started.maxPages, started.carried, waitMs > 0) : null,
      email ? cancelFollowUp(email) : null,
      cancelFollowUpsForDomain(started.domain),
      track({
        deepPaid: 1,
        revenueCents: amount,
        ...(started.fromAds && { adsDeepPaid: 1, adsRevenueCents: amount }),
        ...(started.fromTrafficDrop && { dropDeepPaid: 1, dropRevenueCents: amount }),
        ...(started.fromTrafficDrop && started.fromAds && { adsDropPaid: 1, adsDropRevenueCents: amount }),
      }),
      notifyAdmin(
        "deep",
        `Deep Report sold: ${started.domain} · $${(amount / 100).toFixed(2)}`,
        [`Site: ${started.domain}`, `Tier: up to ${started.maxPages.toLocaleString("en-US")} pages`, `Buyer: ${email ?? "unknown"}`, `Amount: $${(amount / 100).toFixed(2)} ${session.currency?.toUpperCase() ?? ""}`],
        `${site.url}/deep/${id}`,
      ),
    ]);
  }
  return true;
}

/**
 * Stores imported Search Console data. The first time, the job folds the pages that lost
 * clicks (if any) into its crawl, and a finished report is reopened to update its action plan.
 * Returns whether the plan takes the new data into account, or only the figures changed.
 */
export async function attachSearchConsole(
  id: string,
  gsc: GscData,
  losses: PageLoss[],
  gscPages?: GscPageRow[],
  /** From the Monitoring dashboard: a delivered report that already used Search Console gets its plan rewritten too. */
  refresh?: { siteId: string; rewrite: boolean },
): Promise<"updating" | "figures"> {
  // Every page Google showed lately: too many for the report itself, compared with the sitemap at the end.
  // Raw Search Console data: deleted after 30 days like gscImports (Firestore TTL on extra.expiresAt, see the privacy policy).
  if (gscPages) {
    await extraOf(id)
      .doc("gscPages")
      .set({ gz: pack(gscPages), at: Date.now(), expiresAt: Timestamp.fromMillis(Date.now() + RAW_GSC_DAYS * 86_400_000) });
  }
  const result = await db().runTransaction(async (tx) => {
    const ref = reports().doc(id);
    const r = (await tx.get(ref)).data() as DeepReport | undefined;
    if (!r) return null;
    const rewrite = Boolean(refresh?.rewrite && r.status === "done" && r.analysis && !r.unchanged);
    // Brand searches, suspicious queries and index coverage change the plan too, even when no page lost clicks.
    // An "unchanged" follow-up has no verdicts of its own to write a plan from.
    const news = losses.length > 0 || Boolean(gsc.signals && !r.unchanged);
    const merge = (rewrite || (!r.gscMerged && news)) && !r.robotsBlocked;
    const reopen = merge && r.status === "done";
    // An API report that waited for Search Console starts now, with the losing pages first.
    const start = r.status === "waiting_for_search_console";
    tx.update(ref, {
      gsc,
      ...(merge ? { gscLosses: losses, gscPending: true } : {}),
      ...(reopen ? { status: "running", failures: 0, leaseUntil: 0 } : {}),
      ...(reopen && refresh
        ? { gscRefresh: { siteId: refresh.siteId, at: Date.now(), running: true, usageBefore: { input: r.usage?.input ?? 0, output: r.usage?.output ?? 0 } } }
        : {}),
      ...(start ? { status: "running", phase: "discover", failures: 0, leaseUntil: 0, startedAt: FieldValue.serverTimestamp() } : {}),
    });
    return { merge, coverage: !merge && r.status === "done" && r.sitemapStatus === "found" };
  });
  if (result?.coverage && gsc.signals) {
    const coverage = await coverageOf(id, gsc.signals);
    if (coverage) await reports().doc(id).update({ indexCoverage: coverage });
  }
  // Running or just reopened: make sure the server keeps it moving even if the page is closed.
  await enqueueDeepStep(id, 0);
  return result?.merge ? "updating" : "figures";
}

/**
 * Admin only: runs a delivered (or failed) report again from scratch, keeping its Search Console
 * data. No email goes out: the admin tells the buyer. The caller checks the site is crawlable first.
 */
export async function restartDeepReport(id: string): Promise<boolean> {
  const ref = reports().doc(id);
  const r = (await ref.get()).data() as DeepReport | undefined;
  if (!r || (r.status !== "done" && r.status !== "failed")) return false;
  const old = await pagesOf(id).get();
  for (let i = 0; i < old.docs.length; i += 400) {
    const batch = db().batch();
    for (const d of old.docs.slice(i, i + 400)) batch.delete(d.ref);
    await batch.commit();
  }
  const reset = FieldValue.delete();
  await ref.update({
    status: "running",
    phase: "discover",
    failures: 0,
    leaseUntil: 0,
    gscPending: false,
    urls: reset,
    crawlCursor: reset,
    pagesCrawled: reset,
    analyzeCursor: reset,
    pagesAnalyzed: reset,
    matchCursor: reset,
    retryIndexes: reset,
    crawlErrors: reset,
    sitemapErrors: reset,
    sitemapChallenged: reset,
    robotsBlocked: reset,
    error: reset,
    pagesUnchanged: reset,
    // It never had an analysis: this run is the one that delivers it.
    ...(r.unchanged ? { unchanged: reset, finishedAt: reset } : {}),
    rerunAt: FieldValue.serverTimestamp(),
  });
  await enqueueDeepStep(id, 0);
  return true;
}

/** Losing pages on the same site, as URLs we can crawl. */
function lossUrls(r: DeepReport): string[] {
  const host = r.origin ? new URL(r.origin).hostname.replace(/^www\./, "") : r.domain;
  return (r.gscLosses ?? [])
    .map((l) => l.url)
    .filter((u) => {
      try {
        const x = new URL(u);
        return /^https?:$/.test(x.protocol) && x.hostname.replace(/^www\./, "") === host;
      } catch {
        return false;
      }
    });
}

/** Folds the losing pages into the job, whatever phase it's in. Runs under the lease. */
function mergeGsc(r: DeepReport): Patch {
  // The plan changes with the new data: pages are matched again once it is rewritten.
  const done = { gscPending: false, gscMerged: true, matchCursor: FieldValue.delete() };
  const urls = r.urls;
  // Not discovered yet: discover() puts the losing pages first.
  if (!urls || r.phase === "discover") return done;
  const known = new Set(urls.map(pageKey));
  const losing = lossUrls(r);
  if (r.phase === "crawl") {
    const cursor = r.crawlCursor ?? 1;
    const crawled = new Set(urls.slice(0, cursor).map(pageKey));
    const max = maxPagesOf(r);
    const first = losing.filter((u) => !crawled.has(pageKey(u))).slice(0, gscFirstOf(r));
    const firstKeys = new Set(first.map(pageKey));
    const rest = urls.slice(cursor).filter((u) => !firstKeys.has(pageKey(u)));
    const next = [...urls.slice(0, cursor), ...first, ...rest];
    return { ...done, urls: next.slice(0, Math.max(max, cursor + first.length)) };
  }
  // Crawl is over: crawl the missing losing pages, then review them and rewrite the plan.
  const missing = losing.filter((u) => !known.has(pageKey(u))).slice(0, gscExtraOf(r));
  if (missing.length) return { ...done, urls: [...urls, ...missing], crawlCursor: urls.length, phase: "crawl" };
  return r.phase === "done" ? { ...done, phase: "synthesize" } : done;
}

async function acquireLease(id: string): Promise<DeepReport | null> {
  return db().runTransaction(async (tx) => {
    const ref = reports().doc(id);
    const snap = await tx.get(ref);
    const data = snap.data() as DeepReport | undefined;
    if (!data || data.status !== "running") return null;
    if ((data.leaseUntil ?? 0) > Date.now()) return null;
    if ((data.retryAt ?? 0) > Date.now()) return null;
    tx.update(ref, { leaseUntil: Date.now() + LEASE_MS });
    return data;
  });
}

/** "Start without Search Console" on a paid site report that waits for it. Returns true when it started the job. */
export async function startWithoutGsc(id: string): Promise<boolean> {
  const ref = reports().doc(id);
  const started = await db().runTransaction(async (tx) => {
    const r = (await tx.get(ref)).data() as DeepReport | undefined;
    // API reports keep the integrator's own choice: only the deadline or a connection starts them.
    if (!r || r.status !== "waiting_for_search_console" || r.source === "api") return false;
    tx.update(ref, { status: "running", phase: "discover", failures: 0, leaseUntil: 0, startedAt: FieldValue.serverTimestamp() });
    return true;
  });
  if (started) await enqueueDeepStep(id, 0);
  return started;
}

export const GSC_TIMEOUT_ERROR = "Search Console was not connected in time.";

/**
 * An API report waiting for Search Console past its deadline: it runs without it, or is cancelled with its
 * credits back on the balance, as the customer chose. Returns true when it changed the report.
 */
export async function expireGscWait(id: string): Promise<boolean> {
  const ref = reports().doc(id);
  const ended = await db().runTransaction(async (tx) => {
    const r = (await tx.get(ref)).data() as DeepReport | undefined;
    if (!r || r.status !== "waiting_for_search_console" || !r.gscWait || r.gscWait.until > Date.now()) return null;
    if (r.gscWait.onTimeout === "run") {
      tx.update(ref, { status: "running", phase: "discover", failures: 0, leaseUntil: 0, startedAt: FieldValue.serverTimestamp() });
      return { report: r, run: true };
    }
    tx.update(ref, { status: "failed", error: `${GSC_TIMEOUT_ERROR} The report was cancelled and its credits went back to your balance.`, finishedAt: FieldValue.serverTimestamp() });
    return { report: r, run: false };
  });
  if (!ended) return false;
  if (!ended.run) {
    await refund(id, ended.report);
    if (ended.report.accountId) await queueReportEvent(id, ended.report.accountId, "report.failed");
  }
  return true;
}

/** Runs one bounded slice of work (well under a minute). Returns the report afterwards. */
export async function runStep(id: string): Promise<DeepReport | null> {
  await expireGscWait(id);
  const report = await acquireLease(id);
  if (!report) return getDeepReport(id);
  const ref = reports().doc(id);
  try {
    const patch = report.gscPending ? mergeGsc(report) : await PHASES[report.phase](id, report);
    // Search Console read again: the pages weren't, so the date of the last full analysis stays.
    if (report.gscRefresh?.running) delete patch.finishedAt;
    const write = db().batch();
    write.update(ref, {
      ...patch,
      leaseUntil: 0,
      // Set by a follow-up put on hold.
      error: patch.error ?? FieldValue.delete(),
      ...(report.outageSince ? { outageSince: FieldValue.delete(), outagePauses: FieldValue.delete(), retryAt: FieldValue.delete() } : {}),
    });
    // A follow-up replaces the report on the customer's dashboard only once it is complete.
    if (report.siteId && patch.status === "done" && !report.finishedAt && patch.robotsBlocked !== true && !patch.unchanged) {
      write.update(db().collection("monitoredSites").doc(report.siteId), { currentDeepId: id });
    }
    await write.commit();
    // What a follow-up cost counts toward its site's monthly budget (the automatic checks stop past it).
    if (report.siteId && patch.status === "done" && !report.finishedAt && !patch.unchanged) {
      const usage = (await ref.get()).get("usage") as { input?: number; output?: number } | undefined;
      await recordSpend(report.siteId, { input: usage?.input ?? 0, output: usage?.output ?? 0 }, "report");
    }
    if (patch.status === "done") await settleRefresh(id, report);
    if (patch.robotsBlocked === true && report.followUp) {
      await notifyAdmin(
        "deep",
        `Monitoring: ${report.domain} blocks our crawler`,
        ["Its robots.txt stopped the follow-up. The customer keeps their current report: write to them."],
        `${site.url}/admin/monitoring`,
      );
    }
    // Bought on the site, then blocked by robots.txt: nothing is refunded automatically, fs runs it again by hand.
    if (patch.robotsBlocked === true && report.stripeSessionId && !report.accountId && !report.followUp && !report.finishedAt) {
      await notifyAdmin(
        "deep",
        `Deep Report blocked by robots.txt: ${report.domain}`,
        [`Buyer: ${report.email ?? "unknown"}`, "Paid, but its robots.txt blocks our crawler. The buyer was told to allow SpamlyzeBot and write to us for a free re-run."],
        `${site.url}/deep/${id}`,
      );
    }
    if (patch.robotsBlocked === true && report.accountId) {
      await refund(id, report);
      await queueReportEvent(id, report.accountId, "report.failed");
    }
    // API report updated with Search Console data after delivery: tell the integrator once.
    if (patch.status === "done" && report.finishedAt && report.accountId && report.gsc && !report.rerunAt) {
      await queueReportEvent(id, report.accountId, "report.updated");
    }
    // A report updated with Search Console data was already delivered once: no second email.
    if (patch.status === "done" && !report.finishedAt && !report.rerunAt) {
      const analysis = (patch.analysis ?? report.analysis) as { riskScore: number; riskLevel: string } | undefined;
      const upsell = monitoringUpsellFor(id, report);
      // A site with real work in its action plan gets one Monitoring reminder, cancelled if they subscribe.
      const remind =
        report.email && !report.siteId && upsell && !upsell.subscribed && analysis && patch.robotsBlocked !== true &&
        analysis.riskScore >= monitoringReminderMinScore();
      // Bought on the site and delivered: the moment to tell the buyer they can refer a friend.
      const referrer =
        report.email && report.stripeSessionId && !report.siteId && !report.accountId && !report.test && patch.robotsBlocked !== true
          ? await introduce(report.email, "deep")
          : null;
      await Promise.all([
        // Follow-ups: nothing is sent to the customer automatically.
        report.email && !report.siteId && !report.accountId && patch.robotsBlocked === true ? sendDeepBlocked(report.email, id, report.domain) : null,
        report.email && !report.siteId && patch.robotsBlocked !== true ? sendDeepReady(report.email, id, report.domain, analysis?.riskScore, analysis?.riskLevel, Boolean(report.gsc), upsell, referralBlock(referrer), partialReview(report, report.pagesAnalyzed ?? 0)) : null,
        remind
          ? scheduleMonitoringReminder(report.email!, id, report.domain, analysis.riskScore, analysis.riskLevel, upsell)
              .then((messageId) => (messageId ? ref.update({ monitoringReminderId: messageId }) : null))
              .catch((err) => console.error("monitoring reminder failed", err))
          : null,
        patch.unchanged ? null : track({ deepDone: 1 }),
        report.accountId && patch.robotsBlocked !== true ? queueReportEvent(id, report.accountId, "report.done") : null,
      ]);
    }
  } catch (err) {
    if (err instanceof ClaudeOutageError) {
      const since = report.outageSince ?? Date.now();
      if (Date.now() - since < OUTAGE_MAX_MS) {
        const pauses = report.outagePauses ?? 0;
        const wait = OUTAGE_BACKOFF_MS[Math.min(pauses, OUTAGE_BACKOFF_MS.length - 1)];
        console.error("deep step paused: claude", err.kind, id, report.phase, err.detail);
        await ref.update({ leaseUntil: 0, retryAt: Date.now() + wait, outageSince: since, outagePauses: pauses + 1, error: err.message });
        await alertClaudeOutage(err.kind, `the Deep Report of ${report.domain}`, err.detail);
        return getDeepReport(id);
      }
    }
    const userFacing = err instanceof CrawlError || err instanceof FetchBlockedError;
    // Still out of credits or overloaded after OUTAGE_MAX_MS: give up now.
    const outageOver = err instanceof ClaudeOutageError;
    const message = outageOver ? `Claude API ${err.kind === "billing" ? "out of credits" : "overloaded"} for 12 hours (${err.detail})` : err instanceof Error ? err.message : "Unexpected error";
    console.error("deep step failed", id, report.phase, message);
    const failures = (report.failures ?? 0) + 1;
    const failed = userFacing || outageOver || failures >= MAX_FAILURES;
    if (failed && report.finishedAt) {
      // The Search Console update of a delivered report failed: keep the report as it was, no refund.
      await ref.update({ leaseUntil: 0, failures: 0, status: "done", phase: "done", gscPending: false, error: FieldValue.delete() });
      await settleRefresh(id, report);
      return getDeepReport(id);
    }
    await ref.update({
      leaseUntil: 0,
      failures,
      error: userFacing ? message : failed ? "We couldn't finish this report." : "A step failed. Retrying…",
      ...(failed ? { status: "failed", retryAt: FieldValue.delete(), outageSince: FieldValue.delete(), outagePauses: FieldValue.delete() } : {}),
    });
    if (failed) {
      // What it cost before failing counts toward the site's budget too.
      if (report.siteId && report.usage) await recordSpend(report.siteId, report.usage, "report");
      await refund(id, report);
      await Promise.all([
        report.accountId ? queueReportEvent(id, report.accountId, "report.failed") : null,
        track({ deepFailed: 1 }),
        notifyAdmin("deep", `Deep Report failed: ${report.domain}`, [`Reason: ${message}`, report.source === "monitoring" ? "Monitoring subscriber: nothing to refund, write to them." : "The buyer was refunded automatically."], `${site.url}/deep/${id}`),
      ]);
    }
  }
  return getDeepReport(id);
}

/** The plan was rewritten from the Monitoring dashboard (or couldn't be): what it cost counts toward the site's month. */
async function settleRefresh(id: string, report: DeepReport) {
  const refresh = report.gscRefresh;
  if (!refresh?.running) return;
  const ref = reports().doc(id);
  const usage = (await ref.get()).get("usage") as { input?: number; output?: number } | undefined;
  const used = { input: (usage?.input ?? 0) - refresh.usageBefore.input, output: (usage?.output ?? 0) - refresh.usageBefore.output };
  await ref.update({ "gscRefresh.running": false });
  if (used.input > 0) await recordSpend(refresh.siteId, used, "report");
}

/** A report we couldn't deliver is refunded in full, automatically. */
async function refund(id: string, report: DeepReport) {
  if (report.accountId && report.chargeRef) {
    // API report: the credits go back to the account's prepaid balance.
    try {
      const r = await refundCharge(report.accountId, report.chargeRef, "report failed");
      if (r && !r.replayed) await track({ apiRefundedCents: report.priceCents ?? 0 });
      await reports().doc(id).update({ refunded: true });
    } catch (err) {
      console.error("api deep refund failed", id, err instanceof Error ? err.message : err);
    }
    return;
  }
  if (!report.stripeSessionId) return;
  try {
    const session = await stripe().checkout.sessions.retrieve(report.stripeSessionId);
    const pi = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
    if (!pi) return;
    const refund = await stripe().refunds.create({ payment_intent: pi }, { idempotencyKey: `deep-refund-${id}` });
    // The admin revenue is net of refunds (lib/deep/refunds.ts): keep when and how much.
    await reports().doc(id).update({ refunded: true, refundedAt: FieldValue.serverTimestamp(), refundedCents: refund.amount });
  } catch (err) {
    console.error("deep refund failed", id, err instanceof Error ? err.message : err);
  }
}

type Patch = Record<string, unknown>;

const finished = (): Patch => ({
  status: "done",
  phase: "done",
  matchCursor: FieldValue.delete(),
  finishedAt: FieldValue.serverTimestamp(),
});

const isFlagged = (p: DeepPage) => p.verdict?.quality === "weak" || p.verdict?.quality === "spammy";

/**
 * Last part of the job: stores on each flagged page the action that fixes it. The report is complete
 * without it, so a failed call leaves its pages unmatched instead of holding the report back.
 */
async function matchStep(id: string, r: DeepReport, cursor: number): Promise<Patch> {
  const flagged = (await getDeepPages(id)).filter(isFlagged);
  const slice = flagged.slice(cursor, cursor + MATCH_BATCH * MATCH_BATCHES_PER_STEP);
  const batches: DeepPage[][] = [];
  for (let i = 0; i < slice.length; i += MATCH_BATCH) batches.push(slice.slice(i, i + MATCH_BATCH));
  const results = await Promise.allSettled(
    batches.map((b) =>
      matchPages(
        r.analysis!.actions,
        b.map((p) => ({ url: p.url, words: p.wordCount, signals: p.verdict!.signals, note: p.verdict!.note })),
      ),
    ),
  );
  const write = db().batch();
  const usage = { input: 0, output: 0 };
  // Out of credits or overloaded: wait and match these pages later rather than leave them unmatched.
  const outage = results.find((res) => res.status === "rejected" && res.reason instanceof ClaudeOutageError);
  if (outage) throw (outage as PromiseRejectedResult).reason;
  results.forEach((res, bi) => {
    if (res.status === "rejected") {
      console.error("deep: pages not matched to actions", id, batches[bi].length, res.reason instanceof Error ? res.reason.message : res.reason);
    } else {
      usage.input += res.value.usage.input;
      usage.output += res.value.usage.output;
    }
    batches[bi].forEach((p, i) => {
      const action = res.status === "fulfilled" ? res.value.actionIds[i] : null;
      // Cleared when unmatched: the page may hold an action of the previous plan.
      write.update(pagesOf(id).doc(String(p.index)), { actionId: action ?? FieldValue.delete() });
    });
  });
  await write.commit();
  if (r.accountId && usage.input) await recordApiClaudeCost(r.accountId, DEEP_MODEL(), usage, id);
  const next = cursor + slice.length;
  return {
    "usage.input": FieldValue.increment(usage.input),
    "usage.output": FieldValue.increment(usage.output),
    ...(next < flagged.length ? { matchCursor: next } : finished()),
  };
}

const PHASES: Record<DeepReport["phase"], (id: string, r: DeepReport) => Promise<Patch>> = {
  async discover(id, r) {
    // The domain's past (Wayback Machine) is read while the sitemaps load: no extra wait.
    const [site, history] = await Promise.all([discoverSite(new URL(r.inputUrl), DEEP_SITEMAP_LIMITS), domainHistory(r.domain, HISTORY_BUDGET_MS)]);
    const home: DeepPage = { ...site.homepage, index: 0 };
    await pagesOf(id).doc("0").set(home);
    if (site.robotsBlocked) {
      return { status: "done", phase: "done", robotsBlocked: true, origin: site.origin, finishedAt: FieldValue.serverTimestamp(), domainHistory: history };
    }
    // Pages that lost clicks in Search Console (if already connected) go first.
    const homeKey = pageKey(site.homepage.url);
    const losing = lossUrls({ ...r, origin: site.origin })
      .filter((u) => pageKey(u) !== homeKey)
      .slice(0, gscFirstOf(r));
    const losingKeys = new Set(losing.map(pageKey));
    const sample = spreadSample(
      site.pool.filter((u) => !losingKeys.has(pageKey(u))),
      maxPagesOf(r) - 1 - losing.length,
    );
    const urls = [site.homepage.url, ...losing, ...sample];
    // Kept to compare with the pages Google showed (Search Console), whenever it gets connected.
    const sitemapKeys = [...new Set(site.sitemapUrls.map(pageKey))];
    if (sitemapKeys.length) {
      await extraOf(id).doc("sitemap").set({ gz: pack(sitemapKeys), complete: site.sitemapUrlCount === site.sitemapUrls.length, at: Date.now() });
    } else {
      await extraOf(id).doc("sitemap").delete();
    }
    return {
      phase: "crawl",
      origin: site.origin,
      robotsBlocked: false,
      sitemapUrlCount: site.sitemapUrlCount,
      sitemapStatus: site.sitemapStatus,
      sitemapErrors: site.sitemapErrors,
      sitemapChallenged: site.sitemapChallenged,
      sitemapSample: spreadSample(site.sitemapUrls, 200).map((u) => new URL(u).pathname),
      domainHistory: history,
      publishingPace: publishingPace(site.sitemapLastmods, site.sitemapUrlCount ?? 0),
      urls,
      crawlCursor: 1,
      pagesCrawled: 1,
    };
  },

  async crawl(id, r) {
    const urls = r.urls ?? [];
    const start = r.crawlCursor ?? 1;
    const retrying = start >= urls.length;
    const indexes = retrying
      ? (r.retryIndexes ?? []).slice(0, RETRY_PER_STEP)
      : urls.slice(start, start + CRAWL_PER_STEP).map((_, i) => start + i);
    const results = await mapLimit(indexes, retrying ? RETRY_CONCURRENCY : CRAWL_CONCURRENCY, (i) =>
      fetchPage(urls[i], r.origin!, retrying ? RETRY_TIMEOUT_MS : CRAWL_TIMEOUT_MS),
    );
    const batch = db().batch();
    let n = 0;
    const errors: Record<string, number> = {};
    const retry: number[] = [];
    results.forEach((res, k) => {
      const index = indexes[k];
      if (res.page) {
        batch.set(pagesOf(id).doc(String(index)), { ...res.page, index } satisfies DeepPage);
        n++;
        return;
      }
      errors[res.error] = (errors[res.error] ?? 0) + 1;
      if (!retrying && RETRYABLE.test(res.error)) retry.push(index);
    });
    await batch.commit();

    const crawled = (r.pagesCrawled ?? 0) + n;
    const remainingRetries = retrying ? (r.retryIndexes ?? []).slice(indexes.length) : [...(r.retryIndexes ?? []), ...retry];
    const next = retrying ? start : start + indexes.length;
    const finished = next >= urls.length && remainingRetries.length === 0;
    const patch: Patch = {
      crawlCursor: next,
      pagesCrawled: FieldValue.increment(n),
      retryIndexes: remainingRetries,
      ...Object.fromEntries(Object.entries(errors).map(([code, count]) => [`crawlErrors.${code}`, FieldValue.increment(count)])),
    };
    if (!finished) return patch;

    // Never hand over a report built on a handful of pages: fail, refund and alert instead.
    if (!r.finishedAt && lowCoverage(urls.length, crawled)) {
      const all = { ...(r.crawlErrors ?? {}) };
      for (const [code, count] of Object.entries(errors)) all[code] = (all[code] ?? 0) + count;
      const challenged = (all.challenge ?? 0) + (r.sitemapChallenged ? 1 : 0);
      // Keep the failure reasons on the report for diagnosis, then fail the job.
      await reports().doc(id).update(patch);
      await track({ deepLowCoverage: 1 });
      const detail = Object.entries(all)
        .map(([code, count]) => `${code} ×${count}`)
        .join(", ");
      throw new CrawlError(
        challenged > 0
          ? `${botChallengeMessage(r.domain)} We could load only ${crawled} of ${urls.length} pages.`
          : `We could load only ${crawled} of the ${urls.length} pages we planned (${detail || "no answer"}), not enough for a reliable report.`,
      );
    }
    // Back from a Search Console top-up, the review resumes where it stopped.
    return { ...patch, phase: "analyze", analyzeCursor: r.analyzeCursor ?? 0, pagesAnalyzed: r.pagesAnalyzed ?? 0 };
  },

  async analyze(id, r) {
    const cursor = r.analyzeCursor ?? 0;
    const { followUp, siteId, previousDeepId } = r;
    if (followUp && siteId && previousDeepId && !followUp.cleared && !r.rerunAt) {
      return (await endFollowUpEarly(id, { ...r, followUp, siteId, previousDeepId })) ?? { "followUp.cleared": true };
    }
    const limit = JUDGE_BATCH * judgeBatchesPerStep(r);
    const [homeSnap, snap] = await Promise.all([
      pagesOf(id).doc("0").get(),
      pagesOf(id).where("index", ">=", cursor).orderBy("index").limit(limit).get(),
    ]);
    const pages = snap.docs.map((d) => d.data() as DeepPage);
    if (!pages.length) return { phase: "synthesize" };
    const homepage = homeSnap.data() as PageData;
    // A followed site: the owner's reasons for the pages they set aside go with those pages, and a page
    // that reads exactly as in the previous report keeps its verdict without going to Claude again.
    const notes = r.siteId ? await followedPageNotes(r.siteId) : undefined;
    const kept = r.siteId && r.previousDeepId ? await unchangedVerdicts(r.previousDeepId, pages, notes) : new Map<number, PageVerdict>();
    const toJudge = pages.filter((p) => !kept.has(p.index));
    const batches: DeepPage[][] = [];
    for (let i = 0; i < toJudge.length; i += JUDGE_BATCH) batches.push(toJudge.slice(i, i + JUDGE_BATCH));
    const results = await Promise.all(batches.map((b) => judgePages(homepage, b, notes)));
    const write = db().batch();
    results.forEach((res, bi) =>
      res.verdicts.forEach((verdict: PageVerdict, i) => {
        write.update(pagesOf(id).doc(String(batches[bi][i].index)), { verdict });
      }),
    );
    for (const [index, verdict] of kept) write.update(pagesOf(id).doc(String(index)), { verdict });
    await write.commit();
    const usage = results.reduce((u, x) => ({ input: u.input + x.usage.input, output: u.output + x.usage.output }), { input: 0, output: 0 });
    if (r.accountId) await recordApiClaudeCost(r.accountId, DEEP_MODEL(), usage, id);
    return {
      analyzeCursor: pages[pages.length - 1].index + 1,
      pagesAnalyzed: FieldValue.increment(pages.length),
      ...(kept.size ? { pagesUnchanged: FieldValue.increment(kept.size) } : {}),
      "usage.input": FieldValue.increment(usage.input),
      "usage.output": FieldValue.increment(usage.output),
      ...(pages.length < limit ? { phase: "synthesize" } : {}),
    };
  },

  async synthesize(id, r) {
    if (r.matchCursor !== undefined && r.analysis) return matchStep(id, r, r.matchCursor);
    const all = await getDeepPages(id);
    const homepage = all.find((p) => p.index === 0)!;
    const rest = all.filter((p) => p.index !== 0);
    const metrics = computeMetrics({
      origin: r.origin!,
      homepage,
      pages: rest,
      knownPageCount: null,
      sitemapUrlCount: r.sitemapUrlCount ?? null,
      sitemapSample: r.sitemapSample ?? [],
      robotsBlocked: false,
    });
    const coverage = r.gsc?.signals && r.sitemapStatus === "found" ? await coverageOf(id, r.gsc.signals) : null;
    const input = buildSummaryInput(
      r.origin!,
      homepage,
      all.map((p) => ({ page: p, verdict: p.verdict })),
      metrics,
      r.sitemapSample ?? [],
      r.gsc ? { gsc: r.gsc, losses: r.gscLosses ?? [] } : undefined,
      {
        sitemapStatus: r.sitemapStatus ?? (r.sitemapUrlCount == null ? "none" : "found"),
        pagesPlanned: r.urls?.length ?? all.length,
        pagesNotLoaded: r.crawlErrors ?? {},
      },
      r.hitAnswer,
      await getRankingUpdates(),
      coverage,
    );
    if (r.domainHistory?.status === "found") input.domainHistory = r.domainHistory;
    if (r.publishingPace && !r.publishingPace.sameDate) input.publishingPace = r.publishingPace;
    const memory = r.siteId ? await followedSiteMemory(r.siteId) : null;
    const { analysis, usage } = await synthesize(input, new Set(all.map((p) => p.url)), r.analysis?.actions ?? r.previousActions, memory);
    if (r.accountId) await recordApiClaudeCost(r.accountId, DEEP_MODEL(), usage, id);
    return {
      metrics,
      analysis,
      indexCoverage: coverage ?? FieldValue.delete(),
      // Then one more step or so to match the flagged pages to the plan. Nothing flagged: delivered now.
      ...(analysis.actions.length && all.some(isFlagged) ? { matchCursor: 0 } : finished()),
      "usage.input": FieldValue.increment(usage.input),
      "usage.output": FieldValue.increment(usage.output),
    };
  },

  async done() {
    return {};
  },
};
