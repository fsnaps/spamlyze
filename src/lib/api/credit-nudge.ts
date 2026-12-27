import "server-only";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { cancelScheduledEmail, sendEmailDetailed } from "@/lib/brevo";
import { layout } from "@/lib/deep/emails";
import { site } from "@/lib/site";
import { accounts, type ApiAccount } from "./accounts";
import { API_PRICES } from "./config";
import { CREDIT_PACKS } from "./packs";

// Someone who created a key but never bought credits gets one reminder, a day later.
// Brevo holds the scheduled email, so no cron is needed; buying credits cancels it.

/** Delay between the first key and the reminder (Brevo accepts up to 72 h ahead). */
export const CREDIT_NUDGE_DELAY_MS = 24 * 3_600_000;

const usd = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
const p = (text: string) => `<p style="margin:0 0 12px;line-height:1.6;color:#57534e">${text}</p>`;

export function creditNudgeEmail(balanceCents: number): { subject: string; html: string } {
  const smallest = Math.min(...CREDIT_PACKS.map((x) => x.priceCents));
  const balance =
    balanceCents > 0
      ? `You still have ${usd(balanceCents)} of free credits to try it.`
      : "Your account has no credits yet, so calls with your key are refused (HTTP 402) until you add some.";
  return {
    subject: "Your Spamlyze API key is ready: add credits to make your first call",
    html: layout(
      "Your API key is ready",
      p(`You created a Spamlyze API key yesterday. ${balance}`) +
        p(
          `A Quick Check costs ${usd(API_PRICES.quickCheck)} and a Deep Report ${usd(API_PRICES.deepReport)} (up to 500 pages). ` +
            `Credits are prepaid, with no subscription. The smallest pack is ${usd(smallest)}: enough for a full Deep Report and a few Quick Checks. ` +
            "Credits work for the API and for the MCP server (Claude, Cursor and other AI agents).",
        ) +
        p(
          `Getting started: <a href="${site.url}/docs/api" style="color:#dc2626">API docs</a> · <a href="${site.url}/docs/mcp" style="color:#dc2626">MCP setup</a>.`,
        ) +
        p("Something blocked you or is missing? Just reply to this email, we read every answer."),
      `${site.url}/account`,
      "Add credits",
    ),
  };
}

/**
 * Called after a key is created. Schedules the reminder once per account, only if the account has
 * never bought credits. Never throws: a failed reminder must not break key creation.
 */
export async function scheduleCreditNudge(accountId: string, account: ApiAccount): Promise<void> {
  try {
    if (account.creditNudge || account.stripeCustomerId || account.beta) return;
    const ref = accounts().doc(accountId);
    // Claim first, so two keys created at once don't schedule two emails.
    const claimed = await ref.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.get("creditNudge")) return false;
      tx.update(ref, { creditNudge: { status: "scheduling", at: null, messageId: null } });
      return true;
    });
    if (!claimed) return;
    const at = new Date(Date.now() + CREDIT_NUDGE_DELAY_MS);
    const { subject, html } = creditNudgeEmail(account.balanceCents);
    const sent = await sendEmailDetailed(account.email, subject, html, { scheduledAt: at });
    await ref.update({
      creditNudge: sent.ok
        ? { status: "scheduled", at: Timestamp.fromDate(at), messageId: sent.messageId ?? null }
        : { status: "failed", at: null, messageId: null },
    });
  } catch (err) {
    console.error("credit nudge failed", err);
  }
}

/** Called when credits are bought or added by hand: the reminder is no longer needed. Never throws. */
export async function cancelCreditNudge(accountId: string): Promise<void> {
  try {
    const ref = accounts().doc(accountId);
    const nudge = (await ref.get()).get("creditNudge") as ApiAccount["creditNudge"];
    if (nudge?.status !== "scheduled" || !nudge.at || nudge.at.toMillis() < Date.now()) return;
    if (nudge.messageId) await cancelScheduledEmail(nudge.messageId);
    await ref.update({ "creditNudge.status": "cancelled", "creditNudge.cancelledAt": FieldValue.serverTimestamp() });
  } catch (err) {
    console.error("credit nudge cancel failed", err);
  }
}
