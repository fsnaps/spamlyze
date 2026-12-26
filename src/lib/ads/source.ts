/**
 * Google Ads attribution on our side, independent of the cookie banner. The browser tells us
 * "this visit started with an ad click" (lib/analytics.ts, adSource) when it starts a Quick Check
 * or a checkout; we store that one word on the report or the Stripe session and count it in the
 * daily stats. No click id, no identifier: the Ads tile in /admin is all it feeds.
 */
export const AD_SOURCE = "google-ads";
export type Acquisition = typeof AD_SOURCE;

/** The only value accepted from a request body; anything else is ignored. */
export const parseAcquisition = (v: unknown): Acquisition | undefined => (v === AD_SOURCE ? AD_SOURCE : undefined);
