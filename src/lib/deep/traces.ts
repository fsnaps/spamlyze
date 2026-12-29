import { isMassPublishing } from "./publishing";
import type { DeepReport } from "./types";

// "Other spam traces" of a report in one line each, for the Monitoring dashboard and its API.
// The full cards are in components/search-signals.tsx.

/** Above this share of impressions, "suspicious" searches are simply what the site is about (or its language). */
export const SUSPICIOUS_MAX_SHARE = 0.3;
/** Share of sitemap pages Google never showed from which it is a warning. */
export const NOT_SHOWN_BAD_PCT = 40;

export type TraceId = "brand" | "hacked" | "not_shown" | "pace" | "past";
export type Trace = { id: TraceId; title: string; warning: boolean; text: string };

const n = (x: number) => x.toLocaleString("en-US");

/** What the report could look at. A trace with no data is left out, never shown as fine. */
export function tracesOf(r: Pick<DeepReport, "gsc" | "indexCoverage" | "domainHistory" | "publishingPace">): Trace[] {
  const traces: Trace[] = [];
  const signals = r.gsc?.signals;
  const brand = signals?.brand;
  const measured = brand?.updates.filter((u) => u.verdict !== "too_small") ?? [];
  if (brand && measured.length) {
    const lost = measured.filter((u) => u.verdict === "lost");
    traces.push({
      id: "brand",
      title: "Searches for your own name",
      warning: lost.length > 0,
      text: lost.length ? `Dropped after the ${lost.map((u) => u.name).join(" and the ")}.` : "Held up through Google's updates.",
    });
  }
  const s = signals?.suspicious;
  if (s && (s.shareOfImpressions ?? 0) <= SUSPICIOUS_MAX_SHARE) {
    traces.push({
      id: "hacked",
      title: "Signs of hacked content",
      warning: s.queries > 0,
      text: s.queries
        ? `${n(s.queries)} casino, pharma, adult or foreign-script ${s.queries === 1 ? "search" : "searches"} showed ${n(s.pages)} of your pages.`
        : "No casino, pharma, adult or foreign-script searches showed your pages.",
    });
  }
  const c = r.indexCoverage;
  if (c) {
    const pct = Math.round(c.withoutImpressionsShare * 100);
    traces.push({
      id: "not_shown",
      title: "Pages Google doesn't show",
      warning: pct >= NOT_SHOWN_BAD_PCT,
      text: `${c.approximate ? "About " : ""}${n(c.withoutImpressions)} of ${n(c.sitemapPages)} sitemap pages (${pct}%) had no impression in 90 days.`,
    });
  }
  const p = r.publishingPace;
  if (p && !p.sameDate) {
    const mass = isMassPublishing(p.burst);
    traces.push({
      id: "pace",
      title: "Publishing pace",
      warning: mass,
      text: mass && p.burst ? `${n(p.burst.pages)} pages published or updated between ${p.burst.from} and ${p.burst.to}.` : "No sudden wave of new pages.",
    });
  }
  const h = r.domainHistory;
  if (h?.status === "found") {
    traces.push({
      id: "past",
      title: "Your domain's past",
      warning: h.gaps.length > 0,
      text: h.gaps.length
        ? `Nothing archived from ${h.gaps.map((g) => `${g.from} to ${g.to}`).join(", or from ")}: the domain may have lapsed.`
        : `Archived since ${h.firstSeen.slice(0, 4)}, with no long gap.`,
    });
  }
  return traces;
}
