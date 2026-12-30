import type { Metrics } from "./metrics";

/**
 * How much of the site a Quick Check saw. The total is never below the pages analyzed.
 * Checks made before knownPageCount existed fall back to sitemap URLs plus the homepage.
 */
export function coverage(sampled: number, metrics: Pick<Metrics, "sitemapUrlCount" | "knownPageCount">) {
  const known =
    typeof metrics.knownPageCount === "number"
      ? metrics.knownPageCount
      : metrics.knownPageCount === undefined && typeof metrics.sitemapUrlCount === "number" && metrics.sitemapUrlCount > 0
        ? metrics.sitemapUrlCount + 1
        : null;
  const total = known === null ? null : Math.max(known, sampled);
  const unseen = total === null ? 0 : total - sampled;
  const share = total ? Math.min(100, Math.max(1, Math.round((sampled / total) * 100))) : null;
  /** Every page we found was analyzed: no coverage warning, no "check every page" pitch. */
  const complete = total !== null && unseen === 0;
  /** The share as people should read it: "0.4%" rather than a rounded-up "1%" on a big site. */
  const percent = total ? percentLabel((sampled / total) * 100) : null;
  return { total, share, percent, unseen, complete, confidence: confidenceFor(total, complete) };
}

/**
 * Beyond these sizes a 15-page sample says less and less about the whole site:
 * up to SAMPLE_MAX_PAGES the sample score is shown as is; up to LOW_CONFIDENCE_MAX_PAGES it comes
 * with a warning that it may be wrong; above that there is no score at all, only what the sample showed.
 */
export const SAMPLE_MAX_PAGES = 150;
export const LOW_CONFIDENCE_MAX_PAGES = 500;

/**
 * - "whole": every page was checked, the score is a verdict on the site.
 * - "sample": a fair share was checked (or the size is unknown), the score is a sample score.
 * - "low": the sample score is shown with a warning (151-500 pages).
 * - "none": too little was checked to score the site (over 500 pages).
 */
export type Confidence = "whole" | "sample" | "low" | "none";

function confidenceFor(total: number | null, complete: boolean): Confidence {
  if (complete) return "whole";
  if (total === null || total <= SAMPLE_MAX_PAGES) return "sample";
  return total <= LOW_CONFIDENCE_MAX_PAGES ? "low" : "none";
}

export function percentLabel(p: number): string {
  if (p >= 99.5) return "100%";
  if (p >= 10) return `${Math.round(p)}%`;
  if (p >= 1) return `${Math.round(p * 10) / 10}%`.replace(".0%", "%");
  if (p >= 0.1) return `${Math.round(p * 10) / 10}%`;
  return "<0.1%";
}

export const pagesWord = (n: number) => (n === 1 ? "page" : "pages");

type Coverage = ReturnType<typeof coverage>;
const fmt = (x: number) => x.toLocaleString("en-US");

/**
 * What a Quick Check leads with. A score from a 15-page sample of a 400-page site reads as
 * "my site is fine", so unless every page was checked, the headline is what we saw on the
 * sample and how much we didn't see; the score becomes a secondary "sample score".
 * Shared by the report page, the emails and the public API so they never disagree.
 */
export function quickHeadline(sampled: number, c: Coverage, flagged: number) {
  /** The score describes the whole site only when every page we found was analyzed. */
  const scoreIsVerdict = c.complete;
  const onSample = `on the ${sampled} ${pagesWord(sampled)} we checked`;
  const title =
    c.confidence === "none"
      ? flagged > 0
        ? `${flagged} warning ${flagged === 1 ? "sign" : "signs"} already, on just ${c.percent} of your site`
        : `We checked ${c.percent} of your site. That's not enough to say it's safe.`
      : flagged > 0
        ? `${flagged} warning ${flagged === 1 ? "sign" : "signs"} ${onSample}`
        : `No major warning sign ${onSample}`;
  const unchecked =
    c.total !== null
      ? `${fmt(c.unseen)} of your ${fmt(c.total)} pages ${c.unseen === 1 ? "wasn't" : "weren't"} checked`
      : "We found no sitemap, so we can't tell how many pages weren't checked";
  const detail =
    c.confidence === "none"
      ? `${unchecked}. Spam problems often sit in one type of page repeated across a site, which a ${sampled}-page sample can easily miss.`
      : c.total !== null
        ? `${unchecked}${flagged > 0 ? ", so we can't tell how far these go" : ", so this doesn't clear the rest of your site"}.`
        : `${unchecked}.`;
  /** Whether a score is shown at all: not when too little of the site was checked. */
  const showScore = c.confidence !== "none";
  /** The warning that goes with a sample score on a 151-500 page site. */
  const scoreWarning =
    c.confidence === "low" ? `Only ${c.percent} of your site was checked: this score may be wrong for the rest.` : null;
  return { scoreIsVerdict, showScore, scoreWarning, title, unchecked, detail };
}
