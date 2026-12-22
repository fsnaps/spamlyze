import "server-only";
import type { DeepReport, FollowUpReason } from "@/lib/deep/types";
import { actionId } from "@/lib/deep/actions";
import { getRankingUpdates } from "@/lib/gsc/update-feed";
import { isSearchUpdate, statusOf, type RankingUpdate } from "@/lib/gsc/updates";
import { checksFor, type ActionCheck } from "./checks";
import { autoFollowUpsEnabled } from "./config";
import { FollowUpError, reportHistory, startFollowUp } from "./follow-up";
import { allMarks, type MarkDoc } from "./marks";
import { alertOverBudget, followUpCostUsd, monthKey, monthSpendUsd, siteBudgetUsd } from "./spend";
import { deepIdOf, sitesCol, type MonitoredSite } from "./store";

// Runs the full analysis of a followed site again without an admin clicking. Off until
// MONITORING_AUTO_FOLLOW_UPS is "true"; part of the scheduled call of the automatic checks, so it also
// needs MONITORING_AUTO_CHECKS. A follow-up starts when:
//   update    a spam or core update ended since the last analysis (and since the site is followed)
//   actions   enough fixes were confirmed since the last analysis: every "Do first" action, or ACTIONS_CONFIRMED
//   monthly   the last analysis is MONTHLY_DAYS old
// Cost: MIN_GAP_DAYS between two runs, MAX_PER_MONTH per site, never past the site's monthly budget. Once the
// pages are loaded, and before any Claude call, deep/job.ts ends a run where nothing changed (except after an
// update) and holds one that would go past the budget. Pages that didn't change are never read again.
// Public copy never says how often.

export const MONTHLY_DAYS = 30;
export const MIN_GAP_DAYS = 10;
export const MAX_PER_MONTH = 3;
export const ACTIONS_CONFIRMED = 5;
/** Sites started per scheduled call: after a Google update they are all due at once. */
const MAX_STARTS = 3;
const DAY = 86_400_000;

export type FollowUpDue = { reason: FollowUpReason; detail: string };
type History = (DeepReport & { id: string })[];

/** When a report last loaded the site. */
const runAt = (r: DeepReport) => Math.max(...[r.createdAt, r.paidAt, r.startedAt, r.rerunAt].map((t) => t?.toMillis?.() ?? 0));
const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Why a site needs a full analysis now, or null. Looks at what is stored: no crawl, no Claude call. */
export function followUpDue(
  site: Pick<MonitoredSite, "startDeepId" | "currentDeepId" | "addedAt">,
  history: History,
  marks: MarkDoc[],
  checks: Map<string, ActionCheck>,
  updates: RankingUpdate[],
  now: number,
): FollowUpDue | null {
  const current = history.find((r) => r.id === deepIdOf(site));
  if (current?.status !== "done" || !current.analysis) return null;
  if (history.some((r) => r.status !== "done" && r.status !== "failed")) return null;
  // Every run counts here, failed or on hold included.
  if (now - Math.max(...history.map(runAt)) < MIN_GAP_DAYS * DAY) return null;
  const month = monthKey(new Date(now));
  if (history.filter((r) => r.siteId && monthKey(new Date(runAt(r))) === month).length >= MAX_PER_MONTH) return null;

  // The last time we went through the whole site.
  const last = Math.max(...history.filter((r) => r.status === "done" && !r.robotsBlocked).map(runAt));

  const followedSince = utcDay(site.addedAt.toMillis());
  const ended = updates.find((u) => isSearchUpdate(u) && statusOf(u) === "done" && u.end && u.end > utcDay(last) && u.end >= followedSince);
  if (ended) return { reason: "update", detail: ended.name };

  const doneNow = (ref: string) => marks.some((m) => m.kind === "action" && m.ref === ref && m.status === "done");
  const fresh = new Set(
    [...checks.values()].filter((c) => c.status === "confirmed" && (c.confirmedAt ?? c.checkedAt).toMillis() > last && doneNow(c.ref)).map((c) => c.ref),
  );
  // Actions that don't apply, or have no page to load, can't be confirmed: they don't hold the others back.
  const settled = (ref: string) => {
    const mark = marks.find((m) => m.kind === "action" && m.ref === ref);
    const status = checks.get(ref)?.status;
    return mark?.status === "not_applicable" || (mark?.status === "done" && (status === "confirmed" || status === "manual"));
  };
  const first = current.analysis.actions.flatMap((a, i) => (a.priority === "now" ? [actionId(a, i)] : []));
  const firstDone = first.some((ref) => fresh.has(ref)) && first.every(settled);
  if (firstDone || fresh.size >= ACTIONS_CONFIRMED) {
    return { reason: "actions", detail: `${fresh.size} ${fresh.size === 1 ? "fix" : "fixes"} confirmed` };
  }

  return now - last >= MONTHLY_DAYS * DAY ? { reason: "monthly", detail: `last analysis on ${utcDay(last)}` } : null;
}

