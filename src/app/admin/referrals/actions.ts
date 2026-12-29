"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin/require";
import { referralsEnabled } from "@/lib/referrals/config";
import { sendPastBuyer } from "@/lib/referrals/emails";
import { inviteOnce, pastBuyers, sampleReferrer, settleReferrals } from "@/lib/referrals/program";

export type InviteState = { message: string | null; error?: boolean };

/** The email to past buyers: a test to the admin, or the real thing (once per buyer, whatever happens). */
export async function inviteAction(_prev: InviteState, formData: FormData): Promise<InviteState> {
  const admin = await requireAdmin();
  if (!referralsEnabled()) return { message: "The program is off (REFERRALS_ENABLED).", error: true };
  if (formData.get("do") === "test") {
    const ok = await sendPastBuyer(sampleReferrer(), admin);
    return ok ? { message: `Test sent to ${admin}.` } : { message: "Brevo refused the email.", error: true };
  }
  if (formData.get("confirm") !== "on") return { message: "Tick the box first.", error: true };
  let sent = 0;
  let failed = 0;
  for (const email of await pastBuyers()) {
    if (await inviteOnce(email, "deep", (r) => sendPastBuyer(r))) sent++;
    else failed++;
  }
  revalidatePath("/admin/referrals");
  return { message: `${sent} sent${failed ? `, ${failed} not sent (press again to retry them)` : ""}.`, error: failed > 0 };
}

export async function settleAction(): Promise<InviteState> {
  await requireAdmin();
  const r = await settleReferrals();
  revalidatePath("/admin/referrals");
  return { message: `${r.confirmed} counted, ${r.rejected} refused, ${r.failed} to retry.`, error: r.failed > 0 };
}
