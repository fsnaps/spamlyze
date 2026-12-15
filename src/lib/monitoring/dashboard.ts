import "server-only";
import { db } from "@/lib/firebase-admin";
import { accountEmail } from "@/lib/account/session";
import { canViewDeep } from "@/lib/deep/access";
import { getDeepReport } from "@/lib/deep/job";
import type { ReviewedPage } from "@/lib/deep/review";
import type { DeepReport } from "@/lib/deep/types";
import { monitoringEnabled } from "./config";
import { deepIdOf, isLive, sitesCol, sitesFor, subscriptionsFor, type MonitoredSite, type MonitoringSubscription } from "./store";

export type DashboardSite = MonitoredSite & { id: string; report: DeepReport | null };

/** The customer's live subscription and its sites, each with its current report. Null without a live subscription. */
export async function dashboardFor(
  email: string,
): Promise<{ subscription: MonitoringSubscription & { id: string }; sites: DashboardSite[] } | null> {
  const subscription = (await subscriptionsFor(email)).find((s) => isLive(s.status));
  if (!subscription) return null;
  const sites = (await sitesFor(subscription.id)).sort((a, b) => (a.addedAt?.toMillis() ?? 0) - (b.addedAt?.toMillis() ?? 0));
  return {
    subscription,
    sites: await Promise.all(sites.map(async (s) => {
        const deepId = deepIdOf(s);
        return { ...s, report: deepId ? await viewableReport(deepId, email) : null };
      }),
    ),
  };
}

/** A report its buyer made private stays closed to another account that only has its link. */
async function viewableReport(id: string, email: string): Promise<DeepReport | null> {
  const report = await getDeepReport(id);
  if (!report) return null;
  return report.email?.toLowerCase() === email || (await canViewDeep(id, report)) ? report : null;
}

/** The pages of a report without their text: lighter than the full documents on a 2,500 page site. */
export async function reviewedPages(deepId: string): Promise<ReviewedPage[]> {
  const snap = await db().collection("deepReports").doc(deepId).collection("pages").orderBy("index").select("url", "wordCount", "verdict", "actionId").get();
  return snap.docs.map((d) => d.data() as ReviewedPage);
}

/** For server actions: the signed-in customer's site, followed right now. Null otherwise. */
export async function myActiveSite(siteId: unknown): Promise<(MonitoredSite & { id: string }) | null> {
  const email = await accountEmail();
  if (!monitoringEnabled() || !email || typeof siteId !== "string" || !/^[A-Za-z0-9]{10,40}$/.test(siteId)) return null;
  const site = (await sitesCol().doc(siteId).get()).data() as MonitoredSite | undefined;
  // Sites are paused when their subscription ends, so an active one is a paid one.
  return site && site.email === email && site.status === "active" ? { ...site, id: siteId } : null;
}
