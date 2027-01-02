"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { DeepCheckout } from "@/components/deep-checkout";
import { TrafficChart } from "@/components/traffic-chart";
import { DropView, fell, Heading, NotCertain, SlowDeclineView } from "@/components/traffic-drop-view";
import { adSource, trackEvent } from "@/lib/analytics";
import type { RankingUpdate } from "@/lib/gsc/updates";
import { CHECKER_PATH } from "@/lib/spam-signals";
import { analyzeDrop, MIN_DAYS, stillDown, type Analysis, type Drop } from "@/lib/traffic-drop/analyze";
import { ExportError, readExport, type SearchConsoleExport } from "@/lib/traffic-drop/export-file";
import { readHandoff, type Handoff } from "@/lib/traffic-drop/handoff";
import { sampleDaily } from "@/lib/traffic-drop/sample";

type Via = "export" | "gsc";

/**
 * Counts the check for /admin: how it went, export or Search Console, the kind of result, whether the visit
 * came from a Google Ads click. Nothing about the file or the site: no name, date or figure.
 */
function count(result: "offered" | "other" | "failed", via: Via, kind?: Analysis["kind"]) {
  fetch("/api/traffic-drop", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ result, via, kind, source: adSource() }), keepalive: true }).catch(() => {});
}

/** A file that never finishes loading (a cloud folder, an unplugged drive) must not leave the page waiting. */
const withTimeout = <T,>(work: Promise<T>): Promise<T> =>
  Promise.race([work, new Promise<never>((_, no) => setTimeout(() => no(new ExportError("Reading this file is taking too long. Copy it to your computer first, then try again.")), 15_000))]);

const STEPS = ["Reading your clicks", "Looking for the drop", "Comparing with Google's updates"];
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

const CONNECT_ERRORS: Record<string, string> = {
  denied: "Search Console wasn't connected. Try again and leave the Search Console box ticked on Google's screen, or open an export instead.",
  no_property: "This Google account has no site in Search Console. Try the account that manages your site, or open an export instead.",
  storage: "Your browser blocks storage for this page, so we couldn't show your results. Open an export instead.",
  error: "Google didn't answer as expected. Please try again in a minute, or open an export instead.",
};

/** The sites of the connected account, busiest first. */
function SitePicker({ account, picked, onPick }: { account: Handoff; picked: string | null; onPick: (site: string) => void }) {
  const perDay = (s: Handoff["sites"][number]) => {
    const last = s.daily.slice(-28);
    const clicks = last.reduce((n, p) => n + p.c, 0) / Math.max(1, last.length);
    return clicks < 10 ? clicks.toFixed(1) : Math.round(clicks).toLocaleString("en-US");
  };
  return (
    <div className="sl-fade-up mx-auto max-w-lg text-left">
      <h2 className="text-center text-lg font-semibold">{account.sites.length > 1 ? "Which site do you want to check?" : "Connected"}</h2>
      <ul className="mt-4 max-h-72 divide-y divide-line overflow-y-auto rounded-xl border border-line">
        {account.sites.map((s) => (
          <li key={s.site}>
            <button
              type="button"
              aria-pressed={s.site === picked}
              onClick={() => onPick(s.site)}
              className={`flex w-full items-center justify-between gap-4 px-4 py-3 text-left text-sm transition hover:bg-accent/5 ${s.site === picked ? "bg-accent/5 font-semibold" : ""}`}
            >
              <span className="min-w-0 break-all">{s.site}</span>
              <span className="shrink-0 text-xs font-normal text-muted tabular-nums">{perDay(s)} clicks a day</span>
            </button>
          </li>
        ))}
      </ul>
      {account.more > 0 && (
        <p className="mt-2 text-xs text-muted">
          {account.more} more {account.more === 1 ? "site isn't" : "sites aren't"} listed. For {account.more === 1 ? "it" : "those"}, open an export.
        </p>
      )}
    </div>
  );
}

type Result = { analysis: Analysis; host: string | null; sample: boolean };

const names = (updates: RankingUpdate[]) => updates.map((u) => u.name).join(" and the ");

