import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { DEEP_MODEL } from "@/lib/deep/analyze";
import { db } from "@/lib/firebase-admin";
import { notifyAdmin } from "@/lib/notify";
import { site } from "@/lib/site";
import { PRICES } from "@/lib/stats";
import { sitesCol } from "./store";

// What Claude costs us for each followed site, month by month (UTC), so that automatic work stops
// before a site eats its share of the subscription.
//   monitoredSites/{site}/spend/{YYYY-MM}   usd, inputTokens, outputTokens, checks, reports

/** Month key in UTC, e.g. "2026-12". */
export const monthKey = (at = new Date()) => at.toISOString().slice(0, 7);

/** Claude spend allowed per site and per month for automatic work. Manual admin checks still run past it. */
export const siteBudgetUsd = () => {
  const n = Number(process.env.MONITORING_SITE_BUDGET_USD);
  return Number.isFinite(n) && n >= 0 && process.env.MONITORING_SITE_BUDGET_USD !== "" ? n : 15;
};

/** Cost of a call at the price of the model the checks use (Opus unless DEEP_REPORT_MODEL says Haiku). */
export function costUsd(usage: { input: number; output: number }): number {
  const price = DEEP_MODEL().includes("haiku") ? PRICES.haiku : PRICES.opus;
  return (usage.input * price.input + usage.output * price.output) / 1_000_000;
}

/**
 * What a follow-up report should cost at most, from the pages Claude has to read. Measured on Opus: a report
 * goes from $0.65 (50 pages) to $3.35 (500 pages), about $17 at 2,500; plus the plan and Search Console data.
 */
export const followUpCostUsd = (pagesToRead: number) => 0.6 + 0.0065 * pagesToRead;

const spendDoc = (siteId: string, month = monthKey()) => sitesCol().doc(siteId).collection("spend").doc(month);

/** Adds the Claude usage of one action check, or of one follow-up report, to the site's month. */
export async function recordSpend(siteId: string, usage: { input: number; output: number }, kind: "check" | "report" = "check") {
  await spendDoc(siteId).set(
    {
      usd: FieldValue.increment(costUsd(usage)),
      inputTokens: FieldValue.increment(usage.input),
      outputTokens: FieldValue.increment(usage.output),
      [kind === "check" ? "checks" : "reports"]: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
}

/** What the site has cost this month, in dollars. */
export async function monthSpendUsd(siteId: string, month = monthKey()): Promise<number> {
  return Number((await spendDoc(siteId, month).get()).get("usd") ?? 0);
}

/** Emails the team once per site and month when the site goes over its budget. */
export async function alertOverBudget(siteId: string, domain: string, usd: number) {
  const ref = spendDoc(siteId);
  const first = await db().runTransaction(async (tx) => {
    if ((await tx.get(ref)).get("alertedAt")) return false;
    tx.set(ref, { alertedAt: FieldValue.serverTimestamp() }, { merge: true });
    return true;
  });
  if (!first) return;
  await notifyAdmin(
    "deep",
    `Monitoring: ${domain} is over its Claude budget`,
    [
      `${domain} has cost $${usd.toFixed(2)} in Claude calls this month (budget $${siteBudgetUsd().toFixed(2)}).`,
      "Automatic checks and follow-ups wait for next month. The admin buttons still work.",
    ],
    `${site.url}/admin/monitoring`,
  );
}
