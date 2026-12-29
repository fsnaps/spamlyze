import "server-only";
import { attachSearchConsole, getDeepReport } from "@/lib/deep/job";
import type { DeepReport } from "@/lib/deep/types";
import { pageKey, type GscData, type PageLoss } from "@/lib/gsc/data";
import type { GscPageRow } from "@/lib/gsc/signals";
import { db } from "@/lib/firebase-admin";
import { myActiveSite } from "./dashboard";
import { followUpCostUsd, monthSpendUsd, siteBudgetUsd } from "./spend";
import { deepIdOf, sitesCol, type MonitoredSite } from "./store";

// Search Console connected, or read again, from the Monitoring dashboard. We never keep Google's token, so the
// owner clicks. The figures are always updated. The first connection always updates the plan (Claude); after
// that it is rewritten at most once per REWRITE_GAP_MS and within the site's monthly budget.

/** A week: Search Console moves slowly, and the budget is shared with the automatic checks and follow-ups. */
const REWRITE_GAP_MS = 7 * 24 * 60 * 60_000;
/** Pages that lost clicks and weren't in the report: at most this many are read (deep/job.ts, MAX_GSC_EXTRA). */
const MAX_NEW_PAGES = 100;

/** A full analysis is under way: it started from the figures we have, so new ones wait until it is done. */
async function followUpRunning(site: Pick<MonitoredSite, "followUpDeepId">): Promise<boolean> {
  if (!site.followUpDeepId) return false;
  const status = (await db().collection("deepReports").doc(site.followUpDeepId).get()).get("status");
  return status === "running" || status === "awaiting_payment";
}

/** The report the signed-in owner may connect from their dashboard. "busy" while a full analysis runs, null if not theirs. */
export async function reportToConnect(siteId: string): Promise<{ deepId: string } | "busy" | null> {
  const site = await myActiveSite(siteId);
  const deepId = site ? deepIdOf(site) : null;
  if (!site || !deepId) return null;
  return (await followUpRunning(site)) ? "busy" : { deepId };
}

/** Whether rewriting the plan now is within the limits. */
export async function mayRewrite(siteId: string, report: DeepReport, losses: PageLoss[], now = Date.now()): Promise<boolean> {
  if (report.gscRefresh && now - report.gscRefresh.at < REWRITE_GAP_MS) return false;
  const known = new Set((report.urls ?? []).map(pageKey));
  const toRead = Math.min(MAX_NEW_PAGES, losses.filter((l) => !known.has(pageKey(l.url))).length);
  return (await monthSpendUsd(siteId)) + followUpCostUsd(toRead) <= siteBudgetUsd();
}

/** Stores a fresh import. "connected": the plan is being updated. "figures": only the figures were. */
export async function refreshSearchConsole(siteId: string, deepId: string, gsc: GscData, losses: PageLoss[], pages?: GscPageRow[]): Promise<"connected" | "figures"> {
  const [snap, report] = await Promise.all([sitesCol().doc(siteId).get(), getDeepReport(deepId)]);
  const site = snap.data() as MonitoredSite | undefined;
  const rewrite = Boolean(site && report) && !(await followUpRunning(site!)) && (await mayRewrite(siteId, report!, losses));
  const result = await attachSearchConsole(deepId, gsc, losses, pages, { siteId, rewrite });
  return result === "updating" ? "connected" : "figures";
}
