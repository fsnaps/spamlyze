"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { setMarkAction } from "@/app/monitor/actions";
import { verificationOf, type CheckView, type CheckViews } from "@/lib/monitoring/check-view";
import { MAX_REASON, type Mark, type MarkInput, type Marks } from "@/lib/monitoring/mark-types";
import { PageItem, PagesToReview, type ReviewPage } from "./deep-pages";
import { Badge, Chevron, Label, PRIORITY_LABELS } from "./deep-report-parts";
import { TONE } from "./monitor-history";
import { MarkButton, MarkChoice } from "./mark-button";

export type BoardAction = {
  id: string;
  title: string;
  priority: string;
  effort: string;
  steps: string[];
  why: string;
  affectedPattern: string;
  /** The pages this action deals with. */
  pages: ReviewPage[];
};

/**
 * One monitored site: progress, then the action plan to tick off with its pages under each action.
 * Handling an action settles its pages; pages can also be ticked one by one on the way there.
 */
export function MonitorBoard({
  siteId,
  header,
  actions,
  otherPages,
  marks: initial,
  checks: initialChecks = {},
  verifying = false,
  welcome = false,
  update,
  lossNote,
  demo = false,
  traces,
}: {
  siteId: string;
  header: ReactNode;
  actions: BoardAction[];
  /** Flagged pages that no action deals with. */
  otherPages: ReviewPage[];
  marks: { actions: Marks; pages: Marks };
  /** What our last check of each ticked action found. */
  checks?: CheckViews;
  /** Ticked actions are checked on their own: only then do we say that one is queued. */
  verifying?: boolean;
  /** The site just started from its Deep Report: say what to do next, until a first action is ticked. */
  welcome?: boolean;
  update?: string;
  lossNote?: string;
  /** Sample board on the /monitoring page: ticks are shown but never saved. */
  demo?: boolean;
  /** "Other spam traces" and the Search Console data they come from, right after the plan. */
  traces?: ReactNode;
}) {
  const [marks, setMarks] = useState(initial);
  const [checks, setChecks] = useState(initialChecks);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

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
    // A new answer starts over: what we found about the previous one no longer counts.
    const putCheck = (c: CheckView | undefined) => {
      if (input.kind !== "action") return;
      setChecks((all) => {
        const next = { ...all };
        if (c) next[input.ref] = c;
        else delete next[input.ref];
        return next;
      });
    };
    const checkBefore = checks[input.ref];
    put(input.status ? { status: input.status, reason: input.reason ?? null } : undefined);
    putCheck(undefined);
    setError(null);
    setNotice(null);
    const failed = demo ? null : await setMarkAction(siteId, input).catch(() => "Network error. Please try again.");
    if (failed) {
      put(before);
      putCheck(checkBefore);
      setError(failed);
      return;
    }
    const action = input.kind === "action" && input.status === "done" ? actions.find((a) => a.id === input.ref) : undefined;
    if (action && verificationOf(action.pages.map((p) => p.url), marks.pages, undefined, verifying)?.state === "queued") {
      setNotice("Queued for verification. The result will show up on this action.");
    }
  }

  const handled = actions.filter((a) => marks.actions[a.id]).length;
  // By priority, then in the plan's own order (by impact): the numbers say what comes first.
  const ordered = PRIORITIES.flatMap((p) => actions.filter((a) => a.priority === p));
  const rows: ActionProps[] = ordered.map((a, i) => ({
    action: a,
    number: i + 1,
    mark: marks.actions[a.id],
    pageMarks: marks.pages,
    check: checks[a.id],
    verifying,
    lossNote,
    onMark: mark,
  }));
  const reviewed = otherPages.filter((p) => marks.pages[p.url]).length;
  return (
    <>
      <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
        <div className="min-w-0">{header}</div>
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

      {welcome && actions.length > 0 && !Object.keys(marks.actions).length && (
        <p role="status" className="mt-5 rounded-2xl border border-emerald-600/30 bg-emerald-500/10 px-4 py-3 text-sm">
          <span className="font-semibold">Your Deep Report is loaded.</span> Mark actions as done
          {verifying ? " and we'll check them." : " as you go."}
        </p>
      )}

      <section id="action-plan" className="mt-5 scroll-mt-4">
        <h2 className="text-xl font-semibold tracking-tight">Action plan</h2>
        <ActionPanes rows={rows} />
        <div className="mt-4 space-y-5 lg:hidden print:block">
          <PrioritySections rows={rows} row={(r) => <ActionRow key={r.action.id} {...r} />} />
        </div>
      </section>

      {traces}

      {otherPages.length > 0 && (
        <section id="pages" className="mt-10 scroll-mt-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <h2 className="text-xl font-semibold tracking-tight">Other pages to review</h2>
            <p className="text-sm text-muted" aria-live="polite">
              <span className="font-semibold tabular-nums text-foreground">
                {reviewed} of {otherPages.length}
              </span>{" "}
              pages handled
            </p>
          </div>
          <p className="mt-1 text-sm text-muted">Weak or spammy pages that no action above covers.</p>
          <PagesToReview update={update} pages={otherPages} marks={marks.pages} onMark={mark} />
        </section>
      )}

      {!demo && (
      <p className="mt-8 text-xs text-muted">
        Spamlyze suggests preventive actions. It can&apos;t guarantee that a site won&apos;t be affected by a Google update, and is not
        affiliated with Google.
      </p>
      )}

      {notice && !error && (
        <p
          role="status"
          className="fixed inset-x-4 bottom-18 z-20 lg:bottom-4 mx-auto w-fit max-w-md rounded-xl bg-foreground px-4 py-3 text-center text-sm font-medium text-background shadow-lg print:hidden"
        >
          {notice}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="fixed inset-x-4 bottom-18 z-20 lg:bottom-4 mx-auto max-w-md rounded-xl bg-foreground px-4 py-3 text-center text-sm font-medium text-background shadow-lg"
        >
          {error}
        </p>
      )}
    </>
  );
}

