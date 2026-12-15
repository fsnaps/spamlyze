"use server";

import { z } from "zod";
import { myActiveSite } from "@/lib/monitoring/dashboard";
import { setMark, UnknownMarkTarget } from "@/lib/monitoring/marks";
import { MAX_REASON, type MarkInput } from "@/lib/monitoring/mark-types";

const Input = z.object({
  kind: z.enum(["action", "page"]),
  ref: z.string().min(1).max(2000),
  status: z.enum(["done", "not_applicable"]).nullable(),
  reason: z.string().max(MAX_REASON).optional(),
});

/** Marks an action or a page as done or not applicable, or clears it. Returns an error to show, or null. */
export async function setMarkAction(siteId: string, input: MarkInput): Promise<string | null> {
  const site = await myActiveSite(siteId);
  if (!site) return "Please sign in again to save your changes.";
  const parsed = Input.safeParse(input);
  if (!parsed.success) return "We couldn't save this change.";
  const { kind, status, reason } = parsed.data;
  if (kind === "action" && status === "not_applicable" && !reason?.trim()) return "Please tell us why it doesn't apply.";
  try {
    await setMark(site, parsed.data);
    return null;
  } catch (err) {
    if (err instanceof UnknownMarkTarget) return "This item is no longer in your latest report. Please reload the page.";
    console.error("monitoring mark failed", site.id, err instanceof Error ? err.message : err);
    return "We couldn't save this change. Please try again.";
  }
}
