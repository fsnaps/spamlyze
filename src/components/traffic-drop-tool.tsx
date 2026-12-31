"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { DeepCheckout } from "@/components/deep-checkout";
import { TrafficChart } from "@/components/traffic-chart";
import { DropView, fell, Heading, NotCertain, SlowDeclineView } from "@/components/traffic-drop-view";
import { trackEvent } from "@/lib/analytics";
import type { RankingUpdate } from "@/lib/gsc/updates";
import { CHECKER_PATH } from "@/lib/spam-signals";
import { analyzeDrop, MIN_DAYS, stillDown, type Analysis, type Drop } from "@/lib/traffic-drop/analyze";
import { ExportError, readExport } from "@/lib/traffic-drop/export-file";
import { sampleDaily } from "@/lib/traffic-drop/sample";

/** Counts the export for /admin: how it went, and nothing about the file or the site. */
function count(result: "offered" | "other" | "failed") {
  fetch("/api/traffic-drop", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ result }), keepalive: true }).catch(() => {});
}

/** A file that never finishes loading (a cloud folder, an unplugged drive) must not leave the page waiting. */
const withTimeout = <T,>(work: Promise<T>): Promise<T> =>
  Promise.race([work, new Promise<never>((_, no) => setTimeout(() => no(new ExportError("Reading this file is taking too long. Copy it to your computer first, then try again.")), 15_000))]);

const STEPS = ["Reading your export", "Looking for the drop", "Comparing with Google's updates"];
/** Someone who turned animations off gets the result straight away. */
const pause = (ms = 550) => new Promise((r) => setTimeout(r, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms));

/** What is being done with the file, in the place of the button. */
function Reading({ step }: { step: number }) {
  return (
    <div className="sl-fade-up mx-auto max-w-sm py-1">
      <svg aria-hidden viewBox="0 0 240 56" className="h-14 w-full">
        <path d="M4 50H236" className="stroke-line" strokeWidth={1} />
        <path
          key={step}
          pathLength={1}
          d="M4 22 24 16 44 24 64 13 84 19 104 9 124 17 140 12 152 40 172 37 192 44 212 39 236 43"
          fill="none"
          className="sl-trace-loop stroke-accent"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <ol className="mt-4 space-y-2.5 text-left">
        {STEPS.map((label, i) => (
          <li key={label} className={`flex items-center gap-3 text-sm transition-colors duration-300 ${i > step ? "text-muted/60" : i === step ? "font-medium" : "text-muted"}`}>
            <span className="grid size-5 shrink-0 place-items-center">
              {i < step ? (
                <svg aria-hidden viewBox="0 0 16 16" className="sl-check size-4 text-emerald-600 dark:text-emerald-400">
                  <path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ) : i === step ? (
                <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-accent border-t-transparent motion-reduce:animate-none" />
              ) : (
                <span aria-hidden className="size-1.5 rounded-full bg-line" />
              )}
            </span>
            {label}
          </li>
        ))}
      </ol>
      <p role="status" className="sr-only">
        {STEPS[Math.min(step, STEPS.length - 1)]}
      </p>
    </div>
  );
}

type Result = { analysis: Analysis; host: string | null; sample: boolean };

const names = (updates: RankingUpdate[]) => updates.map((u) => u.name).join(" and the ");

