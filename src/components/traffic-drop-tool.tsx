"use client";

import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { DeepCheckout } from "@/components/deep-checkout";
import { TrafficChart } from "@/components/traffic-chart";
import { trackEvent } from "@/lib/analytics";
import type { RankingUpdate } from "@/lib/gsc/updates";
import { CHECKER_PATH } from "@/lib/spam-signals";
import { analyzeDrop, MIN_DAYS, type Analysis, type Drop, type Fell } from "@/lib/traffic-drop/analyze";
import { ExportError, readExport } from "@/lib/traffic-drop/export-file";
import { sampleDaily } from "@/lib/traffic-drop/sample";

type Result = { analysis: Analysis; host: string | null; sample: boolean };

const fmtDay = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const pct = (x: number) => `${x > 0 ? "+" : ""}${Math.round(x * 100)}%`;
const fell = (x: number) => `${Math.abs(Math.round(x * 100))}%`;
const count = (x: number) => (x < 10 ? x.toFixed(1) : Math.round(x).toLocaleString("en-US"));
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
      {a.kind === "slow_decline" && (
        <Heading
          title={`Your clicks have slipped ${fell(a.change)}, without a clear break`}
          body={`From about ${count(a.peak.clicks)} clicks a day at their best (${fmtDay(a.peak.from)} to ${fmtDay(a.peak.to)}) to ${count(a.now.clicks)} over the last 28 days. A slow slide rarely comes from a single Google update. Newer competing pages, aging content or falling demand are more common.`}
        />
      )}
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
      <p className="mt-6 rounded-xl border border-line bg-surface px-4 py-3 text-sm leading-relaxed">
        <strong>This is not a certainty.</strong> We compare dates and averages. That can&apos;t prove why Google sends you
        fewer clicks, and nobody outside Google can tell you for sure whether your traffic will come back.
      </p>
      <NextStep result={result} price={price} />
    </section>
  );
}

const Heading = ({ title, body }: { title: string; body: string }) => (
  <>
    <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h2>
    <p className="mt-3 leading-7 text-muted">{body}</p>
  </>
);

const FELL: Record<Fell, { title: string; body: string }> = {
  rankings: { title: "Your rankings", body: "Google shows your pages lower than before." },
  visibility: { title: "Your impressions", body: "You appear in fewer searches, at about the same position. Lower demand and pages dropped from the index both look like this." },
  ctr: { title: "Your click-through rate", body: "You appear about as often, but fewer people click. AI answers, ads or a changed snippet can do this." },
  mixed: { title: "Impressions and click-through rate", body: "Both fell, neither explains the drop alone." },
};

