import { humanize } from "@/lib/check/labels";
import { pageKey } from "@/lib/gsc/data";
import { fmtDay } from "@/lib/gsc/update-pages";
import { actionId } from "./actions";
import type { ExamplePage } from "@/components/deep-report-parts";
import type { ReviewPage } from "@/components/deep-pages";
import type { DeepPage, DeepReport } from "./types";

/** What the page lists of a report need from each crawled page. */
export type ReviewedPage = Pick<DeepPage, "url" | "wordCount" | "verdict" | "actionId">;

/** Pages to review and example pages of a finished report, with their clicks. Shared by the Deep Report and Monitoring. */
export function reviewOf(report: DeepReport, pages: ReviewedPage[]) {
  const losses = new Map((report.gscLosses ?? []).map((l) => [pageKey(l.url), l]));
  const verdicts = new Map(pages.filter((p) => p.verdict).map((p) => [pageKey(p.url), p.verdict!.quality]));
  const lossOf = (url: string) => {
    const l = losses.get(pageKey(url));
    return l ? { before: l.before, after: l.after } : undefined;
  };
  const drop = (p: ReviewPage) => (p.loss ? p.loss.before - p.loss.after : 0);
  const toReview = (p: ReviewedPage): ReviewPage => ({
    url: p.url,
    quality: p.verdict?.quality ?? "ok",
    words: p.wordCount,
    note: humanize(p.verdict?.note ?? ""),
    signals: p.verdict?.signals ?? [],
    loss: lossOf(p.url),
  });
  // Biggest click losses first, then spammy before weak.
  const worstFirst = (x: ReviewPage, y: ReviewPage) =>
    drop(y) - drop(x) || Number(y.quality === "spammy") - Number(x.quality === "spammy");
  const flagged = pages
    .filter((p) => p.verdict?.quality === "weak" || p.verdict?.quality === "spammy")
    .map(toReview)
    .sort(worstFirst);

  /** Each page under the one action that deals with it, and the flagged pages no action covers. */
  const byAction = () => {
    const actions = report.analysis?.actions ?? [];
    const owner = new Map<string, string>();
    // The plan's own examples first, then the pages matched to an action.
    actions.forEach((a, i) => a.affectedUrls.forEach((u) => owner.has(pageKey(u)) || owner.set(pageKey(u), actionId(a, i))));
    const ids = new Set(actions.map(actionId));
    for (const p of pages) if (p.actionId && ids.has(p.actionId) && !owner.has(pageKey(p.url))) owner.set(pageKey(p.url), p.actionId);
    const groups = new Map<string, ReviewPage[]>([...ids].map((id) => [id, []]));
    for (const p of pages) groups.get(owner.get(pageKey(p.url)) ?? "")?.push(toReview(p));
    groups.forEach((list) => list.sort(worstFirst));
    return { groups, others: flagged.filter((p) => !owner.has(pageKey(p.url))) };
  };
  const fall = report.gsc?.trafficDrop;
  // The losses follow the worst update, or the drop itself when it started outside any update.
  const update = report.gsc?.losers?.update ?? (losses.size && fall?.kind === "drop" ? `drop that started around ${fmtDay(fall.start)}` : undefined);
  return {
    flagged,
    byAction,
    /** The update the click losses are measured around. */
    update,
    lossNote: update ? `Clicks are per 28 days, before and after the ${update}.` : undefined,
    flaggedWith: (signal: string) => flagged.filter((p) => p.signals.includes(signal)).length,
    qualityOf: (url: string) => verdicts.get(pageKey(url)),
    losingReviewed: pages.filter((p) => losses.has(pageKey(p.url))).length,
    examples: (urls: string[]): ExamplePage[] => urls.map((url) => ({ url, quality: verdicts.get(pageKey(url)), loss: lossOf(url) })),
  };
}
