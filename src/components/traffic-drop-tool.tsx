"use client";

import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { DeepCheckout } from "@/components/deep-checkout";
import { TrafficChart } from "@/components/traffic-chart";
import { DropView, fell, Heading, NotCertain, SlowDeclineView } from "@/components/traffic-drop-view";
import { trackEvent } from "@/lib/analytics";
import type { RankingUpdate } from "@/lib/gsc/updates";
import { CHECKER_PATH } from "@/lib/spam-signals";
import { analyzeDrop, MIN_DAYS, stillDown, type Analysis, type Drop } from "@/lib/traffic-drop/analyze";
import { ExportError, readExport } from "@/lib/traffic-drop/export-file";
import { sampleDaily } from "@/lib/traffic-drop/sample";

type Result = { analysis: Analysis; host: string | null; sample: boolean };

const names = (updates: RankingUpdate[]) => updates.map((u) => u.name).join(" and the ");

/** Reads a Search Console export in the browser and shows when clicks fell, by how much, and with what. */
export function TrafficDropTool({ updates, price }: { updates: RankingUpdate[]; /** Deep Report price, absent while it isn't sold. */ price?: ReactNode }) {
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function open(files: File[]) {
    if (!files.length) return;
    setPending(true);
    setError("");
    try {
      const { daily, host } = await readExport(files);
      const analysis = analyzeDrop(daily, updates);
      if (analysis.kind === "too_short") {
        setError(
          `This export has ${analysis.days} days of complete data and we need at least ${MIN_DAYS}. In Search Console, pick "Last 16 months" and export again.`,
        );
        setResult(null);
      } else {
        setResult({ analysis, host, sample: false });
        // The kind of result only: no figure, date or site leaves the browser.
        trackEvent("traffic_drop_done", { result: analysis.kind });
      }
    } catch (err) {
      setResult(null);
      setError(err instanceof ExportError ? err.message : "We couldn't read this file. Please export it again from Search Console.");
    }
    setPending(false);
    if (input.current) input.current.value = "";
  }

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void open([...e.dataTransfer.files]);
        }}
        className={`rounded-2xl border-2 border-dashed bg-surface p-6 text-center sm:p-8 ${over ? "border-accent" : "border-line"}`}
      >
        <input
          ref={input}
          id="gsc-export"
          type="file"
          multiple
          accept=".zip,.csv,text/csv,application/zip"
          className="peer sr-only"
          onChange={(e) => void open([...(e.target.files ?? [])])}
        />
        <label
          htmlFor="gsc-export"
          className="inline-flex h-12 cursor-pointer items-center rounded-xl bg-accent px-6 font-semibold text-white transition hover:bg-accent-strong peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2"
        >
          {pending ? "Reading your file…" : result && !result.sample ? "Open another export" : "Open your Search Console export"}
        </label>
        <p className="mt-3 text-sm text-muted">
          <span className="hidden sm:inline">Or drop the zip here. </span>Your file stays in your browser: nothing is uploaded.
        </p>
        <p aria-live="polite" className="mt-2 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
        {!result && (
          <button
            type="button"
            onClick={() => {
              setError("");
              setResult({ analysis: analyzeDrop(sampleDaily(), updates), host: null, sample: true });
            }}
            className="text-sm font-medium underline decoration-accent underline-offset-4"
          >
            No export yet? See an example
          </button>
        )}
      </div>
      <div aria-live="polite">{result && <ResultView result={result} updates={updates} price={price} />}</div>
    </div>
  );
}

function ResultView({ result, updates, price }: { result: Result; updates: RankingUpdate[]; price?: ReactNode }) {
  const { analysis: a, sample } = result;
  if (a.kind === "too_short") return null;
  return (
    <section id="result" className="mt-10">
      {sample && (
        <p className="mb-3 inline-flex rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
          Example with made-up data
        </p>
      )}
      {a.kind === "drop" && <DropView drop={a.drop} />}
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
      <TrafficChart daily={a.daily} updates={updates} dropStart={a.kind === "drop" ? a.drop.start : undefined} />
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

/** One next step. The Deep Report is only pushed where it can help: it reads pages, not demand or CTR. */
function NextStep({ result: { analysis: a, host, sample }, price }: { result: Result; price?: ReactNode }) {
  if (sample) return null;
  const drop = a.kind === "drop" ? a.drop : null;
  const deep = price != null && drop && stillDown(drop) && (drop.updates.length > 0 || (drop.fell !== "ctr" && !drop.seasonal));
  if (!deep) {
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
