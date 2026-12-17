import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { db } from "@/lib/firebase-admin";
import { notifyAdmin } from "@/lib/notify";

// When the Claude API can't serve us for a while, either because the Anthropic credit balance ran
// out (auto-reload late or its card declined) or because the API is overloaded, a paid report
// shouldn't fail and get refunded within seconds. Callers pause and try again later instead, and the
// team gets one email about it.

/**
 * billing: the Anthropic account has no credits left (HTTP 402, or 400 "credit balance is too low").
 * busy: rate limited (429) or overloaded (529), still failing after the SDK's own retry.
 */
export type ClaudeOutage = "billing" | "busy";

export function claudeOutageOf(err: unknown): ClaudeOutage | null {
  if (!(err instanceof Anthropic.APIError)) return null;
  const type = (err.error as { error?: { type?: string } } | undefined)?.error?.type;
  if (err.status === 402 || type === "billing_error" || /credit balance/i.test(err.message ?? "")) return "billing";
  if (err.status === 429 || err.status === 529 || type === "overloaded_error" || type === "rate_limit_error") return "busy";
  return null;
}

/** One alert per outage kind per hour at most, whatever the number of reports and checks hitting it. */
const ALERT_EVERY_MS = 60 * 60 * 1000;

/** Emails the team about a Claude outage. Never throws. */
export async function alertClaudeOutage(kind: ClaudeOutage, where: string, detail?: string): Promise<void> {
  try {
    const ref = db().collection("alerts").doc(`claude-${kind}`);
    const send = await db().runTransaction(async (tx) => {
      const last = ((await tx.get(ref)).data()?.sentAt as number | undefined) ?? 0;
      if (Date.now() - last < ALERT_EVERY_MS) return false;
      tx.set(ref, { sentAt: Date.now(), where });
      return true;
    });
    if (!send) return;
    await notifyAdmin(
      "deep",
      kind === "billing" ? "Claude API: credit balance too low" : "Claude API: overloaded",
      kind === "billing"
        ? [
            `The Claude API refused a call from ${where}: the Anthropic credit balance is too low.`,
            "Paid Deep Reports are paused, not failed: they retry on their own and resume as soon as credits are back (they're refunded only if it lasts over 12 hours).",
            "Free Quick Checks fail meanwhile with a \"try again in a few minutes\" message; API checks are refunded.",
            "Top up or check auto-reload at console.anthropic.com > Settings > Billing.",
            ...(detail ? [`Error: ${detail}`] : []),
          ]
        : [
            `The Claude API is rate limited or overloaded (seen from ${where}). Deep Reports wait and retry on their own.`,
            ...(detail ? [`Error: ${detail}`] : []),
          ],
    );
  } catch (err) {
    console.error("claude outage alert failed", err instanceof Error ? err.message : err);
  }
}