/** Reads a Search Console export in the browser and shows when clicks fell, by how much, and with what. */
export function TrafficDropTool({ updates, price }: { updates: RankingUpdate[]; /** Deep Report price, absent while it isn't sold. */ price?: ReactNode }) {
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  /** The step under way while a file is read. Null: idle. */
  const [step, setStep] = useState<number | null>(null);
  const pending = step !== null;
  /** Remounts the result, so its animation plays for each file. */
  const [run, setRun] = useState(0);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const box = useRef<HTMLDivElement>(null);
  const output = useRef<HTMLDivElement>(null);
  const busy = useRef(false);

  function fail(message: string) {
    setResult(null);
    setError(message);
    count("failed");
  }

  async function open(files: File[]) {
    if (busy.current) return;
    if (!files.length) {
      // Some systems let you drop a file but don't hand it to the browser.
      setError("Your browser didn't pass us the file. Use the button above to pick it instead.");
      return;
    }
    busy.current = true;
    setStep(0);
    setError("");
    try {
      // The work takes a few milliseconds: each step stays long enough to be read.
      const [{ daily, host }] = await Promise.all([withTimeout(readExport(files)), pause()]);
      setStep(1);
      await pause();
      const analysis = analyzeDrop(daily, updates);
      setStep(2);
      await pause();
      setStep(3);
      await pause(350);
      if (analysis.kind === "too_short") {
        fail(
          analysis.days
            ? `This export has ${analysis.days} days of complete data and we need at least ${MIN_DAYS}. In Search Console, pick "Last 16 months" and export again. If your site is newer than that, come back in a few weeks.`
            : "This export has no clicks or impressions. Check that you picked the right site in Search Console.",
        );
      } else {
        setResult({ analysis, host, sample: false });
        setRun((n) => n + 1);
        // The kind of result only: no figure, date or site leaves the browser.
        trackEvent("traffic_drop_done", { result: analysis.kind });
        count(price != null && offersDeep(analysis) ? "offered" : "other");
      }
    } catch (err) {
      fail(err instanceof ExportError ? err.message : "We couldn't read this file. Please export it again from Search Console.");
    } finally {
      busy.current = false;
      setStep(null);
      if (input.current) input.current.value = "";
    }
  }

  const onPicked = useEffectEvent((files: File[]) => void open(files));
  useEffect(() => {
    // A file picked while the page was still loading: nobody was listening yet.
    const early = [...(input.current?.files ?? [])];
    if (early.length) onPicked(early);
    // A file dropped beside the box counts too: otherwise the browser opens or downloads it.
    const isFile = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
    const dragover = (e: DragEvent) => {
      if (!isFile(e)) return;
      e.preventDefault();
      setOver(true);
    };
    const dragleave = (e: DragEvent) => {
      if (!e.relatedTarget) setOver(false);
    };
    const drop = (e: DragEvent) => {
      if (!isFile(e)) return;
      e.preventDefault();
      setOver(false);
      onPicked([...(e.dataTransfer?.files ?? [])]);
    };
    window.addEventListener("dragover", dragover);
    window.addEventListener("dragleave", dragleave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", dragover);
      window.removeEventListener("dragleave", dragleave);
      window.removeEventListener("drop", drop);
    };
  }, []);

  // Brings the outcome into view: dropped further down the page, it would go unnoticed.
  useEffect(() => {
    if (result) output.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [result]);
  useEffect(() => {
    if (error) box.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [error]);

  return (
    <div>
      <div
        ref={box}
        aria-busy={pending}
        className={`scroll-mt-6 rounded-2xl border-2 border-dashed p-6 text-center transition duration-200 sm:p-8 ${over ? "scale-[1.01] border-accent bg-accent/5" : "border-line bg-surface"}`}
      >
        <input
          ref={input}
          id="gsc-export"
          type="file"
          multiple
          accept=".zip,.csv,text/csv,application/zip"
          disabled={pending}
          className="peer sr-only"
          onChange={(e) => {
            // Empty when the picker was closed without choosing.
            if (e.target.files?.length) void open([...e.target.files]);
          }}
        />
        {pending ? (
          <Reading step={step} />
        ) : (
          <>
            <label
              htmlFor="gsc-export"
              className="inline-flex h-12 cursor-pointer items-center rounded-xl bg-accent px-6 font-semibold text-white transition hover:bg-accent-strong peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2"
            >
              {result && !result.sample ? "Open another export" : "Open your Search Console export"}
            </label>
            <p className="mt-3 text-sm text-muted">
              <span className="hidden sm:inline">Or drop the zip here. </span>Your file stays in your browser: nothing is uploaded.
            </p>
          </>
        )}
        <div role="alert">
          {error && (
            <p className="sl-fade-up mx-auto mt-4 max-w-xl rounded-xl border border-red-500/40 bg-red-500/5 px-4 py-3 text-left text-sm leading-relaxed text-red-700 dark:text-red-300">
              {error}
            </p>
          )}
        </div>
        {!result && !pending && (
          <button
            type="button"
            onClick={() => {
              setError("");
              setResult({ analysis: analyzeDrop(sampleDaily(), updates), host: null, sample: true });
              setRun((n) => n + 1);
            }}
            className="mt-3 text-sm font-medium underline decoration-accent underline-offset-4"
          >
            No export yet? See an example
          </button>
        )}
      </div>
      <div ref={output} aria-live="polite" className="scroll-mt-6">
        {result && !pending && <ResultView key={run} result={result} updates={updates} price={price} />}
      </div>
    </div>
  );
}

function ResultView({ result, updates, price }: { result: Result; updates: RankingUpdate[]; price?: ReactNode }) {
  const { analysis: a, sample } = result;
  if (a.kind === "too_short") return null;
  return (
    <section id="result" className="sl-fade-up mt-10">
      {sample && (
        <p className="mb-3 inline-flex rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
          Example with made-up data
        </p>
      )}
      {a.kind === "drop" && (
        <div className="sl-stagger">
          <DropView drop={a.drop} />
        </div>
      )}
      {a.kind === "slow_decline" && <SlowDeclineView d={a} />}
      {a.kind === "no_drop" && (
        <Heading
          title="No clear drop in this export"
          body="Your clicks move within their usual range. A drop limited to a few pages can still hide in the total: in Search Console, compare two periods in the Pages tab."
        />
      )}
      {a.kind === "too_few_clicks" && (
        <Heading
          title="Too few clicks to tell"
          body="This site gets less than one Google click a day, so a real drop can't be told apart from chance."
        />
      )}
      <TrafficChart daily={a.daily} updates={updates} dropStart={a.kind === "drop" ? a.drop.start : undefined} animate />
      {a.kind === "drop" && <Checks drop={a.drop} />}
      <NotCertain />
      <NextStep result={result} price={price} />
    </section>
  );
}

/** What to look at first, from the pattern. Every line is something the owner can check alone. */
function Checks({ drop: d }: { drop: Drop }) {
  // An update that had just ended deserves the same checks: its effects can take days to show.
  const recent = d.nearby && d.nearby.days < 0 ? d.nearby.name : "";
  const spam = d.updates.some((u) => u.kind === "spam") || recent.includes("spam");
  const core = d.updates.some((u) => u.kind === "core") || recent.includes("core");
  const checks: string[] = [];
  if (d.seasonal) checks.push(`Seasonality: clicks also fell ${fell(d.yearAgo!)} at the same time last year, so most of this may be normal for your site.`);
  checks.push("Manual actions and Security issues in Search Console. A notice there is the one case where Google tells you.");
  if (d.change <= -0.8) checks.push("A technical fault: a fall this deep can come from a noindex tag, robots.txt, server errors or a wrong canonical. Test your homepage with URL Inspection.");
  if (spam) checks.push("The pages that lost the most clicks, against Google's spam policies: mass-produced, thin or near-duplicate pages first.");
  if (core) checks.push("The pages that lost the most clicks, next to the ones that now rank above them. A core update usually isn't about spam.");
  if (!d.updates.length) checks.push("What changed on your site in the two weeks before: redesign, migration, new URLs, noindex tags, robots.txt.");
  if (d.fell === "visibility") checks.push("The Page indexing report in Search Console: look for a jump in pages that aren't indexed.");
  if (d.fell === "ctr") checks.push("Your main searches on Google: look for an AI answer, more ads, or a changed title above or on your result.");
  return (
    <>
      <h3 className="mt-8 text-lg font-semibold">What to check first</h3>
      <ol className="mt-3 list-decimal space-y-2 pl-5 leading-7 text-muted">
        {checks.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ol>
    </>
  );
}

/** The Deep Report is only pushed where it can help: it reads pages, not demand or CTR. */
const offersDeep = (a: Analysis): a is Extract<Analysis, { kind: "drop" }> =>
  a.kind === "drop" && stillDown(a.drop) && (a.drop.updates.length > 0 || (a.drop.fell !== "ctr" && !a.drop.seasonal));

/** One next step. */
function NextStep({ result: { analysis: a, host, sample }, price }: { result: Result; price?: ReactNode }) {
  if (sample) return null;
  if (price == null || !offersDeep(a)) {
    return (
      <p className="mt-6 leading-7 text-muted">
        Want to know if your pages look risky for the next spam update? Run the free{" "}
        <Link href={CHECKER_PATH} className="font-medium text-foreground underline decoration-accent underline-offset-4">
          spam update risk checker
        </Link>
        .
      </p>
    );
  }
  const { drop } = a;
  return (
    <div className="mt-8 rounded-2xl border-2 border-accent bg-surface p-6 sm:p-8">
      <h3 className="text-2xl font-semibold tracking-tight">Which pages lost the clicks, and what to fix first?</h3>
      <p className="mt-3 leading-7 text-muted">
        {drop.updates.length ? (
          <>
            The Deep Report ({price}) connects to your Search Console, finds the pages that lost clicks around the {names(drop.updates)}, and
            reviews them against Google&apos;s spam policies. You get the possible causes, how hard the clicks look to win back,
            and an action plan, page by page.
          </>
        ) : (
          <>
            Your drop doesn&apos;t line up with a spam or core update, so go through the checks above first. If they come back
            clean, the Deep Report ({price}) connects to your Search Console, finds the pages that lost clicks, and lists the
            possible causes, spam or not, with an action plan.
          </>
        )}
      </p>
      <div className="mt-6 max-w-md">
        <DeepCheckout defaultUrl={host ?? undefined} trafficDrop />
      </div>
      <p className="text-sm text-muted">One-time payment. It can&apos;t promise a recovery.</p>
    </div>
  );
}
