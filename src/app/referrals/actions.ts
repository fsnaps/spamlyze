"use server";

import { getDeepReport, isDeepId } from "@/lib/deep/job";
import { canViewDeep } from "@/lib/deep/access";
import { optOut, referrerByEmail, sendMyLink } from "@/lib/referrals/program";
import { knownEmails } from "@/lib/referrals/visitor";

export async function stopEmailsAction(): Promise<{ stopped: boolean }> {
  for (const e of await knownEmails()) {
    if (await referrerByEmail(e)) {
      await optOut(e);
      return { stopped: true };
    }
  }
  return { stopped: false };
}

export type SendLinkState = { status: "idle" | "sent" | "error" };

/** From a finished report: emails the referral link to its buyer. The page never shows it, a report can be shared. */
export async function sendMyLinkAction(_prev: SendLinkState, formData: FormData): Promise<SendLinkState> {
  const id = String(formData.get("id") ?? "");
  const report = isDeepId(id) ? await getDeepReport(id) : null;
  if (!report?.email || !report.stripeSessionId || report.accountId || report.test || report.refunded || report.status !== "done") return { status: "error" };
  if (!(await canViewDeep(id, report))) return { status: "error" };
  return { status: (await sendMyLink(report.email)) ? "sent" : "error" };
}
