import "server-only";

/**
 * Public API settings. The API stays closed to the public until API_ENABLED is "true";
 * accounts flagged `beta` can use it before that, to test in production.
 */
export const apiEnabled = () => process.env.API_ENABLED === "true";

/** Prices in US cents, charged from the prepaid balance. */
export const API_PRICES = {
  quickCheck: Number(process.env.API_QUICK_CHECK_CENTS ?? 15),
  /** Deep Report up to API_DEEP_BASE_PAGES pages. */
  deepReport: Number(process.env.API_DEEP_REPORT_CENTS ?? 1200),
  /** Each started block of 100 pages over API_DEEP_BASE_PAGES. */
  deepReportPer100ExtraPages: Number(process.env.API_DEEP_EXTRA_100_PAGES_CENTS ?? 200),
};

/** Pages covered by the base Deep Report price, and the most one report can review. */
export const API_DEEP_BASE_PAGES = 500;
export const API_DEEP_MAX_PAGES = 2500;

/** Price of a Deep Report of up to `maxPages` pages: $12 up to 500, then +$2 per started 100 pages (2,500 = $52). */
export const apiDeepReportCents = (maxPages: number) =>
  API_PRICES.deepReport + Math.ceil(Math.max(0, maxPages - API_DEEP_BASE_PAGES) / 100) * API_PRICES.deepReportPer100ExtraPages;

/** Default cap on what one account may spend per UTC day, in cents. */
export const DEFAULT_DAILY_SPEND_CAP_CENTS = Number(process.env.API_DAILY_SPEND_CAP_CENTS ?? 10_000);
