"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDeepReport, isDeepId } from "@/lib/deep/job";
import { canViewDeep } from "@/lib/deep/access";
import { optOut, referrerByEmail, rewardForCheckout, sendMyLink, applyToInvoice, type Tier } from "@/lib/referrals/program";
import { REWARD_COOKIE } from "@/lib/referrals/config";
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

export type RewardState = { error: string | null };
const REWARD_ERRORS = {
  used: "This reward was already used, or has expired.",
  wait: "Another reward already comes off your next invoice. Use this one after it.",
  no_subscription: "We found no Monitoring subscription that renews.",
  failed: "It didn't go through and nothing was used. Please try again in a moment.",
};

/** "Use it": off the next Monitoring invoice, or kept for the checkout that opens next. */
export async function applyRewardAction(_prev: RewardState, formData: FormData): Promise<RewardState> {
  const tier = Number(formData.get("tier")) as Tier;
  const where = formData.get("where");
  if (![1, 2, 3].includes(tier)) return { error: REWARD_ERRORS.used };
  const emails = await knownEmails();
  if (where === "invoice") {
    for (const e of emails) {
      if (!(await referrerByEmail(e))) continue;
      const result = await applyToInvoice(e, tier, emails);
      if (result !== "applied") return { error: REWARD_ERRORS[result] };
      revalidatePath("/referrals");
      return { error: null };
    }
    return { error: REWARD_ERRORS.used };
  }
  const product = where === "monitoring" ? "monitoring" : "deep";
  const reward = await rewardForCheckout(emails, tier, product);
  if (!reward) return { error: REWARD_ERRORS.used };
  // Only says which reward: checked again, with who they are, when the checkout is made.
  (await cookies()).set(REWARD_COOKIE, `${tier}-${reward.percentOff ?? 0}`, { path: "/", maxAge: 86_400, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
  redirect(product === "monitoring" ? "/monitoring/subscribe?plan=solo" : "/#deep-report");
}
