"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

// An illustrated conversation for /ai-agents: an AI assistant connected to Spamlyze's MCP server works
// through a sample site's action plan. It plays once when it scrolls into view, and can be replayed.
// Illustration only: a sample site, no real timings. Public copy rule: no check frequency, no promise.

type Item =
  | { kind: "user"; text: string }
  | { kind: "assistant"; body: ReactNode; think?: number }
  | { kind: "tool"; name: string; server?: string; result: string }
  | { kind: "later" };

const B = ({ children }: { children: ReactNode }) => <strong className="font-semibold text-foreground">{children}</strong>;

function ActionCard() {
  return (
    <div className="mt-3 rounded-xl border border-line bg-background p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-red-700 dark:text-red-300">Now</span>
        <span className="text-sm font-semibold">Merge thin tag pages</span>
        <span className="ml-auto text-xs tabular-nums text-muted">38 pages</span>
      </div>
      <ul className="mt-2.5 space-y-1 font-mono text-[11.5px] text-muted">
        <li className="flex justify-between gap-3"><span className="truncate">/tag/quick-dinners</span><span className="shrink-0 tabular-nums text-red-700 dark:text-red-300">−212 clicks</span></li>
        <li className="flex justify-between gap-3"><span className="truncate">/tag/vegan-desserts</span><span className="shrink-0 tabular-nums text-red-700 dark:text-red-300">−148 clicks</span></li>
        <li className="truncate">/tag/air-fryer · and 35 more</li>
      </ul>
    </div>
  );
}

function Diff() {
  return (
    <div className="mt-3 overflow-hidden rounded-xl border border-line bg-background font-mono text-[11.5px] leading-relaxed">
      <div className="border-b border-line px-3 py-1.5 text-muted">redirects.ts · categories/</div>
      <div className="px-3 py-2">
        <p className="text-emerald-700 dark:text-emerald-300">+ /tag/quick-dinners → /recipes/weeknight (301)</p>
        <p className="text-emerald-700 dark:text-emerald-300">+ /tag/vegan-desserts → /recipes/vegan (301)</p>
        <p className="text-muted">+ 36 more redirects, 6 category pages written</p>
      </div>
    </div>
  );
}

const SCRIPT: Item[] = [
  { kind: "user", text: "What should I fix first on recipes.example?" },
  { kind: "tool", name: "get_action_plan", result: "5 actions · 2 marked “now”" },
  {
    kind: "assistant",
    body: (
      <>
        <p>
          Start with <B>Merge thin tag pages</B>. Spamlyze flagged 38 tag pages that only list links to recipes, and the two biggest lost
          most of their clicks after the last update.
        </p>
        <ActionCard />
        <p className="mt-3">I can merge them into 6 category pages and redirect the old addresses. Shall I?</p>
      </>
    ),
  },
  { kind: "user", text: "Yes, go ahead." },
  { kind: "tool", name: "Edit files", server: "editor", result: "38 redirects · 6 pages" },
  {
    kind: "assistant",
    think: 900,
    body: (
      <>
        <p>Done. Here is what changed:</p>
        <Diff />
        <p className="mt-3">Deploy it, then tell me and I&apos;ll mark the action done.</p>
      </>
    ),
  },
  { kind: "user", text: "It's live. Mark it done." },
  { kind: "tool", name: "mark_action", result: "Merge thin tag pages → done" },
  {
    kind: "assistant",
    body: (
      <p>
        Marked done: it&apos;s <B>queued for verification</B>. Spamlyze will load those pages again and compare them with your report. Ask me
        any time whether it&apos;s verified.
      </p>
    ),
  },
  { kind: "later" },
  { kind: "user", text: "Did Spamlyze verify my fix?" },
  { kind: "tool", name: "get_monitoring_history", result: "1 new check" },
  {
    kind: "assistant",
    body: (
      <>
        <p className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">Verified</span>
          <span>
            The fix is in place on the <B>38 pages</B> Spamlyze checked.
          </span>
        </p>
        <p className="mt-2.5">
          Next on your plan: <B>Add author pages</B> (priority: next). Want to start?
        </p>
      </>
    ),
  },
];

