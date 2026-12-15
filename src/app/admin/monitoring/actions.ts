"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin/require";
import { discoverSite, probeCrawlable } from "@/lib/check/crawl";
import { monitoringEnabled } from "@/lib/monitoring/config";
import { followUpBase, startFollowUp } from "@/lib/monitoring/follow-up";

export type FollowUpState = { error: string | null; deepId?: string };

/** Analyzes a followed site again, next to its earlier reports. The customer gets no email. */
export async function followUpAction(_prev: FollowUpState, formData: FormData): Promise<FollowUpState> {
  await requireAdmin();
  if (!monitoringEnabled()) return { error: "Monitoring is off." };
  const siteId = String(formData.get("siteId") ?? "");
  try {
    const { report } = await followUpBase(siteId);
    const found = await discoverSite(new URL(report.inputUrl));
    if (found.robotsBlocked) return { error: "robots.txt blocks crawlers." };
    const probe = await probeCrawlable(found);
    if (probe.blocked) return { error: `Site blocks us: ${probe.challenged}/${probe.tried} test pages challenged.` };
    const deepId = await startFollowUp(siteId);
    revalidatePath("/admin/monitoring");
    return { error: null, deepId };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not start." };
  }
}
