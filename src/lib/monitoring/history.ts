import "server-only";
import { FieldValue, type Timestamp } from "firebase-admin/firestore";
import type { ActionCheck } from "./checks";
import { reportHistory } from "./follow-up";
import type { HistoryEntry } from "./history-types";
import { sitesCol, type MonitoredSite } from "./store";

// Every pass of our crawler on a followed site, for the customer's history.
//   monitoredSites/{site}/runs/{auto}   one doc per action check (the checks collection only keeps the latest)
// Full analyses aren't copied here: they are the site's reports (deepReports with its siteId).

const runsCol = (siteId: string) => sitesCol().doc(siteId).collection("runs");

/** Kept as the customer will see it: no cost, no token count, no version read. */
type RunDoc = Pick<ActionCheck, "ref" | "deepId" | "label" | "status" | "totalPages"> & {
  kind: "check";
  pages: { url: string; result: ActionCheck["pages"][number]["result"]; note: string }[];
  at: Timestamp;
};

/** Called by checkAction once a check is stored. */
export async function logCheck(siteId: string, check: Omit<ActionCheck, "checkedAt" | "confirmedAt">) {
  await runsCol(siteId).add({
    kind: "check",
    ref: check.ref,
    deepId: check.deepId,
    label: check.label,
    status: check.status,
    pages: check.pages.map(({ url, result, note }) => ({ url, result, note })),
    totalPages: check.totalPages,
    at: FieldValue.serverTimestamp(),
  });
}

const ms = (t: Timestamp | null | undefined) => t?.toMillis?.() ?? 0;

/** The site's passes, newest first: full analyses (finished or running) and action checks. */
export async function siteHistory(site: MonitoredSite & { id: string }): Promise<HistoryEntry[]> {
  const [reports, runs] = await Promise.all([
    reportHistory(site.id, site.startDeepId),
    runsCol(site.id).orderBy("at", "desc").limit(300).get(),
  ]);
  const full: HistoryEntry[] = [];
  let previous: number | null = null;
  for (const r of reports) {
    if ((r.status !== "done" && r.status !== "running") || r.robotsBlocked) continue;
    const score = r.status === "done" ? (r.analysis?.riskScore ?? null) : null;
    full.push({
      kind: "full",
      id: r.id,
      at: ms(r.finishedAt) || ms(r.createdAt),
      running: r.status === "running",
      unchanged: Boolean(r.unchanged),
      first: !full.length,
      score,
      level: r.status === "done" ? (r.analysis?.riskLevel ?? null) : null,
      previousScore: score === null ? null : previous,
      pages: r.status === "done" ? (r.pagesAnalyzed ?? r.pagesCrawled ?? null) : null,
    });
    if (score !== null) previous = score;
  }
  const checks: HistoryEntry[] = runs.docs.map((d) => {
    const r = d.data() as RunDoc;
    return { kind: "check", id: d.id, at: ms(r.at), action: r.label, status: r.status, pages: r.pages ?? [], totalPages: r.totalPages ?? 0 };
  });
  return [...full, ...checks].sort((a, b) => b.at - a.at);
}

/** "Last check" and "Last full check" for the dashboard header, in ms. A running analysis doesn't count yet. */
export function lastPasses(history: HistoryEntry[]): { last: number | null; lastFull: number | null } {
  const done = history.filter((h) => h.kind === "check" || !h.running);
  return { last: done[0]?.at ?? null, lastFull: done.find((h) => h.kind === "full")?.at ?? null };
}
