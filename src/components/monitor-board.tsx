"use client";

import { useState, type ReactNode } from "react";
import { setMarkAction } from "@/app/monitor/actions";
import { MAX_REASON, type Mark, type MarkInput, type Marks } from "@/lib/monitoring/mark-types";
import { PagesToReview, type ReviewPage } from "./deep-pages";
import { Badge, Chevron, ExamplePages, FlaggedLink, Label, PRIORITY_LABELS, type ExamplePage } from "./deep-report-parts";
import { MarkButton } from "./mark-button";

export type BoardAction = {
  id: string;
  title: string;
  priority: string;
  effort: string;
  steps: string[];
  why: string;
  affectedPattern: string;
  examples: ExamplePage[];
  signal: string;
  flaggedCount: number;
};

/** One monitored site: progress, the action plan to tick off, and the pages to review. */
export function MonitorBoard({
  siteId,
  header,
  actions,
  pages,
  marks: initial,
  update,
  lossNote,
}: {
  siteId: string;
  header: ReactNode;
  actions: BoardAction[];
  pages: ReviewPage[];
  marks: { actions: Marks; pages: Marks };
  update?: string;
  lossNote?: string;
}) {
  const [marks, setMarks] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  // Shown at once, then saved. A change that can't be saved goes back to what it was.
  async function mark(input: MarkInput) {
    const list = input.kind === "action" ? "actions" : "pages";
    const put = (m: Mark | undefined) =>
      setMarks((all) => {
        const next = { ...all[list] };
        if (m) next[input.ref] = m;
        else delete next[input.ref];
        return { ...all, [list]: next };
      });
    const before = marks[list][input.ref];
    put(input.status ? { status: input.status, reason: input.reason ?? null } : undefined);
    setError(null);
    const failed = await setMarkAction(siteId, input).catch(() => "Network error. Please try again.");
    if (failed) {
      put(before);
      setError(failed);
    }
  }

  const handled = actions.filter((a) => marks.actions[a.id]).length;
  const reviewed = pages.filter((p) => marks.pages[p.url]).length;
  return (
    <>
      <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
        {header}
        {actions.length > 0 && (
          <div className="shrink-0 sm:w-52">
            <p className="text-sm" aria-live="polite">
              <span className="font-semibold tabular-nums">
                {handled} of {actions.length}
              </span>{" "}
              <span className="text-muted">actions handled</span>
            </p>
            <div aria-hidden className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line">
              <div
                className="h-full rounded-full bg-emerald-500 transition-[width] duration-500"
                style={{ width: `${(100 * handled) / actions.length}%` }}
              />
            </div>
          </div>
        )}
      </div>

      <section id="action-plan" className="mt-5 scroll-mt-4">
        <h2 className="text-xl font-semibold tracking-tight">Action plan</h2>
        <ol className="mt-3 divide-y divide-line rounded-2xl border border-line bg-surface">
          {actions.map((a) => (
            <ActionRow key={a.id} action={a} mark={marks.actions[a.id]} lossNote={lossNote} onMark={mark} />
          ))}
        </ol>
      </section>

      {pages.length > 0 && (
        <section id="pages" className="mt-10 scroll-mt-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <h2 className="text-xl font-semibold tracking-tight">Pages to review</h2>
            <p className="text-sm text-muted" aria-live="polite">
              <span className="font-semibold tabular-nums text-foreground">
                {reviewed} of {pages.length}
              </span>{" "}
              pages handled
            </p>
          </div>
          <PagesToReview update={update} pages={pages} marks={marks.pages} onMark={mark} />
        </section>
      )}

      <p className="mt-8 text-xs text-muted">
        Spamlyze suggests preventive actions. It can&apos;t guarantee that a site won&apos;t be affected by a Google update, and is not
        affiliated with Google.
      </p>

      {error && (
        <p
          role="alert"
          className="fixed inset-x-4 bottom-4 z-20 mx-auto max-w-md rounded-xl bg-foreground px-4 py-3 text-center text-sm font-medium text-background shadow-lg"
        >
          {error}
        </p>
      )}
    </>
  );
}

