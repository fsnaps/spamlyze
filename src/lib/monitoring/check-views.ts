import "server-only";
import type { DeepReport } from "@/lib/deep/types";
import type { CheckViews } from "./check-view";
import type { ActionCheck } from "./checks";
import type { MarkDoc } from "./marks";

const LEFT_SHOWN = 3;

const pathOf = (url: string) => {
  const u = new URL(url);
  return `${u.pathname}${u.search}`;
};

/** The latest check of each ticked action as the customer sees it: no cost, no internals. */
export function checkViews(marks: MarkDoc[], checks: Map<string, ActionCheck>, report: DeepReport): CheckViews {
  const analyzedAt = Math.max(...[report.createdAt, report.startedAt, report.rerunAt].map((t) => t?.toMillis?.() ?? 0));
  const views: CheckViews = {};
  for (const m of marks) {
    if (m.kind !== "action" || m.status !== "done") continue;
    const check = checks.get(m.ref);
    // A plan only lists what is still to fix: an action ticked, and last checked, before this follow-up was found again by it.
    const seenAt = Math.max(m.markedAt?.toMillis() ?? 0, check?.checkedAt.toMillis() ?? 0);
    const foundAgain = Boolean(report.siteId) && seenAt < analyzedAt;
    if (!check && !foundAgain) continue;
    const pages = check?.pages ?? [];
    views[m.ref] = {
      status: check?.status ?? "not_detected",
      fixed: pages.filter((p) => p.result === "fixed").length,
      checked: pages.length,
      total: check?.totalPages ?? 0,
      left: pages.filter((p) => p.result !== "fixed").slice(0, LEFT_SHOWN).map((p) => pathOf(p.url)),
      foundAgain,
    };
  }
  return views;
}