function DropView({ drop: d }: { drop: Drop }) {
  const when = `${d.gradual ? "around " : "on about "}${fmtDay(d.start)}`;
  const f = FELL[d.fell];
  const position = d.before.position != null && d.after.position != null;
  return (
    <>
      <Heading
        title={`Your clicks ${d.strength === "clear" ? "fell" : "may have dropped by"} ${fell(d.change)}, starting ${when}`}
        body={
          (d.strength === "possible" ? "This drop is close to your site's usual swings, so it could still be noise. " : "") +
          (d.gradual ? "The fall is spread over several weeks, so the start date is approximate. " : "") +
          (d.now
            ? d.now.change >= -0.1
              ? `Since then, your clicks are back near their earlier level (${pct(d.now.change)} over the last 28 days).`
              : d.now.change > d.change + 0.08
                ? `Part of it has come back since: the last 28 days are ${fell(d.now.change)} below the level before the drop.`
                : `It hasn't come back so far: the last 28 days are ${fell(d.now.change)} below the level before the drop.`
            : "It's too recent to say whether it will last.")
        }
      />
      <dl className="mt-6 grid gap-3 sm:grid-cols-3">
        <Card label="Clicks per day" value={`${count(d.before.clicks)} → ${count(d.after.clicks)}`}>
          Average before and after {fmtDay(d.start)}.
        </Card>
        <Card
          label="Google update at that time"
          value={d.updates.length ? d.updates.map((u) => u.name.replace(/ update$/, "")).join(" + ") : "None"}
        >
          {d.updates.length > 1
            ? "Too close together to tell which one matters."
            : d.updates.length
              ? `Rolled out from ${fmtDay(d.updates[0].start)}${d.updates[0].end ? ` to ${fmtDay(d.updates[0].end)}` : ", still running"}.`
              : "No spam or core update was rolling out when clicks fell."}
        </Card>
        <Card label="What fell" value={f.title}>
          {f.body}
        </Card>
      </dl>
      <div className="mt-3 overflow-hidden rounded-2xl border border-line bg-surface">
        <table className="w-full text-sm">
          <thead className="text-left text-muted">
            <tr>
              <th className="p-3 font-medium">
                <span className="sr-only">Metric</span>
              </th>
              <th className="p-3 text-right font-medium">Before</th>
              <th className="p-3 text-right font-medium">After</th>
              <th className="p-3 text-right font-medium">Change</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line border-t border-line">
            <Metric label="Impressions per day" before={count(d.before.impressions)} after={count(d.after.impressions)} change={d.before.impressions ? pct(d.after.impressions / d.before.impressions - 1) : "–"} />
            {d.before.ctr != null && d.after.ctr != null && (
              <Metric label="Click-through rate" before={`${(d.before.ctr * 100).toFixed(1)}%`} after={`${(d.after.ctr * 100).toFixed(1)}%`} change={d.before.ctr ? pct(d.after.ctr / d.before.ctr - 1) : "–"} />
            )}
            {position && (
              <Metric
                label="Average position"
                before={d.before.position!.toFixed(1)}
                after={d.after.position!.toFixed(1)}
                change={Math.abs(d.after.position! - d.before.position!) < 0.1 ? "Same" : `${Math.abs(d.after.position! - d.before.position!).toFixed(1)} ${d.after.position! > d.before.position! ? "lower" : "higher"}`}
              />
            )}
          </tbody>
        </table>
      </div>
      {d.impressionsUnreliable && (
        <p className="mt-2 text-sm text-muted">
          In mid-September 2025, Google changed how results pages load, and impressions and average position moved on most
          sites. Trust the clicks more than the other figures here.
        </p>
      )}
    </>
  );
}

const Card = ({ label, value, children }: { label: string; value: string; children: ReactNode }) => (
  <div className="rounded-2xl border border-line bg-surface p-4">
    <dt className="text-sm text-muted">{label}</dt>
    <dd className="mt-1 text-lg font-semibold leading-snug">{value}</dd>
    <dd className="mt-1 text-sm leading-relaxed text-muted">{children}</dd>
  </div>
);

const Metric = ({ label, before, after, change }: { label: string; before: string; after: string; change: string }) => (
  <tr>
    <th scope="row" className="p-3 text-left font-medium">{label}</th>
    <td className="p-3 text-right tabular-nums">{before}</td>
    <td className="p-3 text-right tabular-nums">{after}</td>
    <td className="whitespace-nowrap p-3 text-right tabular-nums">{change}</td>
  </tr>
);

/** What to look at first, from the pattern. Every line is something the owner can check alone. */
function Checks({ drop: d }: { drop: Drop }) {
  const spam = d.updates.some((u) => u.kind === "spam");
  const core = d.updates.some((u) => u.kind === "core");
  const checks: string[] = [];
  if (d.seasonal) checks.push(`Seasonality: clicks also fell ${fell(d.yearAgo!)} at the same time last year, so part of this may be normal for your site.`);
  checks.push("Manual actions and Security issues in Search Console. A notice there is the one case where Google tells you.");
  if (spam) checks.push("The pages that lost the most clicks, against Google's spam policies: mass-produced, thin or near-duplicate pages first.");
  if (core) checks.push("The pages that lost the most clicks, next to the ones that now rank above them. A core update usually isn't about spam.");
  if (!spam && !core) checks.push("What changed on your site in the two weeks before: redesign, migration, new URLs, noindex tags, robots.txt.");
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
  const recovered = drop?.now != null && drop.now.change >= -0.1;
  const deep = price != null && drop && !recovered && (drop.updates.length > 0 || (drop.fell !== "ctr" && !drop.seasonal));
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
            reviews them against Google&apos;s spam policies. You get an action plan, page by page.
          </>
        ) : (
          <>
            Your drop doesn&apos;t line up with a spam or core update, so go through the checks above first. If they come back
            clean, the Deep Report ({price}) reviews your pages one by one against Google&apos;s spam policies.
          </>
        )}
      </p>
      <div className="mt-6 max-w-md">
        <DeepCheckout defaultUrl={host ?? undefined} />
      </div>
      <p className="text-sm text-muted">One-time payment. It can&apos;t promise a recovery.</p>
    </div>
  );
}
