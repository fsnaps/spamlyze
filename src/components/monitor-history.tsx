import type { ReactNode } from "react";
import { Badge, pagePath } from "./deep-report-parts";
import { CHECK_STATUS, PAGE_RESULT, type HistoryEntry } from "@/lib/monitoring/history-types";

// The customer's history of our passes on their site, grouped by day, newest first.
// Used on /monitor/history and, with a sample site, on /monitoring. No hooks: works on both sides.
// Public copy rule: no frequency, no guarantee.

export type HistoryDay = { label: string; entries: HistoryEntry[] };

export const TONE: Record<string, string> = {
  good: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  mid: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
  bad: "bg-red-500/10 text-red-700 dark:text-red-300",
  none: "bg-foreground/5 text-muted",
};

const SCORE_TEXT: Record<string, string> = {
  low: "text-emerald-700 dark:text-emerald-300",
  moderate: "text-amber-700 dark:text-amber-300",
  high: "text-red-700 dark:text-red-300",
};

/** Dates as the dashboard shows them. UTC, so that the server and the browser agree. */
export const dayLabel = (ms: number) => new Date(ms).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" });

export function groupByDay(entries: HistoryEntry[]): HistoryDay[] {
  const days: HistoryDay[] = [];
  for (const e of entries) {
    const label = dayLabel(e.at);
    if (days.at(-1)?.label === label) days.at(-1)!.entries.push(e);
    else days.push({ label, entries: [e] });
  }
  return days;
}

/** "Last check on" and "Last full check on" under the score, then the way to the full history. */
export function PassDates({ last, lastFull, historyLink }: { last: number | null; lastFull: number | null; historyLink: ReactNode }) {
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
      {last !== null && (
        <span>
          Last check on <span className="text-foreground">{dayLabel(last)}</span>
        </span>
      )}
      {lastFull !== null && (
        <span>
          Last full check on <span className="text-foreground">{dayLabel(lastFull)}</span>
        </span>
      )}
      {historyLink}
    </p>
  );
}

export function MonitorHistory({ days, demo = false }: { days: HistoryDay[]; demo?: boolean }) {
  if (!days.length) {
    return <p className="rounded-2xl border border-line bg-surface p-5 text-muted">Nothing here yet. Each time SpamlyzeBot goes over your site, it shows up here.</p>;
  }
  return (
    <ol className="space-y-6">
      {days.map((d) => (
        <li key={d.label}>
          <h3 className="text-sm font-medium text-muted">{d.label}</h3>
          <ul className="mt-2 space-y-2">
            {d.entries.map((e) => (
              <li key={`${e.kind}-${e.id}`} className="rounded-2xl border border-line bg-surface px-4 py-3 text-sm">
                {e.kind === "full" ? <FullRun entry={e} demo={demo} /> : <CheckRun entry={e} />}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

function FullRun({ entry: e, demo }: { entry: Extract<HistoryEntry, { kind: "full" }>; demo: boolean }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <div className="min-w-0">
        <p className="font-medium">
          {e.first ? "First full analysis" : "Full check"}
          <span className="font-normal text-muted">{e.running ? " · in progress" : e.unchanged ? " · no page changed since the one before" : e.pages ? ` · ${e.pages.toLocaleString("en-US")} pages reviewed` : ""}</span>
        </p>
        {e.score !== null && (
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-muted">
            <span>
              Risk score <span className={`font-semibold tabular-nums ${SCORE_TEXT[e.level ?? ""] ?? ""}`}>{e.score}/100</span>
              {e.previousScore !== null && e.previousScore !== e.score && <span className="tabular-nums"> (was {e.previousScore})</span>}
            </span>
            {e.level && <Badge value={e.level} />}
          </p>
        )}
      </div>
      {!demo && !e.unchanged && (
        <a href={`/deep/${e.id}`} className="shrink-0 underline underline-offset-4 hover:text-foreground">
          {e.running ? "See progress" : "Open report"}
        </a>
      )}
    </div>
  );
}

function CheckRun({ entry: e }: { entry: Extract<HistoryEntry, { kind: "check" }> }) {
  const status = CHECK_STATUS[e.status];
  const fixed = e.pages.filter((p) => p.result === "fixed").length;
  const head = (
    <>
      <span className="font-medium">Re-check of an action you marked done</span>
      <span className="mt-1 block text-foreground">{e.action}</span>
      <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-muted">
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[status.tone]}`}>{status.label}</span>
        {e.pages.length > 0 && (
          <span className="tabular-nums">
            {fixed} of {e.pages.length} pages fixed
            {e.totalPages > e.pages.length && ` (${e.totalPages} in the action)`}
          </span>
        )}
      </span>
    </>
  );
  if (!e.pages.length) return <p>{head}</p>;
  return (
    <details className="group">
      <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        {head}
        <span className="mt-1.5 block text-xs text-muted underline underline-offset-4 group-open:hidden">Show the pages</span>
      </summary>
      <ul className="mt-3 space-y-1.5 border-l-2 border-line pl-3">
        {e.pages.map((p) => (
          <li key={p.url} className="break-words">
            <span className="font-medium">{PAGE_RESULT[p.result]}</span> <span className="text-foreground">{pagePath(p.url)}</span>
            {p.note && <span className="text-muted"> · {p.note}</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}
