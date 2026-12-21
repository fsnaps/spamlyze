"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin/require";
import { discoverSite, probeCrawlable } from "@/lib/check/crawl";
import { checkAction, CheckError } from "@/lib/monitoring/checks";
import { monitoringEnabled } from "@/lib/monitoring/config";
import { followUpBase, startFollowUp } from "@/lib/monitoring/follow-up";
import { setMemoryNote } from "@/lib/monitoring/memory";
import { sitesCol } from "@/lib/monitoring/store";
import { sendUpdate, updateHtml, UpdateError } from "@/lib/monitoring/update-email";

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

/**
 * Loads the pages of one ticked action again and says whether it is fixed. One action per call, so each
 * stays short: the button calls it for every ticked action. Returns an error to show, or null.
 */
export async function checkTickedAction(siteId: string, ref: string): Promise<string | null> {
  await requireAdmin();
  if (!monitoringEnabled()) return "Monitoring is off.";
  try {
    await checkAction(String(siteId), String(ref));
    revalidatePath("/admin/monitoring");
    return null;
  } catch (err) {
    if (err instanceof CheckError) return err.message;
    console.error("monitoring check failed", siteId, err instanceof Error ? err.message : err);
    return err instanceof Error ? err.message : "Could not check.";
  }
}

const Update = z.object({
  siteId: z.string().regex(/^[A-Za-z0-9]{10,40}$/),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(10_000),
  facts: z.object({ n: z.number().int().min(1), deepId: z.string().nullable(), confirmed: z.array(z.string()).max(100), told: z.array(z.string()).max(300).optional() }),
});
export type UpdateInput = z.infer<typeof Update>;

/** The email exactly as the customer would get it. Sends nothing. */
export async function previewUpdateAction(input: UpdateInput): Promise<{ html?: string; error?: string }> {
  await requireAdmin();
  const parsed = Update.safeParse(input);
  if (!monitoringEnabled() || !parsed.success) return { error: "The subject and the text can't be empty." };
  const { siteId, body } = parsed.data;
  const domain = (await sitesCol().doc(siteId).get()).get("domain") as string | undefined;
  return domain ? { html: updateHtml(siteId, domain, body) } : { error: "Unknown site." };
}

/** Sends the email the admin has just previewed. The only place an update leaves from. */
export async function sendUpdateAction(input: UpdateInput): Promise<{ to?: string; error?: string }> {
  const admin = await requireAdmin();
  const parsed = Update.safeParse(input);
  if (!monitoringEnabled() || !parsed.success) return { error: "The subject and the text can't be empty." };
  const { siteId, facts, subject, body } = parsed.data;
  try {
    const to = await sendUpdate(siteId, facts, subject, body, admin);
    revalidatePath("/admin/monitoring");
    return { to };
  } catch (err) {
    if (err instanceof UpdateError) return { error: err.message };
    console.error("monitoring update failed", siteId, err instanceof Error ? err.message : err);
    return { error: "Could not send." };
  }
}

/** Saves our team's note about a site, sent to Claude with each new analysis of it. */
export async function saveMemoryNoteAction(siteId: string, note: string): Promise<string | null> {
  await requireAdmin();
  if (!monitoringEnabled() || !/^[A-Za-z0-9]{10,40}$/.test(String(siteId))) return "Unknown site.";
  await setMemoryNote(String(siteId), String(note ?? ""));
  revalidatePath("/admin/monitoring");
  return null;
}
