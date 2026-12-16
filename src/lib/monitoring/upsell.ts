import "server-only";
import type { DeepReport } from "@/lib/deep/types";
import { monitoringEnabled } from "./config";
import { discountedCents, firstMonthPercentOff, getMonitoringPlan, offerDays, type MonitoringPlan } from "./plans";

// The Monitoring pitch after a Deep Report bought on the site: on the finished report and in the
// "report ready" email. With the first month discount while the buyer can still use it (same rules
// as offerFromDeep in billing.ts: MONITORING_OFFER_DAYS after payment, once).
// Public copy rule: never state how often sites are re-checked, and never promise a result.

export type MonitoringUpsell = {
  /** Already subscribed from this report: point to the dashboard instead. */
  subscribed: boolean;
  plan: MonitoringPlan;
  /** 0 when the offer is over (or off). */
  percentOff: number;
  firstMonthCents: number;
  /** Last moment the offer can be used, in ms. */
  offerUntil: number | null;
  /** Path to subscribe, with the plan preselected (and the offer when it applies). */
  subscribePath: string;
  /** Path to the page that explains Monitoring, carrying the offer to its plans. */
  learnPath: string;
};

export function monitoringUpsellFor(id: string, report: DeepReport, now = Date.now()): MonitoringUpsell | null {
  // Only reports bought on the site: API reports belong to integrators, follow-ups are already Monitoring.
  if (!monitoringEnabled() || report.source === "api" || report.source === "monitoring" || report.siteId || report.test)
    return null;
  const plan = getMonitoringPlan((report.maxPages ?? 500) > 500 ? "xl" : "solo")!;
  const extra = report as DeepReport & {
    monitoringSubscriptionId?: string;
    monitoringOfferUsedAt?: unknown;
  };
  const paidAt = report.paidAt?.toMillis?.();
  const until = paidAt ? paidAt + offerDays() * 86_400_000 : null;
  const pct = firstMonthPercentOff();
  const offer =
    pct > 0 &&
    Boolean(process.env.MONITORING_STRIPE_COUPON_FIRST_MONTH) &&
    until !== null &&
    now <= until &&
    !extra.monitoringOfferUsedAt;
  const percentOff = offer ? pct : 0;
  const deep = offer ? `&deep=${encodeURIComponent(id)}` : "";
  return {
    subscribed: Boolean(extra.monitoringSubscriptionId),
    plan,
    percentOff,
    firstMonthCents: percentOff ? discountedCents(plan.priceCents, percentOff) : plan.priceCents,
    offerUntil: offer ? until : null,
    subscribePath: `/monitoring/subscribe?plan=${plan.id}${deep}`,
    learnPath: offer ? `/monitoring?deep=${encodeURIComponent(id)}` : "/monitoring",
  };
}

export const usd = (cents: number) => (cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`);

/** "Dec 21" style date of the offer's end, in UTC (the email and the page say the same day). */
export const offerEnds = (ms: number) =>
  new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
