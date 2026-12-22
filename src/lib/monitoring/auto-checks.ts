import "server-only";
import { Timestamp } from "firebase-admin/firestore";
import { db } from "@/lib/firebase-admin";
import { signTask, verifySignedTask } from "@/lib/deep/tasks";
import { checkAction, CheckError, checksFor, type ActionCheck } from "./checks";
import { autoChecksEnabled } from "./config";
import { startDueFollowUps, type AutoFollowUpResult } from "./auto-follow-ups";
import { sendDueUpdates, type AutoUpdateResult } from "./auto-updates";
import { allMarks, type MarkDoc } from "./marks";
import { alertOverBudget, costUsd, monthSpendUsd, siteBudgetUsd } from "./spend";
import { sitesCol, type MonitoredSite } from "./store";

// Checks the actions customers ticked "Done" without an admin clicking: Cloud Scheduler calls
// /api/internal/monitoring-checks, which runs the checks that are due, the oldest first, for as long
// as one request allows. Off until MONITORING_AUTO_CHECKS is "true".
//   monitoringJobs/autoChecks   lease, so that two calls never check the same action at once
//
// Due: a ticked action never checked since it was ticked, or whose last check is older than
// MONITORING_RECHECK_HOURS and didn't confirm the fix. A confirmed fix, or an action with no page to
// load, is left alone (the next full analysis looks at the whole site again). Sites over their monthly
// Claude budget (MONITORING_SITE_BUDGET_USD) wait for the next month. Public copy never says how often.

const CRON_SCOPE = "cron:monitoring-checks";
export const monitoringChecksCronToken = () => signTask(CRON_SCOPE);
export const verifyMonitoringChecksCron = (given: string | null) => verifySignedTask(CRON_SCOPE, given);

const positive = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return value && Number.isFinite(n) && n > 0 ? n : fallback;
};
/** Hours before an action that isn't confirmed fixed yet is checked again. */
export const recheckHours = () => positive(process.env.MONITORING_RECHECK_HOURS, 48);
/** No new check starts after this long in one call: a check itself can take about a minute. */
const startWindowMs = () => positive(process.env.MONITORING_AUTO_CHECK_WINDOW_SECONDS, 25) * 1000;
/** Longer than any call: a crashed call frees the lease on its own. */
const LEASE_MS = 5 * 60_000;
/** A run stops after this many failures in a row (Claude down, our network gone...). */
const MAX_FAILURES_IN_A_ROW = 3;

export type DueCheck = { siteId: string; ref: string; label: string; neverChecked: boolean; since: number };

/** Ticked actions of one site that need a check now, from its marks and its current checks. */
export function dueActions(siteId: string, marks: MarkDoc[], checks: Map<string, ActionCheck>, now: number, recheckMs: number): DueCheck[] {
  return marks.flatMap((m): DueCheck[] => {
    if (m.kind !== "action" || m.status !== "done") return [];
    const check = checks.get(m.ref);
    const base = { siteId, ref: m.ref, label: m.label };
    if (!check) return [{ ...base, neverChecked: true, since: m.markedAt?.toMillis() ?? 0 }];
    if (check.status === "confirmed" || check.status === "manual") return [];
    const at = check.checkedAt.toMillis();
    return now - at >= recheckMs ? [{ ...base, neverChecked: false, since: at }] : [];
  });
}

/** Newly ticked actions first, then the ones waiting the longest. */
export const byPriority = (a: DueCheck, b: DueCheck) => Number(b.neverChecked) - Number(a.neverChecked) || a.since - b.since;

export type AutoCheckResult =
  | { ran: false; reason: "off" | "busy" }
  | {
      ran: true;
      due: number;
      checked: { siteId: string; ref: string; status: string; pagesJudged: number; usd: number }[];
      skipped: { siteId: string; ref: string; reason: string }[];
      overBudget: string[];
      failed: number;
      left: number;
      followUps: AutoFollowUpResult;
      emails: AutoUpdateResult;
    };

const leaseRef = () => db().collection("monitoringJobs").doc("autoChecks");

