import "server-only";
import { db } from "@/lib/firebase-admin";
import { createFollowUpReport, deleteUnstartedReport, getDeepReport, startSubscriberReport } from "@/lib/deep/job";
import type { DeepReport } from "@/lib/deep/types";
import { deepIdOf, sitesCol, type MonitoredSite } from "./store";

// Follow-up Deep Report of a followed site, started by an admin or by auto-follow-ups.ts. Each one costs real Claude credits.

export class FollowUpError extends Error {}

/** The site and the finished report a follow-up would start from. Throws FollowUpError with the reason when there is none. */
export async function followUpBase(siteId: string): Promise<{ site: MonitoredSite; deepId: string; report: DeepReport }> {
  const site = /^[A-Za-z0-9]{10,40}$/.test(siteId) ? ((await sitesCol().doc(siteId).get()).data() as MonitoredSite | undefined) : undefined;
  if (!site) throw new FollowUpError("Unknown site.");
  if (site.status !== "active") throw new FollowUpError("This site is paused.");
  const deepId = deepIdOf(site);
  const report = deepId ? await getDeepReport(deepId) : null;
  if (!deepId || report?.status !== "done" || !report.analysis) throw new FollowUpError("No finished report to start from.");
  return { site, deepId, report };
}

/** Starts the follow-up and returns its id. One at a time per site. */
export async function startFollowUp(siteId: string, followUp?: DeepReport["followUp"]): Promise<string> {
  const { site, deepId, report } = await followUpBase(siteId);
  const id = await createFollowUpReport(siteId, deepId, report, site.maxPages, followUp);
  const ref = sitesCol().doc(siteId);
  const free = await db().runTransaction(async (tx) => {
    const last = (await tx.get(ref)).get("followUpDeepId") as string | undefined;
    const status = last ? (await tx.get(db().collection("deepReports").doc(last))).get("status") : null;
    // awaiting_payment: another click has just created it and is about to start it.
    if (status === "running" || status === "awaiting_payment") return false;
    tx.update(ref, { followUpDeepId: id });
    return true;
  });
  if (!free) {
    await deleteUnstartedReport(id);
    throw new FollowUpError("A follow-up is already running.");
  }
  await startSubscriberReport(id, site.email);
  return id;
}

/** The reports of a site, oldest first: the starting one, then its follow-ups. */
export async function reportHistory(siteId: string, startDeepId: string | null): Promise<(DeepReport & { id: string })[]> {
  const [start, snap] = await Promise.all([
    startDeepId ? getDeepReport(startDeepId) : null,
    db().collection("deepReports").where("siteId", "==", siteId).get(),
  ]);
  const followUps = snap.docs
    .map((d) => ({ ...(d.data() as DeepReport), id: d.id }))
    .sort((a, b) => (a.createdAt?.toMillis() ?? 0) - (b.createdAt?.toMillis() ?? 0));
  return [...(start && startDeepId ? [{ ...start, id: startDeepId }] : []), ...followUps];
}