function ActionRow({
  action: a,
  mark,
  lossNote,
  onMark,
}: {
  action: BoardAction;
  mark?: Mark;
  lossNote?: string;
  onMark: (input: MarkInput) => void;
}) {
  const [asking, setAsking] = useState(false);
  const set = (status: MarkInput["status"], reason?: string) => {
    setAsking(false);
    onMark({ kind: "action", ref: a.id, status, reason });
  };
  return (
    <li className="flex items-start gap-1 pl-2 sm:pl-3">
      <MarkButton mark={mark} label={a.title} onClick={() => set(mark ? null : "done")} />
      <details className="group min-w-0 flex-1">
        <summary className="flex cursor-pointer list-none items-start gap-3 py-2.5 pr-4 sm:py-3 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1 sm:flex sm:items-start sm:justify-between sm:gap-4">
            <h3 className={`text-[15px] font-medium leading-snug sm:text-base ${mark ? "text-muted" : ""}`}>{a.title}</h3>
            <span className="mt-1 flex shrink-0 items-center gap-2 sm:mt-0">
              {mark ? (
                <MarkLabel mark={mark} />
              ) : (
                <>
                  <Badge value={a.priority} label={PRIORITY_LABELS[a.priority]} />
                  <span className="inline-block whitespace-nowrap text-xs text-muted first-letter:uppercase">{a.effort} effort</span>
                </>
              )}
            </span>
          </span>
          <Chevron />
        </summary>
        <div className="space-y-5 pb-5 pr-4 sm:pr-6">
          {mark && (
            <p className="rounded-xl bg-background px-3.5 py-2.5 text-sm">
              {mark.status === "done"
                ? "You marked this action as done."
                : `You said this action doesn't apply to your site${mark.reason ? `: “${mark.reason}”` : "."}`}{" "}
              <button type="button" onClick={() => set(null)} className="font-medium underline underline-offset-4">
                Undo
              </button>
            </p>
          )}
          <div>
            <Label>What to do</Label>
            <ol className="mt-2 list-decimal space-y-2 pl-5 leading-relaxed marker:text-muted">
              {a.steps.map((s) => (
                <li key={s} className="pl-1 [overflow-wrap:anywhere]">
                  {s}
                </li>
              ))}
            </ol>
          </div>
          <div>
            <Label>Why</Label>
            <p className="mt-2 text-sm leading-relaxed text-muted [overflow-wrap:anywhere]">{a.why}</p>
          </div>
          <div>
            <Label>Pages concerned</Label>
            <p className="mt-2 text-sm leading-relaxed [overflow-wrap:anywhere]">{a.affectedPattern}</p>
            {a.examples.length > 0 && <ExamplePages pages={a.examples} lossNote={lossNote} />}
            <FlaggedLink signal={a.signal} count={a.flaggedCount} />
          </div>
          {!mark &&
            (asking ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const reason = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
                  if (reason) set("not_applicable", reason);
                }}
              >
                <label htmlFor={`reason-${a.id}`} className="text-sm font-semibold">
                  Why doesn&apos;t it apply to your site?
                </label>
                <p className="mt-1 text-sm text-muted">Your answer is kept with the action, so it can be taken into account.</p>
                <input
                  id={`reason-${a.id}`}
                  name="reason"
                  required
                  autoFocus
                  maxLength={MAX_REASON}
                  placeholder="For example: these pages are short on purpose"
                  className="mt-2 w-full rounded-xl border border-line bg-background px-3.5 py-2.5"
                />
                <div className="mt-3 flex items-center gap-4">
                  <button className="rounded-full bg-foreground px-4 py-2 text-sm font-semibold text-background">Save</button>
                  <button type="button" onClick={() => setAsking(false)} className="text-sm underline underline-offset-4">
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => set("done")}
                  className="rounded-full bg-foreground px-4 py-2 text-sm font-semibold text-background"
                >
                  Mark as done
                </button>
                <button
                  type="button"
                  onClick={() => setAsking(true)}
                  className="rounded-full border border-line px-4 py-2 text-sm font-semibold transition hover:border-foreground/40"
                >
                  Not applicable
                </button>
              </div>
            ))}
        </div>
      </details>
    </li>
  );
}

function MarkLabel({ mark }: { mark: Mark }) {
  return mark.status === "done" ? <Badge value="good" label="Done" /> : <Badge value="ok" label="Not applicable" />;
}