const PRIORITIES = ["now", "next", "later"];

type ActionProps = {
  action: BoardAction;
  /** Place in the whole plan, from 1. */
  number: number;
  mark?: Mark;
  pageMarks: Marks;
  check?: CheckView;
  verifying: boolean;
  lossNote?: string;
  onMark: (input: MarkInput) => void;
};

/** "Do first", "Do next", "Later": one section each, so a ticked action keeps its place in the plan. */
function PrioritySections({ rows, row }: { rows: ActionProps[]; row: (r: ActionProps) => ReactNode }) {
  return PRIORITIES.map((p) => {
    const group = rows.filter((r) => r.action.priority === p);
    if (!group.length) return null;
    return (
      <section key={p} aria-label={PRIORITY_LABELS[p]}>
        <p className="flex h-7 items-start justify-between px-1 text-sm font-semibold">
          {PRIORITY_LABELS[p]}
          <span className="text-xs font-normal leading-5 tabular-nums text-muted">
            {group.filter((r) => r.mark).length} of {group.length}
          </span>
        </p>
        {/* No overflow-hidden below lg: it would break the open action's sticky title. */}
        <ol start={group[0].number} className="divide-y divide-line rounded-2xl border border-line bg-surface lg:overflow-hidden">
          {group.map(row)}
        </ol>
      </section>
    );
  });
}

/**
 * Phones and tablets: one row per action, its details unfold below. While you scroll through them,
 * the row (tick, number, title) stays at the top of the screen: tap it there to fold the action.
 */
function ActionRow(props: ActionProps) {
  const { action: a, mark, onMark } = props;
  return (
    <li className="flex items-start gap-1 pl-2 sm:pl-3">
      <div className="sticky top-0 z-10">
        <MarkButton mark={mark} label={a.title} onClick={() => onMark({ kind: "action", ref: a.id, status: mark ? null : "done" })} />
      </div>
      <details
        className="group min-w-0 flex-1"
        onToggle={(e) => {
          // Folded from far down: back to this action, not somewhere further down the page.
          const row = e.currentTarget.parentElement;
          if (!e.currentTarget.open && row && row.getBoundingClientRect().top < 0) row.scrollIntoView();
        }}
      >
        <summary className="z-10 flex group-open:sticky group-open:top-0 group-open:rounded-tr-2xl group-open:bg-surface group-open:border-b group-open:border-line cursor-pointer list-none items-start gap-3 py-2.5 pr-4 sm:py-3 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1 sm:flex sm:items-start sm:justify-between sm:gap-4">
            <h3 className={`text-[15px] font-medium leading-snug sm:text-base ${mark ? "text-muted" : ""}`}>
              {props.number}. {a.title}
            </h3>
            <span className="mt-1 flex shrink-0 items-center gap-2 sm:mt-0">
              <ActionMeta {...props} />
            </span>
          </span>
          <Chevron />
        </summary>
        <div className="pb-5 pr-4 pt-4 sm:pr-6">
          <ActionDetail {...props} />
        </div>
      </details>
    </li>
  );
}

