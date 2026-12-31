import type { ReactNode } from "react";
import type { TrafficDiagnosis } from "@/lib/deep/analyze";
import { stillDown, type Drop, type Fell, type Level, type StoredDrop } from "@/lib/traffic-drop/analyze";

/** A drop just computed in the browser, or the one stored with a report. */
export type DropFigures = Omit<Drop, "updates"> & { updates: { name: string; start: string; end: string | null }[] };

const fmtDay = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const pct = (x: number) => `${x > 0 ? "+" : ""}${Math.round(x * 100)}%`;
export const fell = (x: number) => `${Math.abs(Math.round(x * 100))}%`;
const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);
/** "The X update had ended 9 days before." */
export const nearbyText = ({ name, days }: { name: string; days: number }) => {
  const n = `${Math.abs(days)} ${Math.abs(days) === 1 ? "day" : "days"}`;
  return days < 0 ? `The ${name} had ended ${n} before.` : `The ${name} only started ${n} later.`;
};
const count = (x: number) => (x < 10 ? x.toFixed(1) : Math.round(x).toLocaleString("en-US"));
export const Heading = ({ title, body }: { title: string; body: string }) => (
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

/** When clicks fell, by how much, and with what. No cause is named here. */
export function DropView({ drop: d }: { drop: DropFigures }) {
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
              : d.fellFurther
                ? `Then it kept falling: the last 28 days are ${fell(d.now.change)} below the level before the drop.${d.fellFurther.length ? ` The ${list(d.fellFurther)} rolled out in between.` : ""}`
                : d.now.change > d.change + 0.08
                ? `Part of it has come back since: the last 28 days are ${fell(d.now.change)} below the level before the drop.`
                : `It hasn't come back so far: the last 28 days are ${fell(d.now.change)} below the level before the drop.`
            : "It's too recent to say whether it will last.") +
          (d.shortHistory ? " Your data covers less than two months, and new sites often rise and fall sharply, so read this with care." : "")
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
              : d.nearby
                ? `${nearbyText(d.nearby)} ${d.nearby.days < 0 ? "It could still be linked." : "So it probably didn't start this drop."}`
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
      {d.vsLastYear && (
        <p className="mt-3 text-sm leading-relaxed text-muted">
          Against the same weeks last year, your clicks were at {pct(d.vsLastYear.before)} before the drop and are at {pct(d.vsLastYear.now)} now.{" "}
          {d.seasonal
            ? "They fell at the same time last year too, so most of this drop may be seasonal."
            : d.yearAgo != null && d.yearAgo <= -0.1
              ? `They also fell ${fell(d.yearAgo)} at the same time last year, so part of this drop may be seasonal, but not all of it.`
              : ""}
        </p>
      )}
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

/** Clicks slipped for months without a break to date. */
export function SlowDeclineView({ d }: { d: { change: number; peak: Level; now: Level } }) {
  return (
    <Heading
      title={`Your clicks have slipped ${fell(d.change)}, without a clear break`}
      body={`From about ${count(d.peak.clicks)} clicks a day at their best (${fmtDay(d.peak.from)} to ${fmtDay(d.peak.to)}) to ${count(d.now.clicks)} over the last 28 days. A slow slide rarely comes from a single Google update. Newer competing pages, aging content or falling demand are more common.`}
    />
  );
}

/** What the figures can't say, in the same words everywhere. */
export const NotCertain = () => (
  <p className="mt-6 rounded-xl border border-line bg-surface px-4 py-3 text-sm leading-relaxed">
    <strong>This is not a certainty.</strong> We compare dates and averages. That can&apos;t prove why Google sends you
    fewer clicks, and nobody outside Google can tell you for sure whether your traffic will come back.
  </p>
);

const LIKELIHOOD = {
  likely: { label: "Likely", cls: "bg-amber-500/15 text-amber-800 dark:text-amber-300" },
  possible: { label: "Possible", cls: "bg-stone-500/10 text-muted" },
};
const OUTLOOK = {
  encouraging: "Looks workable, not guaranteed",
  uncertain: "Too uncertain to call",
  difficult: "Looks hard to win back",
};

/** Deep Report: the drop, its possible causes and how hard the clicks look to win back. */
export function TrafficDropSection({ drop, diagnosis }: { drop: Exclude<StoredDrop, { kind: "none" }>; diagnosis?: TrafficDiagnosis }) {
  return (
    <section id="traffic-drop" className="mt-12 scroll-mt-16">
      {drop.kind === "drop" ? <DropView drop={drop} /> : <SlowDeclineView d={drop} />}
      {diagnosis && (
        <>
          <h3 className="mt-8 break-after-avoid text-lg font-semibold">What could explain it</h3>
          <ul className="mt-3 divide-y divide-line rounded-2xl border border-line bg-surface">
            {diagnosis.causes.map((c) => (
              <li key={c.cause} className="break-inside-avoid p-4 sm:px-5">
                <div className="flex items-start justify-between gap-3">
                  <h4 className="font-semibold">{c.cause}</h4>
                  <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${LIKELIHOOD[c.likelihood].cls}`}>
                    {LIKELIHOOD[c.likelihood].label}
                  </span>
                </div>
                <p className="mt-1 text-sm leading-relaxed text-muted [overflow-wrap:anywhere]">{c.evidence}</p>
                <p className="mt-2 text-sm leading-relaxed [overflow-wrap:anywhere]">
                  <span className="font-semibold">To check:</span> {c.check}
                </p>
              </li>
            ))}
          </ul>
          <h3 className="mt-8 break-after-avoid text-lg font-semibold">Is it worth working on?</h3>
          <p className="mt-2 leading-7 text-muted">
            <span className="font-semibold text-foreground">{OUTLOOK[diagnosis.outlook]}.</span> {diagnosis.outlookWhy}
          </p>
        </>
      )}
      <NotCertain />
    </section>
  );
}

/** Quick Check: one sentence under the traffic chart. */
export function dropSentence(d: DropFigures): string {
  const start = `Your biggest drop started around ${fmtDay(d.start)}: ${pct(d.change)} clicks.`;
  if (!stillDown(d)) return `${start} Your clicks are back near their earlier level since.`;
  if (d.updates.length) return `${start} The ${d.updates.map((u) => u.name).join(" and the ")} ${d.updates.length > 1 ? "were" : "was"} rolling out at that time.`;
  if (d.nearby && d.nearby.days < 0) return `${start} ${nearbyText(d.nearby)} It could still be linked, but look at other causes too.`;
  return `${start} No spam or core update was rolling out, so look at other causes too: changes on your site, indexing, demand.`;
}
