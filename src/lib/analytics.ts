// Client-side helpers for Google Analytics. GA only loads after the visitor accepts (see components/analytics.tsx).

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

export const GA_ID = process.env.NEXT_PUBLIC_GA_ID;
/**
 * v2 (Dec 2026) covers Google Ads conversion measurement too. A "granted" stored under the old key
 * only covered analytics, so those visitors are asked again; an old "denied" still counts.
 */
export const CONSENT_KEY = "sl-consent-v2";
const OLD_CONSENT_KEY = "sl-consent";
export const CONSENT_EVENT = "sl-consent-open";

export type Consent = "granted" | "denied";

export function readConsent(): Consent | null {
  try {
    const v = localStorage.getItem(CONSENT_KEY);
    if (v === "granted" || v === "denied") return v;
    return localStorage.getItem(OLD_CONSENT_KEY) === "denied" ? "denied" : null;
  } catch {
    return null;
  }
}

export function saveConsent(value: Consent) {
  try {
    localStorage.setItem(CONSENT_KEY, value);
  } catch {}
}

/** Sends a GA event. A no-op until the visitor has accepted analytics. */
export function trackEvent(name: string, params: Record<string, unknown> = {}) {
  window.gtag?.("event", name, params);
}

/** Reopens the cookie banner (footer link). */
export function openConsent() {
  window.dispatchEvent(new Event(CONSENT_EVENT));
}

/** What we record about where a visit came from: only "came from a Google Ads click", nothing personal. */
export type AdSource = "google-ads";
const AD_SOURCE_KEY = "sl-src";

/** True for a landing URL that comes from a Google Ads click (auto-tagging or our UTM suffix). */
export function isAdLanding(search: string): boolean {
  const q = new URLSearchParams(search);
  return q.has("gclid") || q.has("gbraid") || q.has("wbraid") || (q.get("utm_source") === "google" && q.get("utm_medium") === "cpc");
}

/**
 * Remembers, for this tab only (sessionStorage, gone when it closes), that the visit started with an
 * ad click. Works without the cookie consent: no identifier, only counted in aggregate on our side.
 */
export function rememberAdLanding() {
  try {
    if (isAdLanding(window.location.search)) sessionStorage.setItem(AD_SOURCE_KEY, "google-ads");
  } catch {}
}

export function adSource(): AdSource | undefined {
  try {
    return sessionStorage.getItem(AD_SOURCE_KEY) === "google-ads" ? "google-ads" : undefined;
  } catch {
    return undefined;
  }
}
