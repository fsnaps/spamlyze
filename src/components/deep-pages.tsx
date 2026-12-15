"use client";

import { useState, useSyncExternalStore } from "react";
import { SIGNAL_LABELS } from "@/lib/check/labels";
import type { MarkInput, Marks } from "@/lib/monitoring/mark-types";
import { Badge, ClickDrop, PageLink } from "./deep-report-parts";
import { MarkButton } from "./mark-button";

export type ReviewPage = {
  url: string;
  quality: string;
  words: number;
  note: string;
  signals: string[];
  loss?: { before: number; after: number };
};

const STEP = 10;

// The filter lives in the address (#pages-scaled_content), so an action can link to its pages.
const PREFIX = "#pages-";
const subscribe = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
};
const readFilter = () => (window.location.hash.startsWith(PREFIX) ? window.location.hash.slice(PREFIX.length) : "all");


/**
 * Weak and spammy pages, ten at a time, filtered by signal or by lost clicks. Prints in full.
 * In Monitoring (onMark), each page can be marked as done or not applicable.
 */
export function PagesToReview({
  pages,
  update,
  marks = {},
  onMark,
}: {
  pages: ReviewPage[];
  update?: string;
  marks?: Marks;
  onMark?: (input: MarkInput) => void;
}) {
  const hash = useSyncExternalStore(subscribe, readFilter, () => "all");
  const [shown, setShown] = useState({ filter: "all", count: STEP });

  const matches = (p: ReviewPage, f: string) =>
    f === "all" || (f === "todo" ? !marks[p.url] : f === "lost" ? Boolean(p.loss) : p.signals.includes(f));
  const filters = [
    { id: "all", label: "All" },
    ...(Object.keys(marks).length ? [{ id: "todo", label: "To do" }] : []),
    { id: "lost", label: "Lost clicks" },
    ...Object.entries(SIGNAL_LABELS).map(([id, label]) => ({ id, label })),
  ]
    .map((f) => ({ ...f, count: pages.filter((p) => matches(p, f.id)).length }))
    .filter((f) => f.count > 0);
  const filter = filters.some((f) => f.id === hash) ? hash : "all";
  // Changing the filter starts again from the first ten.
  const limit = shown.filter === filter ? shown.count : STEP;
  const total = filters.find((f) => f.id === filter)?.count ?? 0;

  const pick = (id: string) => {
    window.history.replaceState(null, "", `${PREFIX}${id}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  };

  const visible = new Set(pages.filter((p) => matches(p, filter)).slice(0, limit));
  return (
    <>
      {/* Where #pages-<filter> links land. */}
      {filters.map((f) => (
        <span key={f.id} id={`pages-${f.id}`} className="block scroll-mt-32" />
      ))}
      {filters.length > 1 && (
        <div className="mt-4 flex flex-wrap gap-2 print:hidden" role="group" aria-label="Filter pages">
          {filters.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={f.id === filter}
              onClick={() => pick(f.id)}
              className={`rounded-full border px-3 py-1.5 text-sm font-medium transition ${
                f.id === filter ? "border-foreground bg-foreground text-background" : "border-line hover:border-foreground/40"
              }`}
            >
              {f.label} <span className="tabular-nums opacity-60">{f.count}</span>
            </button>
          ))}
        </div>
      )}
      <ul className="mt-4 divide-y divide-line rounded-2xl border border-line bg-surface">
        {pages.map((p) => (
          <li key={p.url} className={`break-inside-avoid p-4 ${visible.has(p) ? "" : "hidden print:list-item"} ${onMark ? "relative pl-13 sm:pl-14" : ""}`}>
            {onMark && (
              <span className="absolute left-2 top-1.5 sm:left-3">
                <MarkButton
                  mark={marks[p.url]}
                  label={p.url}
                  onClick={() => onMark({ kind: "page", ref: p.url, status: marks[p.url] ? null : "done" })}
                />
              </span>
            )}
            <div className="flex items-start justify-between gap-3">
              <PageLink url={p.url} />
              {marks[p.url] ? (
                <Badge value={marks[p.url].status === "done" ? "good" : "ok"} label={marks[p.url].status === "done" ? "Done" : "Not applicable"} />
              ) : (
                <Badge value={p.quality} />
              )}
            </div>
            <p className="mt-1.5 text-sm leading-relaxed text-muted">{p.note}</p>
            <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
              {p.loss && <ClickDrop {...p.loss} />}
              <span>{p.words.toLocaleString("en-US")} words</span>
              {p.signals.map((s) => (
                <span key={s}>{SIGNAL_LABELS[s] ?? s}</span>
              ))}
              {onMark && !marks[p.url] && (
                <button
                  type="button"
                  onClick={() => onMark({ kind: "page", ref: p.url, status: "not_applicable" })}
                  aria-label={`Not applicable: ${p.url}`}
                  className="font-medium underline underline-offset-4 hover:text-foreground"
                >
                  Not applicable
                </button>
              )}
            </p>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted print:hidden">
        <span className="tabular-nums" aria-live="polite">
          {Math.min(limit, total)} of {total} pages
        </span>
        {limit < total && (
          <>
            <button
              type="button"
              onClick={() => setShown({ filter, count: limit + STEP })}
              className="rounded-full border border-line px-4 py-1.5 font-semibold text-foreground transition hover:border-foreground/40"
            >
              Show {Math.min(STEP, total - limit)} more
            </button>
            <button type="button" onClick={() => setShown({ filter, count: total })} className="underline underline-offset-4 hover:text-foreground">
              Show all
            </button>
          </>
        )}
      </div>
      {update && pages.some((p) => p.loss) && (
        <p className="mt-2 text-xs text-muted">Clicks are per 28 days, before and after the {update}.</p>
      )}
    </>
  );
}
