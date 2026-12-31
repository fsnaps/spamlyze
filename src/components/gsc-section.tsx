import type { ReactNode } from "react";
import { TrafficChart } from "@/components/traffic-chart";
import { dropSentence } from "@/components/traffic-drop-view";
import type { GscData, UpdateImpact } from "@/lib/gsc/data";
import { getRankingUpdates } from "@/lib/gsc/update-feed";
import { statusOf, STATUS_DASHBOARD_URL, type RankingUpdate } from "@/lib/gsc/updates";

export const GSC_MESSAGES: Record<string, string> = {
  connected: "Search Console connected. Your traffic is now lined up with Google's updates below.",
  denied: "Search Console wasn't connected: the read-only permission was not granted.",
  no_property: "This Google account has no Search Console property for this site. Try another Google account.",
  error: "We couldn't import your Search Console data. Please try again in a minute.",
};

const VERDICT: Record<UpdateImpact["verdict"], { label: string; cls: string }> = {
  hit: { label: "Likely hit", cls: "bg-red-500/10 text-red-700 dark:text-red-300" },
  possible: { label: "Possible impact", cls: "bg-amber-500/15 text-amber-800 dark:text-amber-300" },
  stable: { label: "No clear impact", cls: "bg-stone-500/10 text-muted" },
  gain: { label: "Gained", cls: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
};

const QUALITY: Record<string, string> = {
  good: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  ok: "bg-stone-500/10 text-muted",
  weak: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  spammy: "bg-red-500/10 text-red-700 dark:text-red-300",
};

const pct = (x: number) => `${x > 0 ? "+" : ""}${Math.round(x * 100)}%`;
const fmtDay = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

type Props = {
  /** Where "Connect" and "Refresh" send the visitor. */
  connectHref: string;
  gsc?: GscData;
  result?: string;
  enabled: boolean;
  /** Shown instead of the list of losing pages when the free plan withholds it. */
  upsell?: ReactNode;
  /** Replaces the default pitch on the "Connect" card. */
  pitch?: ReactNode;
  /** Short line under the heading, e.g. how this data is (or isn't) used in the score. */
  note?: ReactNode;
  /** Our verdict on a losing page (Deep Report), shown next to its click loss. */
  verdictOf?: (url: string) => string | undefined;
  /** A secondary section (Quick Check page): neutral card and an outlined button, so the Deep Report stays the main action. */
  quiet?: boolean;
  /** Opens the block instead of the heading (Quick Check: "Did your Google traffic drop?"), in the same card as "Connect". */
  question?: ReactNode;
};

export async function GscSection({ connectHref, gsc, result, enabled, upsell, pitch, note, verdictOf, quiet, question }: Props) {
  if (!gsc && !enabled) return null;
  const updates = await getRankingUpdates();
  const message = result ? GSC_MESSAGES[result] : null;
  if (question) {
    return (
      <section id="search-console" className="scroll-mt-16">
        <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
          {question}
          {message && (
            <p className="mt-4 rounded-xl border border-line bg-background px-4 py-3 text-sm" role="status">
              {message}
            </p>
          )}
          {gsc ? (
            note && <p className="mt-4 border-t border-line pt-4 text-sm text-muted">{note}</p>
          ) : (
            <ConnectPrompt connectHref={connectHref} pitch={pitch} note={note} />
          )}
        </div>
        <LiveUpdates updates={updates} />
        {gsc && <GscResults gsc={gsc} updates={updates} connectHref={connectHref} enabled={enabled} upsell={upsell} verdictOf={verdictOf} />}
      </section>
    );
  }
  return (
    <section id="search-console" className={`${quiet ? "mt-16 sm:mt-20" : "mt-12"} scroll-mt-16`}>
      <h2 className={quiet ? "text-lg font-semibold" : "break-after-avoid text-2xl font-semibold tracking-tight"}>Traffic around Google updates</h2>
      {note && <p className="mt-2 text-sm text-muted">{note}</p>}
      {message && (
        <p className="mt-4 rounded-xl border border-line bg-surface px-4 py-3 text-sm" role="status">
          {message}
        </p>
      )}
      <LiveUpdates updates={updates} />
      {gsc ? (
        <GscResults gsc={gsc} updates={updates} connectHref={connectHref} enabled={enabled} upsell={upsell} verdictOf={verdictOf} />
      ) : (
        <div className={`mt-6 rounded-2xl bg-surface ${quiet ? "border border-line p-5 text-sm sm:p-6" : "border-2 border-accent p-6"}`}>
          <p className="leading-relaxed">
            {pitch ??
              "Connect Google Search Console to see whether your clicks actually dropped when a spam or core update rolled out, and which pages lost the most."}
          </p>
          <p className="mt-2 text-sm text-muted">
            We import 16 months of clicks and impressions for this site, once. You can see exactly what Google asks for on
            the next screen.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 print:hidden">
            <a
              href={connectHref}
              className={
                quiet
                  ? "inline-flex items-center justify-center rounded-full border border-line px-4 py-2 text-sm font-semibold transition hover:border-foreground/40"
                  : "inline-flex items-center justify-center rounded-full bg-accent px-5 py-2.5 font-semibold text-white"
              }
            >
              Connect Search Console
            </a>
            <span className="inline-flex items-center gap-1.5 text-sm text-muted">
              <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                <rect x="3" y="7" width="10" height="7" rx="1.5" />
                <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
              </svg>
              Read-only · access revoked right after import · we never keep a token
            </span>
          </div>
        </div>
      )}
    </section>
  );
}

/** "Connect Search Console", under the traffic-drop question: one card, one free next step. */
function ConnectPrompt({ connectHref, pitch, note }: { connectHref: string; pitch?: ReactNode; note?: ReactNode }) {
  return (
    <div className="mt-5 flex flex-col gap-4 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
      <div className="min-w-0 text-sm leading-relaxed">
        <p>
          {pitch ??
            "Connect Google Search Console to see whether your clicks actually dropped when a spam or core update rolled out."}
        </p>
        {note && <p className="mt-1 text-muted">{note}</p>}
        <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-muted">
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
            <rect x="3" y="7" width="10" height="7" rx="1.5" />
            <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
          </svg>
          Free · read-only · access revoked right after import · we never keep a token
        </p>
      </div>
      <a
        href={connectHref}
        className="inline-flex shrink-0 items-center justify-center rounded-full border border-line px-4 py-2 text-sm font-semibold transition hover:border-foreground/40 print:hidden"
      >
        Connect Search Console
      </a>
    </div>
  );
}

/** What Google is rolling out right now, or has announced: a recent drop may not be finished. */
function LiveUpdates({ updates }: { updates: RankingUpdate[] }) {
  const live = updates.filter((u) => u.kind !== "other" && statusOf(u) !== "done");
  if (!live.length) return null;
  return (
    <ul className="mt-4 space-y-2 text-sm">
      {live.map((u) => (
        <li key={u.name} className="flex gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-amber-900 dark:text-amber-200">
          <span aria-hidden className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full bg-amber-500" />
          <span>
            {statusOf(u) === "rolling" ? (
              <>
                <strong>The {u.name} is rolling out now</strong> (since {fmtDay(u.start)}). Rankings can swing until Google says
                it&apos;s finished, so a drop during the rollout isn&apos;t a verdict yet.
              </>
            ) : (
              <>
                <strong>Google has announced the {u.name}.</strong> It hasn&apos;t started yet: we&apos;ll mark it on this chart
                when it does.
              </>
            )}{" "}
            <a href={STATUS_DASHBOARD_URL} target="_blank" rel="noopener" className="underline">
              Google&apos;s status page
            </a>
          </span>
        </li>
      ))}
    </ul>
  );
}

function GscResults({
  gsc,
  updates,
  connectHref,
  enabled,
  upsell,
  verdictOf,
}: Omit<Props, "result" | "pitch" | "note"> & { gsc: GscData; updates: RankingUpdate[] }) {
  const drop = gsc.trafficDrop?.kind === "drop" ? gsc.trafficDrop : null;
  const hits = gsc.updates.filter((u) => u.verdict === "hit" || u.verdict === "possible");
  return (
    <>
      <p className="mt-4 text-muted">
        {hits.length
          ? `Your clicks fell after ${hits.length} of the ${gsc.updates.length} updates we could measure.`
          : gsc.updates.length
            ? `No clear traffic drop after the ${gsc.updates.length} updates we could measure.`
            : "Not enough Search Console history to measure an update yet."}{" "}
        Property: <span className="font-mono text-sm">{gsc.property}</span>
      </p>
      <TrafficChart daily={gsc.daily} updates={updates} dropStart={drop?.start} />
      {/* The Deep Report has a whole section on it. */}
      {drop && upsell && <p className="mt-3 text-sm leading-relaxed">{dropSentence(drop)}</p>}
      {gsc.updates.length > 0 && (
        <div className="mt-6 overflow-x-auto rounded-2xl border border-line bg-surface">
          <table className="w-full text-sm">
            <thead className="text-left text-muted">
              <tr>
                <th className="p-3 font-medium">Update</th>
                <th className="px-2 py-3 text-right sm:px-3 font-medium">Clicks/day before</th>
                <th className="px-2 py-3 text-right sm:px-3 font-medium">After</th>
                <th className="px-2 py-3 text-right sm:px-3 font-medium">Change</th>
                <th className="hidden p-3 font-medium sm:table-cell">Verdict</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {gsc.updates.map((u) => (
                <tr key={u.name} className="break-inside-avoid">
                  <td className="p-3">
                    <span className="font-medium">{u.name}</span>
                    <span className="block text-xs text-muted">
                      {fmtDay(u.start)} – {u.end ? fmtDay(u.end) : "ongoing"}
                    </span>
                    {u.overlapsWith && u.overlapsWith.length > 0 && (
                      <span className="block text-xs text-muted">Close to the {u.overlapsWith.join(" and the ")}</span>
                    )}
                    {/* On phones the verdict sits here: its own column would be cut off. */}
                    <span className={`mt-1.5 inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold sm:hidden ${VERDICT[u.verdict].cls}`}>
                      {VERDICT[u.verdict].label}
                    </span>
                  </td>
                  <td className="px-2 py-3 text-right sm:px-3 tabular-nums">{Math.round(u.beforeClicks)}</td>
                  <td className="px-2 py-3 text-right sm:px-3 tabular-nums">{Math.round(u.afterClicks)}</td>
                  <td className="px-2 py-3 text-right sm:px-3 tabular-nums">{pct(u.clicksChange)}</td>
                  <td className="hidden p-3 sm:table-cell">
                    <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${VERDICT[u.verdict].cls}`}>
                      {VERDICT[u.verdict].label}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-xs text-muted">
        Average daily clicks over the 28 days before each update versus the 28 days after it finished rolling out.
        Seasonality and other changes on your site can also move these numbers.
      </p>
      {gsc.losers && gsc.losers.pages.length > 0 && (
        <div className="mt-8">
          <h3 className="break-after-avoid text-lg font-semibold">Pages that lost the most clicks after the {gsc.losers.update}</h3>
          <ul className="mt-4 divide-y divide-line rounded-2xl border border-line bg-surface">
            {gsc.losers.pages.map((p) => (
              <li key={p.url} className="flex break-inside-avoid flex-col gap-1.5 p-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <a href={p.url} rel="nofollow noopener" target="_blank" className="min-w-0 max-w-full [overflow-wrap:anywhere] sm:truncate text-accent underline">
                  {p.url.replace(/^https?:\/\//, "")}
                </a>
                <span className="flex shrink-0 items-center gap-2">
                  {verdictOf?.(p.url) && (
                    <span
                      className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${QUALITY[verdictOf(p.url)!] ?? QUALITY.ok}`}
                    >
                      {verdictOf(p.url)}
                    </span>
                  )}
                  <span className="tabular-nums text-muted">
                    {p.before} → {p.after} clicks / 28 days
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {gsc.losers && gsc.losers.pages.length === 0 && (gsc.lostPages ?? 0) > 0 && upsell && (
        <div className="mt-8 rounded-2xl border-2 border-accent bg-surface p-6">
          <h3 className="text-lg font-semibold">
            {gsc.lostPages} {gsc.lostPages === 1 ? "page" : "pages"} lost clicks after the {gsc.losers.update}
          </h3>
          {upsell}
        </div>
      )}
      {!gsc.losers && drop && (drop.lostPages ?? 0) > 0 && upsell && (
        <div className="mt-8 rounded-2xl border-2 border-accent bg-surface p-6">
          <h3 className="text-lg font-semibold">
            {drop.lostPages} {drop.lostPages === 1 ? "page" : "pages"} lost clicks when your traffic dropped
          </h3>
          {upsell}
        </div>
      )}
      {enabled && (
        <p className="mt-4 text-sm text-muted print:hidden">
          Imported {fmtDay(gsc.importedAt.slice(0, 10))}.{" "}
          <a href={connectHref} className="text-accent underline">
            Refresh the data
          </a>
        </p>
      )}
    </>
  );
}
