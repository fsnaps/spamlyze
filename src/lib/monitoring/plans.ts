// Monitoring subscription plans. Prices come from the environment so they can change without a
// code change (they must match the Stripe prices: checkout refuses a mismatch).
// No "server-only": the types and display helpers are shared with client components.
// Public copy rule: never state how often sites are re-checked, and never promise a result.

export type MonitoringPlanId = "solo" | "trio" | "xl";

export type MonitoringPlan = {
  id: MonitoringPlanId;
  name: string;
  /** Sites the subscription can follow at once. */
  sites: number;
  /** Pages followed per site, homepage included. */
  pagesPerSite: number;
  /** Monthly price in US cents. */
  priceCents: number;
};

const cents = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return Number.isInteger(v) && v > 0 ? v : fallback;
};

export function monitoringPlans(): MonitoringPlan[] {
  return [
    { id: "solo", name: "Monitoring", sites: 1, pagesPerSite: 500, priceCents: cents("MONITORING_SOLO_PRICE_CENTS", 3900) },
    { id: "trio", name: "Monitoring 3 sites", sites: 3, pagesPerSite: 500, priceCents: cents("MONITORING_TRIO_PRICE_CENTS", 8900) },
    { id: "xl", name: "Monitoring XL", sites: 1, pagesPerSite: 2500, priceCents: cents("MONITORING_XL_PRICE_CENTS", 6900) },
  ];
}

export const getMonitoringPlan = (id: unknown): MonitoringPlan | null =>
  monitoringPlans().find((p) => p.id === id) ?? null;

/** First month discount offered right after a Deep Report, in percent (0 turns it off). */
export function firstMonthPercentOff(): number {
  const v = Number(process.env.MONITORING_FIRST_MONTH_PERCENT_OFF ?? 40);
  return v > 0 && v < 100 ? v : 0;
}

/** Hours after a Deep Report is paid during which the first month discount can be used (new purchases). */
export function offerHours(): number {
  const v = Number(process.env.MONITORING_OFFER_HOURS ?? 48);
  return v > 0 ? v : 48;
}

/** Window of reports paid before the window was stored with each report (it was 5 days then). */
const LEGACY_OFFER_HOURS = 120;

/**
 * Last moment a Deep Report's first month discount can be used, in ms. The window is stored at
 * payment (monitoringOfferHours), so changing MONITORING_OFFER_HOURS never shortens an offer
 * already given.
 */
export function offerUntilMs(deep: { paidAt?: { toMillis?: () => number } | null; monitoringOfferHours?: unknown }): number | null {
  const paidAt = deep.paidAt?.toMillis?.();
  if (!paidAt) return null;
  const h = typeof deep.monitoringOfferHours === "number" && deep.monitoringOfferHours > 0 ? deep.monitoringOfferHours : LEGACY_OFFER_HOURS;
  return paidAt + h * 3_600_000;
}

/** First month price with the offer: what the Stripe percent-off coupon charges ($39 at -40% is $23.40). */
export const discountedCents = (priceCents: number, percentOff: number) =>
  Math.round((priceCents * (100 - percentOff)) / 100);

/** Version of the "no guarantee" checkbox text, stored with each subscription. */
export const NO_GUARANTEE_VERSION = "2026-12-15";
export const NO_GUARANTEE_TEXT =
  "I understand Spamlyze suggests preventive actions and cannot guarantee that my site won't be affected by a Google update. I ask for the subscription to start right away.";
