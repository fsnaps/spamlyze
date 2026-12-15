import { humanize } from "@/lib/check/labels";
import { pageKey } from "@/lib/gsc/data";
import type { ExamplePage } from "@/components/deep-report-parts";
import type { ReviewPage } from "@/components/deep-pages";
import type { DeepPage, DeepReport } from "./types";

/** What the page lists of a report need from each crawled page. */
export type ReviewedPage = Pick<DeepPage, "url" | "wordCount" | "verdict">;

/** Pages to review and example pages of a finished report, with their clicks. Shared by the Deep Report and Monitoring. */
export function reviewOf(report: DeepReport, pages: ReviewedPage[]) {
  const losses = new Map((report.gscLosses ?? []).map((l) => [pageKey(l.url), l]));
  const verdicts = new Map(pages.filter((p) => p.verdict).map((p) => [pageKey(p.url), p.verdict!.quality]));
  const lossOf = (url: string) => {
    const l = losses.get(pageKey(url));
    return l ? { before: l.before, after: l.after } : undefined;
  };
  const drop = (p: ReviewPage) => (p.loss ? p.loss.before - p.loss.after : 0);
  const flagged: ReviewPage[] = pages
    .flatMap((p) =>
      p.verdict && (p.verdict.quality === "weak" || p.verdict.quality === "spammy")
        ? [
            {
              url: p.url,
              quality: p.verdict.quality,
              words: p.wordCount,
              note: humanize(p.verdict.note),
              signals: p.verdict.signals,
              loss: lossOf(p.url),
            },
          ]
        : [],
    )
    // Biggest click losses first, then spammy before weak.
    .sort((x, y) => drop(y) - drop(x) || Number(y.quality === "spammy") - Number(x.quality === "spammy"));
  const update = report.gsc?.losers?.update;
  return {
    flagged,
    /** The update the click losses are measured around. */
    update,
    lossNote: update ? `Clicks are per 28 days, before and after the ${update}.` : undefined,
    flaggedWith: (signal: string) => flagged.filter((p) => p.signals.includes(signal)).length,
    qualityOf: (url: string) => verdicts.get(pageKey(url)),
    losingReviewed: pages.filter((p) => losses.has(pageKey(p.url))).length,
    examples: (urls: string[]): ExamplePage[] => urls.map((url) => ({ url, quality: verdicts.get(pageKey(url)), loss: lossOf(url) })),
  };
}
