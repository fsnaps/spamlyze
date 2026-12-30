import { LARGE_TIER_MAX_PAGES } from "@/lib/pricing";
import { percentLabel } from "@/lib/check/coverage";
import type { DeepReport } from "./types";

const fmt = (x: number) => x.toLocaleString("en-US");

/**
 * What a Deep Report didn't review because the site is bigger than the size bought (100, 500 or
 * 2,500 pages), or null when the size covers the site. Pages that failed to load on a site within
 * the limit are explained elsewhere. The score is never adjusted for it: it rates the pages read.
 */
export function partialReview(report: Pick<DeepReport, "maxPages" | "sitemapUrlCount">, reviewed: number) {
  const listed = report.sitemapUrlCount ?? 0;
  if (!reviewed || listed <= (report.maxPages ?? LARGE_TIER_MAX_PAGES) || reviewed >= listed) return null;
  const unseen = listed - reviewed;
  const percent = percentLabel((reviewed / listed) * 100);
  const most = reviewed / listed >= 0.5;
  const left = `${fmt(unseen)} ${unseen === 1 ? "page wasn't" : "pages weren't"} reviewed`;
  return {
    unseen,
    percent,
    /** Half the site or more was reviewed: a plain note is enough, no warning. */
    most,
    title: `${fmt(reviewed)} of your ${fmt(listed)} pages reviewed (${percent}). About ${left}.`,
    detail: most
      ? "The risk score and action plan are based on the pages we read. When you fix a type of page, apply the same fix to the similar pages that aren't listed here."
      : "The risk score only rates the pages we read, so it may be different for the rest of your site. Look for the same problems on similar pages that aren't listed here.",
  };
}