/** Wide screens: every action stays in view on the left, the chosen one opens on the right. */
function ActionPanes({ rows }: { rows: ActionProps[] }) {
  // Opens on the first action still to do.
  const [openId, setOpenId] = useState(() => (rows.find((r) => !r.mark) ?? rows[0])?.action.id);
  const open = rows.find((r) => r.action.id === openId) ?? rows[0];
  const panes = useRef<HTMLDivElement>(null);
  const pick = (id: string) => {
    setOpenId(id);
    // Picked from far down a long action: the next one starts at its top.
    if ((panes.current?.getBoundingClientRect().top ?? 0) < 0) panes.current?.scrollIntoView();
  };
  if (!open) return null;
  return (
    <div ref={panes} className="mt-3 hidden scroll-mt-4 grid-cols-[21rem_minmax(0,1fr)] 2xl:grid-cols-[25rem_minmax(0,1fr)] items-start gap-5 lg:grid print:hidden">
      <div className="sticky top-4 space-y-5">
        <PrioritySections rows={rows} row={(r) => {
          const { action: a, mark, onMark } = r;
          const selected = r === open;
          return (
            <li key={a.id} className={`flex items-start pl-1.5 ${selected ? "bg-foreground/[0.06] shadow-[inset_3px_0_0_var(--foreground)]" : ""}`}>
              <MarkButton mark={mark} label={a.title} onClick={() => onMark({ kind: "action", ref: a.id, status: mark ? null : "done" })} />
              <button
                type="button"
                aria-current={selected || undefined}
                onClick={() => pick(a.id)}
                className="min-w-0 flex-1 py-2.5 pr-3 text-left"
              >
                <span className={`block text-sm font-medium leading-snug ${mark ? "text-muted" : ""}`}>
                  {r.number}. {a.title}
                </span>
                <span className="mt-0.5 flex items-center gap-2 empty:hidden">
                  <ActionMeta {...r} />
                </span>
              </button>
            </li>
          );
        }} />
      </div>
      {/* Starts level with the first card, below its section title. */}
      <article key={open.action.id} className="mt-7 min-w-0 rounded-2xl border border-line bg-surface p-6">
        <h3 className="text-lg font-semibold leading-snug">
          {open.number}. {open.action.title}
        </h3>
        <p className="mb-4 mt-2 flex items-center gap-2">
          <Badge value={open.action.priority} label={PRIORITY_LABELS[open.action.priority]} />
          <ActionMeta {...open} />
        </p>
        <ActionDetail {...open} />
      </article>
    </div>
  );
}