async function takeLease(now: number): Promise<boolean> {
  return db().runTransaction(async (tx) => {
    const until = ((await tx.get(leaseRef())).get("leaseUntil") as Timestamp | undefined)?.toMillis() ?? 0;
    if (until > now) return false;
    tx.set(leaseRef(), { leaseUntil: Timestamp.fromMillis(now + LEASE_MS), startedAt: Timestamp.fromMillis(now) }, { merge: true });
    return true;
  });
}

/** Everything that is due on active sites, and the sites over budget this month. */
export async function findDueChecks(now = Date.now()): Promise<{ due: DueCheck[]; overBudget: string[]; spend: Map<string, number> }> {
  const sites = (await sitesCol().where("status", "==", "active").get()).docs.map((d) => ({ id: d.id, ...(d.data() as MonitoredSite) }));
  const budget = siteBudgetUsd();
  const recheckMs = recheckHours() * 3_600_000;
  const spend = new Map<string, number>();
  const overBudget: string[] = [];
  const due = (
    await Promise.all(
      sites.map(async (site) => {
        const marks = await allMarks(site.id);
        if (!marks.some((m) => m.kind === "action" && m.status === "done")) return [];
        const [checks, usd] = await Promise.all([checksFor(site.id, marks), monthSpendUsd(site.id)]);
        spend.set(site.id, usd);
        const list = dueActions(site.id, marks, checks, now, recheckMs);
        if (list.length && usd >= budget) {
          overBudget.push(site.domain);
          await alertOverBudget(site.id, site.domain, usd);
          return [];
        }
        return list;
      }),
    )
  ).flat();
  return { due: due.sort(byPriority), overBudget, spend };
}

/** Runs the due checks one by one until the start window closes. Called by the scheduled route. */
export async function runDueChecks(now = Date.now()): Promise<AutoCheckResult> {
  if (!autoChecksEnabled()) return { ran: false, reason: "off" };
  if (!(await takeLease(now))) return { ran: false, reason: "busy" };
  const started = Date.now();
  try {
    const { due, overBudget, spend } = await findDueChecks(now);
    const budget = siteBudgetUsd();
    const checked: Extract<AutoCheckResult, { ran: true }>["checked"] = [];
    const skipped: Extract<AutoCheckResult, { ran: true }>["skipped"] = [];
    const failedSites = new Set<string>();
    let failed = 0;
    let inARow = 0;
    let next = 0;
    for (; next < due.length; next++) {
      if (Date.now() - started > startWindowMs() || inARow >= MAX_FAILURES_IN_A_ROW) break;
      const { siteId, ref } = due[next];
      // A check earlier in this run may have used up the site's budget.
      if ((spend.get(siteId) ?? 0) >= budget) {
        skipped.push({ siteId, ref, reason: "over budget" });
        continue;
      }
      try {
        const check = await checkAction(siteId, ref);
        const usd = costUsd(check.usage);
        spend.set(siteId, (spend.get(siteId) ?? 0) + usd);
        checked.push({ siteId, ref, status: check.status, pagesJudged: check.pagesJudged, usd });
        inARow = 0;
      } catch (err) {
        // CheckError: the customer unticked it or the site was paused meanwhile. Nothing to retry.
        if (err instanceof CheckError) {
          skipped.push({ siteId, ref, reason: err.message });
          continue;
        }
        failed++;
        inARow++;
        failedSites.add(siteId);
        console.error("monitoring auto check failed", siteId, ref, err instanceof Error ? err.message : err);
      }
    }
    // Sites with checks not run yet (or that failed) wait for them before getting an email.
    const notRun = due.slice(next).map((d) => d.siteId);
    // Before the emails, so that a site whose full analysis starts now gets one email, with its result.
    const followUps = await startDueFollowUps(new Set(notRun), now);
    const waiting = new Set([...notRun, ...failedSites]);
    const emails = await sendDueUpdates(waiting, now);
    return { ran: true, due: due.length, checked, skipped, overBudget, failed, left: due.length - next, followUps, emails };
  } finally {
    await leaseRef().set({ leaseUntil: Timestamp.fromMillis(0), lastRunAt: Timestamp.now() }, { merge: true });
  }
}

/** When the last scheduled run finished, for /admin/monitoring. */
export async function lastAutoRun(): Promise<number | null> {
  return ((await leaseRef().get()).get("lastRunAt") as Timestamp | undefined)?.toMillis() ?? null;
}