/** The script as small steps: a tool starts then finishes, an assistant message is typed then shown. */
type Step = { item: number; part: "show" | "typing" | "run"; wait: number };
const STEPS: Step[] = SCRIPT.flatMap((it, item): Step[] => {
  if (it.kind === "tool") return [{ item, part: "run", wait: 500 }, { item, part: "show", wait: 1300 }];
  if (it.kind === "assistant") return [{ item, part: "typing", wait: 400 }, { item, part: "show", wait: it.think ?? 1100 }];
  if (it.kind === "later") return [{ item, part: "show", wait: 1300 }];
  return [{ item, part: "show", wait: 1200 }];
});

function Spinner() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-3.5 animate-spin text-muted">
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path d="M14 8a6 6 0 0 0-6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function Check() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-3.5 text-emerald-600 dark:text-emerald-400">
      <path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="agent-draw" />
    </svg>
  );
}

function Typing() {
  return (
    <span className="inline-flex items-center gap-1 rounded-2xl bg-surface px-4 py-3" aria-label="typing">
      {[0, 1, 2].map((i) => (
        <span key={i} className="agent-dot size-1.5 rounded-full bg-muted" style={{ animationDelay: `${i * 0.15}s` }} />
      ))}
    </span>
  );
}

function Spark({ className = "" }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={className}>
      <path d="M12 2.5c.6 4.6 2.9 6.9 7.5 7.5-4.6.6-6.9 2.9-7.5 7.5-.6-4.6-2.9-6.9-7.5-7.5 4.6-.6 6.9-2.9 7.5-7.5Z" fill="currentColor" />
      <path d="M19 15.5c.25 1.9 1.1 2.75 3 3-1.9.25-2.75 1.1-3 3-.25-1.9-1.1-2.75-3-3 1.9-.25 2.75-1.1 3-3Z" fill="currentColor" opacity=".55" />
    </svg>
  );
}