/** Reads a Search Console export in the browser and shows when clicks fell, by how much, and with what. */
export function TrafficDropTool({ updates, connect, price }: { /** Search Console can be connected. */ connect: boolean; updates: RankingUpdate[]; /** Deep Report price, absent while it isn't sold. */ price?: ReactNode }) {
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  /** The step under way while a file is read. Null: idle. */
  const [step, setStep] = useState<number | null>(null);
  const pending = step !== null;
  /** Remounts the result, so its animation plays for each file. */
  const [run, setRun] = useState(0);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  /** The sites of the Search Console account just connected, to pick from. */
  const [account, setAccount] = useState<Handoff | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  const box = useRef<HTMLDivElement>(null);
  const output = useRef<HTMLDivElement>(null);
  const busy = useRef(false);

  function fail(message: string, via: Via = "export", kind?: Analysis["kind"]) {
    setResult(null);
    setError(message);
    count("failed", via, kind);
  }

  async function open(files: File[]) {
    if (busy.current) return;
    if (!files.length) {
      // Some systems let you drop a file but don't hand it to the browser.
      setError("Your browser didn't pass us the file. Use the button above to pick it instead.");
      return;
    }
    setAccount(null);
    await check(() => withTimeout(readExport(files)), "export");
  }

  async function check(load: () => Promise<SearchConsoleExport>, via: Via) {
    if (busy.current) return;
    busy.current = true;
    setStep(0);
    setError("");
    try {
      // The work takes a few milliseconds: each step stays long enough to be read.
      const [{ daily, host }] = await Promise.all([load(), pause()]);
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
            ? `We found ${analysis.days} days of complete data and need at least ${MIN_DAYS}. For an export, pick "Last 16 months" in Search Console and export again. If your site is newer than that, come back in a few weeks.`
            : "There are no clicks or impressions here. Check that you picked the right site in Search Console.",
          via,
          analysis.kind,
        );
      } else {
        setResult({ analysis, host, sample: false });
        setRun((n) => n + 1);
        // The kind of result only: no figure, date or site leaves the browser.
        trackEvent("traffic_drop_done", { result: analysis.kind });
        count(price != null && offersDeep(analysis) ? "offered" : "other", via, analysis.kind);
      }
    } catch (err) {
      fail(err instanceof ExportError ? err.message : "We couldn't read this file. Please export it again from Search Console.", via);
    } finally {
      busy.current = false;
      setStep(null);
      if (input.current) input.current.value = "";
    }
  }

  function pick(data: Handoff, name: string) {
    const chosen = data.sites.find((s) => s.site === name);
    if (!chosen) return;
    setPicked(name);
    void check(async () => ({ daily: chosen.daily, host: name }), "gsc");
  }

  const onConnected = useEffectEvent(() => {
    const outcome = new URLSearchParams(window.location.search).get("gsc");
    if (!outcome) return;
    // Out of the address: a reload or a shared link shouldn't replay it.
    window.history.replaceState(null, "", window.location.pathname);
    const data = outcome === "connected" ? readHandoff() : null;
    if (!data) return fail(CONNECT_ERRORS[outcome] ?? CONNECT_ERRORS.error, "gsc");
    if (!data.sites.length) return fail("None of the sites in this Google account has Search traffic yet. Try the account that manages your site.", "gsc");
    setAccount(data);
    if (data.sites.length === 1) pick(data, data.sites[0].site);
  });
  useEffect(() => {
    const t = setTimeout(() => onConnected(), 0);
    return () => clearTimeout(t);
  }, []);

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

  const checked = result !== null && !result.sample;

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
            {account && (
              <SitePicker
                account={account}
                picked={picked}
                onPick={(name) => pick(account, name)}
              />
            )}
            {account || checked ? (
              <button
                type="button"
                onClick={() => {
                  setAccount(null);
                  setPicked(null);
                  setResult(null);
                  setError("");
                }}
                className={`h-12 rounded-xl border border-line bg-background px-6 font-semibold transition hover:border-foreground/30 ${account ? "mt-5" : ""}`}
              >
                {account ? "Use another account or an export" : "Check another site"}
              </button>
            ) : (
              <>
                {connect && (
                  <>
                    {/* Not a Link: this leaves for Google. */}
                    <a
                      href="/api/gsc/connect?drop"
                      onClick={(e) => {
                        // A visit from a Google Ads click: say so, for the Ads count in /admin (sessionStorage, read on click only).
                        const source = adSource();
                        if (source) e.currentTarget.href = `/api/gsc/connect?drop&source=${source}`;
                      }}
                      className="inline-flex h-12 w-full items-center justify-center rounded-xl bg-accent px-6 font-semibold text-white transition hover:bg-accent-strong sm:w-auto"
                    >
                      Connect Search Console
                    </a>
                    <p className="mx-auto mt-3 max-w-lg text-sm text-muted">Read-only, and we don&apos;t store your data. The access ends within an hour: it stays in your browser, only to add your traffic to a Deep Report if you order one.</p>
                  </>
                )}
                {connect && (
                  <p aria-hidden className="mx-auto my-5 flex max-w-xs items-center gap-3 text-xs text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
                    or
                  </p>
                )}
                <label
                  htmlFor="gsc-export"
                  className={`inline-flex h-12 w-full cursor-pointer items-center justify-center rounded-xl px-6 font-semibold transition sm:w-auto ${connect ? "border border-line bg-background hover:border-foreground/30" : "bg-accent text-white hover:bg-accent-strong"} peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2`}
                >
                  Open a Search Console export
                </label>
                <p className="mt-3 text-sm text-muted">
                  <span className="hidden sm:inline">Or drop the zip here. </span>The file stays in your browser: nothing is uploaded.
                </p>
              </>
            )}
          </>
        )}
        <div role="alert">
          {error && (
            <p className="sl-fade-up mx-auto mt-4 max-w-xl rounded-xl border border-red-500/40 bg-red-500/5 px-4 py-3 text-left text-sm leading-relaxed text-red-700 dark:text-red-300">
              {error}
            </p>
          )}
        </div>
        {!result && !pending && !account && (
          <button
            type="button"
            onClick={() => {
              setError("");
              setResult({ analysis: analyzeDrop(sampleDaily(), updates), host: null, sample: true });
              setRun((n) => n + 1);
            }}
            className="mt-3 text-sm font-medium underline decoration-accent underline-offset-4"
          >
            See an example first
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
      {/* In step with an update: the report comes first. Otherwise the free checks do, as they often explain it. */}
      {a.kind === "drop" && !a.drop.updates.length && <Checks drop={a.drop} />}
      <NextStep result={result} price={price} />
      {a.kind === "drop" && a.drop.updates.length > 0 && <Checks drop={a.drop} />}
      <NotCertain />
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

/** What the visitor already has, next to what the Deep Report adds. */
const COMPARISON: { /** Opens a part of the table. */ part?: string; title: string; detail?: string; free: boolean }[] = [
  { part: "When", title: "Date and size of the drop", free: true },
  { title: "Google updates at that time", free: true },
  { part: "Why", title: "Pages that lost the clicks", free: false },
  { title: "Spam policy review", detail: "Scaled content, thin or doorway pages, site reputation abuse, link schemes, expired domain", free: false },
  { title: "Causes, spam or not", free: false },
  { part: "How to fix it", title: "Action plan: what to do first, page by page", free: false },
];

function Tick({ on }: { on: boolean }) {
  if (!on) return <span className="text-muted/60" role="img" aria-label="Not included">–</span>;
  return (
    <svg viewBox="0 0 20 20" className="mx-auto size-5 text-accent" role="img" aria-label="Included">
      <path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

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
      <h3 className="text-2xl font-semibold tracking-tight">You know when. Now find out why, and get an action plan to fix it.</h3>
      <p className="mt-3 leading-7 text-muted">
        {drop.updates.length ? (
          <>Your drop started around the {names(drop.updates)}. The Deep Report goes through your pages to find out why.</>
        ) : (
          <>Your drop doesn&apos;t line up with a spam or core update. If the checks above come back clean, the Deep Report goes through your pages to find out why.</>
        )}
      </p>
      <table className="mt-6 w-full text-sm sm:text-base">
        <thead>
          <tr className="align-bottom">
            <th scope="col" className="text-left">
              <span className="sr-only">What you get</span>
            </th>
            <th scope="col" className="w-16 pb-3 text-center text-sm font-medium text-muted sm:w-28">
              This check
              <span className="block font-normal">Free</span>
            </th>
            <th scope="col" className="w-24 rounded-t-xl bg-accent/5 px-1 py-3 text-center text-sm font-semibold sm:w-36">
              Deep Report
              <span className="block font-normal text-muted">{price}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {COMPARISON.map(({ part, title, detail, free }) => (
            <tr key={title} className="border-t border-line">
              <th scope="row" className={`py-3 pr-3 text-left ${free ? "font-normal text-muted" : "font-medium"}`}>
                {part && <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-accent">{part}</span>}
                {title}
                {detail && <span className="mt-0.5 block text-sm font-normal text-muted">{detail}</span>}
              </th>
              <td className="text-center">
                <Tick on={free} />
              </td>
              <td className="bg-accent/5 text-center">
                <Tick on />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-6">
        <DeepCheckout defaultUrl={host ?? undefined} trafficDrop />
      </div>
      <p className="text-sm text-muted">One-time payment. It can&apos;t promise a recovery.</p>
    </div>
  );
}