export type SiteDue = FollowUpDue & { siteId: string; domain: string };

/** Active sites that need a full analysis now, and the ones whose budget is used up. */
export async function findDueFollowUps(now = Date.now()): Promise<{ due: SiteDue[]; overBudget: { siteId: string; domain: string; usd: number }[] }> {
  const [snap, updates] = await Promise.all([sitesCol().where("status", "==", "active").get(), getRankingUpdates()]);
  const due: SiteDue[] = [];
  const overBudget: { siteId: string; domain: string; usd: number }[] = [];
  for (const d of snap.docs) {
    const site = d.data() as MonitoredSite;
    const [history, marks] = await Promise.all([reportHistory(d.id, site.startDeepId), allMarks(d.id)]);
    const why = followUpDue(site, history, marks, await checksFor(d.id, marks), updates, now);
    if (!why) continue;
    const usd = await monthSpendUsd(d.id);
    // No room even for a run that reads no page: not worth loading the site.
    if (usd + followUpCostUsd(0) > siteBudgetUsd()) overBudget.push({ siteId: d.id, domain: site.domain, usd });
    else due.push({ siteId: d.id, domain: site.domain, ...why });
  }
  return { due, overBudget };
}

export type AutoFollowUpResult = { started: { siteId: string; deepId: string; reason: FollowUpReason }[]; held: { siteId: string; reason: string }[] };

/** Starts what is due. `waiting`: sites with action checks still to run, which come first. Never throws. */
export async function startDueFollowUps(waiting: Set<string>, now = Date.now()): Promise<AutoFollowUpResult> {
  const result: AutoFollowUpResult = { started: [], held: [] };
  if (!autoFollowUpsEnabled()) return result;
  try {
    const { due, overBudget } = await findDueFollowUps(now);
    for (const { siteId, domain, usd } of overBudget) {
      result.held.push({ siteId, reason: "over budget" });
      await alertOverBudget(siteId, domain, usd);
    }
    for (const { siteId, reason, detail } of due) {
      if (waiting.has(siteId)) {
        result.held.push({ siteId, reason: "checks still to run" });
      } else if (result.started.length >= MAX_STARTS) {
        result.held.push({ siteId, reason: "next call" });
      } else {
        try {
          result.started.push({ siteId, deepId: await startFollowUp(siteId, { reason, detail }), reason });
        } catch (err) {
          // Paused, or started by an admin meanwhile.
          result.held.push({ siteId, reason: err instanceof FollowUpError ? err.message : "could not start" });
          if (!(err instanceof FollowUpError)) console.error("monitoring auto follow-up failed", siteId, err instanceof Error ? err.message : err);
        }
      }
    }
  } catch (err) {
    console.error("monitoring auto follow-ups failed", err instanceof Error ? err.message : err);
  }
  return result;
}