const MOTION = "(prefers-reduced-motion: reduce)";
const prefersReducedMotion = () => window.matchMedia(MOTION).matches;
function subscribeMotion(onChange: () => void) {
  const media = window.matchMedia(MOTION);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

export function AgentConversation() {
  // How many steps are played; -1 before the conversation scrolls into view.
  const [step, setPlayed] = useState(-1);
  const reduced = useSyncExternalStore(subscribeMotion, prefersReducedMotion, () => false);
  // Without motion, the whole conversation at once.
  const played = reduced ? STEPS.length : step;
  const box = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (reduced) return;
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setPlayed((p) => (p < 0 ? 0 : p));
          io.disconnect();
        }
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [reduced]);

  useEffect(() => {
    if (played < 0 || played >= STEPS.length || reduced) return;
    const t = setTimeout(() => setPlayed((p) => p + 1), STEPS[played].wait);
    return () => clearTimeout(t);
  }, [played, reduced]);

  useEffect(() => {
    const s = scroller.current;
    if (!s || played <= 0) return;
    s.scrollTo({ top: s.scrollHeight, behavior: reduced ? "auto" : "smooth" });
  }, [played, reduced]);

  const replay = useCallback(() => setPlayed(0), []);

  /** What an item looks like after `played` steps: hidden, in progress, or shown. */
  const stateOf = (item: number): "hidden" | "typing" | "run" | "shown" => {
    let state: "hidden" | "typing" | "run" | "shown" = "hidden";
    for (let i = 0; i < Math.max(0, played); i++) {
      const s = STEPS[i];
      if (s.item === item) state = s.part === "show" ? "shown" : s.part;
    }
    return state;
  };
  const finished = played >= STEPS.length;

  return (
    <div ref={box} className="relative">
      <div aria-hidden className="agent-glow pointer-events-none absolute -inset-6 -z-10 rounded-[2.5rem] opacity-70 blur-2xl sm:-inset-10" />
      <figure className="overflow-hidden rounded-3xl border border-line bg-background shadow-[0_30px_80px_-30px_rgba(28,25,23,0.35)]">
        <figcaption className="flex items-center gap-3 border-b border-line bg-surface px-4 py-3">
          <span className="grid size-8 place-items-center rounded-xl bg-foreground text-background">
            <Spark className="size-4.5" />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-semibold leading-tight">Your AI assistant</span>
            <span className="block truncate text-xs text-muted">Claude, Cursor or any MCP client</span>
          </span>
          <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-line bg-background px-2.5 py-1 text-xs">
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60 motion-reduce:hidden" />
              <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
            </span>
            spamlyze
          </span>
        </figcaption>

        <div ref={scroller} className="h-[30rem] overflow-y-auto overscroll-contain px-4 py-5 [scrollbar-width:thin] sm:h-[34rem] sm:px-6" aria-live="polite">
          <ol className="space-y-4">
            {SCRIPT.map((it, i) => {
              const state = stateOf(i);
              if (state === "hidden") return null;
              const enter = reduced ? "" : "agent-in";
              if (it.kind === "user") {
                return (
                  <li key={i} className={`flex justify-end ${enter}`}>
                    <p className="max-w-[85%] rounded-2xl rounded-br-md bg-foreground px-4 py-2.5 text-[15px] leading-relaxed text-background">{it.text}</p>
                  </li>
                );
              }
              if (it.kind === "later") {
                return (
                  <li key={i} className={`flex items-center gap-3 py-1 text-xs font-medium uppercase tracking-wider text-muted ${enter}`}>
                    <span className="h-px flex-1 bg-line" />
                    Later
                    <span className="h-px flex-1 bg-line" />
                  </li>
                );
              }
              if (it.kind === "tool") {
                const done = state === "shown";
                return (
                  <li key={i} className={enter}>
                    <span className={`inline-flex max-w-full items-center gap-2 rounded-full border px-3 py-1.5 text-xs transition-colors duration-500 ${done ? "border-line bg-surface" : "agent-shimmer border-line"}`}>
                      {done ? <Check /> : <Spinner />}
                      <span className="font-mono font-semibold">{it.name}</span>
                      <span className="text-muted">{it.server ?? "spamlyze"}</span>
                      {done && <span className="truncate border-l border-line pl-2 text-muted agent-in">{it.result}</span>}
                    </span>
                  </li>
                );
              }
              return (
                <li key={i} className={`flex gap-3 ${enter}`}>
                  <span aria-hidden className="mt-1 grid size-7 shrink-0 place-items-center rounded-lg bg-surface text-foreground ring-1 ring-line">
                    <Spark className="size-3.5" />
                  </span>
                  {state === "typing" ? <Typing /> : <div className="min-w-0 max-w-[92%] text-[15px] leading-relaxed text-muted">{it.body}</div>}
                </li>
              );
            })}
          </ol>
        </div>

        <div className="flex items-center gap-3 border-t border-line bg-surface px-4 py-3">
          <span className="flex-1 truncate rounded-full border border-line bg-background px-4 py-2 text-sm text-muted">
            {finished ? "Ask about your action plan…" : "Working on recipes.example…"}
          </span>
          <button
            type="button"
            onClick={replay}
            disabled={!finished || reduced}
            className="rounded-full border border-line px-3.5 py-2 text-sm font-medium transition enabled:hover:border-foreground/40 disabled:opacity-40"
          >
            Replay
          </button>
        </div>
      </figure>
      <p className="mt-3 text-center text-xs text-muted">Illustration: a sample conversation on a sample site.</p>
    </div>
  );
}
