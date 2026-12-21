import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { DEEP_MODEL } from "@/lib/deep/analyze";
import { PRICES } from "@/lib/stats";
import { sitesCol } from "./store";

// What Claude costs us for each followed site, month by month (UTC), so that automatic work stops
// before a site eats its share of the subscription.
//   monitoredSites/{site}/spend/{YYYY-MM}   usd, inputTokens, outputTokens, checks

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

const spendDoc = (siteId: string, month = monthKey()) => sitesCol().doc(siteId).collection("spend").doc(month);

/** Adds one check's Claude usage to the site's month. */
export async function recordSpend(siteId: string, usage: { input: number; output: number }) {
  await spendDoc(siteId).set(
    {
      usd: FieldValue.increment(costUsd(usage)),
      inputTokens: FieldValue.increment(usage.input),
      outputTokens: FieldValue.increment(usage.output),
      checks: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
}

/** What the site has cost this month, in dollars. */
export async function monthSpendUsd(siteId: string, month = monthKey()): Promise<number> {
  return Number((await spendDoc(siteId, month).get()).get("usd") ?? 0);
}