/** Pages and effort, or what the owner answered. */
function ActionMeta({ action: a, mark, pageMarks, check, verifying }: ActionProps) {
  if (mark?.status === "not_applicable") return <span className="text-xs text-muted">You said it doesn&apos;t apply</span>;
  if (mark) {
    const v = verificationOf(a.pages.map((p) => p.url), pageMarks, check, verifying);
    if (!v) return <span className="text-xs text-muted">You marked it done</span>;
    return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[v.tone]}`}>{v.label}</span>;
  }
  const total = a.pages.length;
  const ticked = a.pages.filter((p) => pageMarks[p.url]).length;
  return (
    <>
      {total > 0 && (
        <span className="whitespace-nowrap text-xs tabular-nums text-muted">
          {ticked ? `${ticked} of ${total}` : total} page{total === 1 ? "" : "s"}
        </span>
      )}
      <span className="inline-block whitespace-nowrap text-xs text-muted first-letter:uppercase">{a.effort} effort</span>
    </>
  );
}

/** The owner's answer, then what to do, why, and the pages. */
function ActionDetail({ action: a, mark, pageMarks, check, verifying, lossNote, onMark }: ActionProps) {
  const [asking, setAsking] = useState(false);
  const fieldId = useId();
  const verification = mark?.status === "done" ? verificationOf(a.pages.map((p) => p.url), pageMarks, check, verifying) : null;
  const set = (status: MarkInput["status"], reason?: string) => {
    setAsking(false);
    onMark({ kind: "action", ref: a.id, status, reason });
  };
  return (
    <div className="space-y-5">
      <div>
        <MarkChoice
          mark={mark}
          label={a.title}
          // "Doesn't apply" asks why before it is saved.
          onPick={(status) => (status === "not_applicable" ? setAsking(true) : set(status))}
        />
        {verification && !asking && (
          <p className="mt-3 max-w-[72ch] text-sm leading-relaxed text-muted [overflow-wrap:anywhere]">
            <span className="font-semibold text-foreground">{verification.label}.</span> {verification.detail}
          </p>
        )}
        {mark?.reason && !asking && <p className="mt-2 text-sm text-muted">Your reason: “{mark.reason}”</p>}
        {asking && (
          <form
            className="mt-4"
            onSubmit={(e) => {
              e.preventDefault();
              const reason = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
              if (reason) set("not_applicable", reason);
            }}
          >
            {/* A label for a text field: no hand cursor (globals.css gives one to label[for]). */}
            <label htmlFor={fieldId} className="text-sm font-semibold" style={{ cursor: "default" }}>
              Why doesn&apos;t it apply to your site?
            </label>
            <p className="mt-1 text-sm text-muted">Your answer is kept with the action, so it can be taken into account.</p>
            <input
              id={fieldId}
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
        )}
      </div>
      <div>
        <Label>What to do</Label>
        <ol className="mt-2 max-w-[72ch] list-decimal space-y-2 pl-5 leading-relaxed marker:text-muted">
          {a.steps.map((s) => (
            <li key={s} className="pl-1 [overflow-wrap:anywhere]">
              {s}
            </li>
          ))}
        </ol>
      </div>
      <div>
        <Label>Why</Label>
        <p className="mt-2 max-w-[80ch] text-sm leading-relaxed text-muted [overflow-wrap:anywhere]">{a.why}</p>
      </div>
      <div>
        <Label>Pages concerned</Label>
        <p className="mt-2 text-sm leading-relaxed [overflow-wrap:anywhere]">{a.affectedPattern}</p>
        {a.pages.length > 0 && <ActionPages pages={a.pages} actionMark={mark} marks={pageMarks} onMark={onMark} lossNote={lossNote} />}
      </div>
    </div>
  );
}

const STEP = 5;

/** The pages of an action. Once the action is handled they are settled with it, so they ask for nothing more. */
function ActionPages({
  pages,
  actionMark,
  marks,
  onMark,
  lossNote,
}: {
  pages: ReviewPage[];
  actionMark?: Mark;
  marks: Marks;
  onMark: (input: MarkInput) => void;
  lossNote?: string;
}) {
  const [shown, setShown] = useState(STEP);
  const n = pages.length;
  return (
    <>
      <p className="mt-2 text-sm text-muted">
        {actionMark
          ? `${n === 1 ? "This page is" : `These ${n} pages are`} handled with the action.`
          : n === 1
            ? "Marking the action as done covers this page."
            : `Marking the action as done covers these ${n} pages. You can also tick them one by one as you go.`}
      </p>
      <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
        {pages.slice(0, shown).map((p) => (
          <li key={p.url} className="p-3.5">
            <PageItem page={p} mark={marks[p.url]} onMark={actionMark ? undefined : onMark} />
          </li>
        ))}
      </ul>
      {shown < n && (
        <p className="mt-3 flex items-center gap-4 text-sm">
          <button
            type="button"
            onClick={() => setShown(shown + 10)}
            className="rounded-full border border-line px-4 py-1.5 font-semibold transition hover:border-foreground/40"
          >
            Show {Math.min(10, n - shown)} more
          </button>
          <button type="button" onClick={() => setShown(n)} className="text-muted underline underline-offset-4 hover:text-foreground">
            Show all {n}
          </button>
        </p>
      )}
      {lossNote && pages.some((p) => p.loss) && <p className="mt-2 text-xs text-muted">{lossNote}</p>}
    </>
  );
}
