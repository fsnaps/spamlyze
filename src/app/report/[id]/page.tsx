import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getCheck } from "@/lib/check/run";
import { ScoreReason } from "@/components/score-reason";
import { ScoreGauge } from "@/components/score-gauge";
import { WaitlistForm } from "@/components/waitlist-form";
import { DeepCheckout } from "@/components/deep-checkout";
import { deepPricingNow, deepReportEnabled } from "@/lib/deep/config";
import { formatUsd, LARGE_TIER_MAX_PAGES, tierFor, tierMaxPages } from "@/lib/pricing";
import { GscSection } from "@/components/gsc-section";
import { gscEnabled } from "@/lib/gsc/oauth";
import { getQuickImport } from "@/lib/gsc/imports";
import { humanize, SIGNAL_HELP, SIGNAL_LABELS } from "@/lib/check/labels";
import { coverage, pagesWord, quickHeadline } from "@/lib/check/coverage";
import { cookies } from "next/headers";
import { LockedBadge, LockedLines, ReportEmailForm } from "@/components/report-email-form";
import { unlockCookie, validUnlockToken } from "@/lib/check/unlock";
import { benchmarkFor } from "@/lib/check/benchmark";
import { RiskRank } from "@/components/risk-rank";
import { HitQuestion } from "@/components/hit-question";
import { apiEnabled } from "@/lib/api/config";
import { hasDeepReport } from "@/lib/check/history";
import { monitoringEnabled } from "@/lib/monitoring/config";

export const metadata: Metadata = {
  title: "Spam risk report",
  robots: { index: false, follow: false },
};

const LEVEL_STYLES: Record<string, string> = {
  low: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  moderate: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  high: "bg-red-500/10 text-red-700 dark:text-red-300",
  unknown: "bg-stone-500/10 text-muted",
};

function LevelBadge({ level }: { level: string }) {
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${LEVEL_STYLES[level] ?? LEVEL_STYLES.unknown}`}>
      {level}
    </span>
  );
}

function UrlList({ urls }: { urls: string[] }) {
  if (!urls.length) return null;
  return (
    <ul className="mt-2 space-y-1 text-sm">
      {urls.map((u) => (
        <li key={u} className="truncate">
          <a href={u} rel="nofollow noopener" target="_blank" className="text-accent underline">
            {u.replace(/^https?:\/\//, "")}
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * A rough range around the estimated score, wider when the sample covers less of the site.
 * It's a reading aid, not a statistical interval: the score itself is an AI estimate.
 */
function scoreRange(score: number, c: Coverage) {
  const share = (c.share ?? 0) / 100;
  const margin = share >= 0.8 ? 5 : share >= 0.4 ? 10 : 15;
  return { low: Math.max(0, score - margin), high: Math.min(100, score + margin) };
}

type Coverage = ReturnType<typeof coverage>;
/** Without an email: the first 2 of the top 3 issues and half the signal rows (2 ratings + the traffic row). */
const FREE_ISSUES = 2;
const FREE_SIGNALS = 2;
const fmt = (x: number) => x.toLocaleString("en-US");

/** "all 13 pages of your site" or "your site's single page", for a site checked in full. */
function wholeSite(total: number) {
  return total === 1 ? "your site's single page" : `all ${fmt(total)} pages of your site`;
}

const CHECK = (
  <svg aria-hidden viewBox="0 0 16 16" className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="m3.5 8.5 3 3 6-7" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const DOT = <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-stone-400/60" />;

/**
 * Right under the score: the main action of the page. What this Quick Check saw next to what the
 * Deep Report adds, and the checkout button itself (or a link to it when the buyer must pick a size).
 */
function DeepNextStep({
  sampled,
  c,
  deepPages,
  action,
  reassurance,
}: {
  sampled: number;
  c: Coverage;
  deepPages: number;
  action: React.ReactNode;
  reassurance: React.ReactNode;
}) {
  const total = c.total;
  const deepCovers =
    total === 1
      ? "Your single page reviewed in depth"
      : `${total !== null && total <= deepPages ? `All ${fmt(total)} pages` : `Up to ${fmt(deepPages)} pages`} reviewed one by one`;
  return (
    <section
      id="next-step"
      className="sl-fade-up mt-10 scroll-mt-8 rounded-2xl border border-line bg-surface p-6 shadow-sm [animation-delay:200ms] sm:p-8 print:hidden"
    >
      <p className="text-xs font-semibold uppercase tracking-wide text-accent">Recommended next step</p>
      <h2 className="mt-2 text-2xl font-semibold tracking-tight">
        {c.complete ? "Find the pages losing traffic" : "Know exactly which pages to fix"}
      </h2>
      <p className="mt-2 max-w-2xl leading-relaxed text-muted">
        {c.complete
          ? "This Quick Check saw your whole site, but not your traffic. The Deep Report adds your Search Console data and turns it into a prioritized action plan."
          : `This Quick Check is an estimate from ${sampled} ${pagesWord(sampled)}. The Deep Report checks the rest of your site, uses your Search Console data, and tells you what to fix first.`}
      </p>
      <p className="mt-3 max-w-2xl border-l-2 border-accent pl-3 text-sm leading-relaxed">
        <span className="font-semibold">Not this preview with more pages added.</span> The Deep Report is a separate,
        far longer audit, written from scratch by our most thorough AI model after reading each page one by one, and it
        ends with a step-by-step action plan.
      </p>
      <div className="mt-6 grid grid-cols-1 gap-6 border-t border-line pt-6 text-sm sm:grid-cols-2 sm:gap-10">
        <div>
          <p className="font-medium text-muted">This Quick Check</p>
          <ul className="mt-3 space-y-2.5 text-muted">
            <li className="flex gap-3">
              {DOT}
              {c.complete && total !== null
                ? `${wholeSite(total).replace(/^./, (x) => x.toUpperCase())} checked`
                : `${sampled} ${pagesWord(sampled)} sampled, the rest extrapolated`}
            </li>
            <li className="flex gap-3">{DOT}Search Console not used in the score</li>
            <li className="flex gap-3">{DOT}Issues described, pages not listed</li>
          </ul>
        </div>
        <div>
          <p className="font-semibold">Deep Report</p>
          <ul className="mt-3 space-y-2.5">
            <li className="flex gap-3">{CHECK}{deepCovers}</li>
            <li className="flex gap-3">{CHECK}Search Console built into the score</li>
            <li className="flex gap-3">
              {CHECK}
              {c.complete ? "Pages losing clicks since the spam update, ranked" : "The exact pages to fix, in order"}
            </li>
          </ul>
        </div>
      </div>
      <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-6">
        <div className="w-full sm:w-72 sm:shrink-0">{action}</div>
        <div className="text-xs leading-relaxed text-muted sm:pt-3.5">{reassurance}</div>
      </div>
    </section>
  );
}

/**
 * What the Deep Report adds to a signal: the affected pages across the whole site. The blurred
 * figure is a stand-in, never a real count.
 */
/** Quick Check: what the domain was about in the Internet Archive, and why the Deep Report matters if it changed. */
function DomainPast({ verdict, note, years }: { verdict: string; note: string; years: number[] }) {
  const changed = verdict === "different_topic" || verdict === "lapsed";
  const since = years.length ? ` · archived since ${years[0]}` : "";
  return (
    <section
      className={`sl-fade-up mt-6 rounded-2xl border p-5 sm:p-6 ${changed ? "border-amber-500/40 bg-amber-500/5" : "border-line bg-surface"}`}
    >
      <p className="text-sm font-semibold uppercase tracking-wide text-muted">
        Your domain&apos;s past{since}
      </p>
      <p className="mt-2 leading-relaxed">{note}</p>
      {changed && (
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Google&apos;s expired domain abuse policy targets domains bought for their old reputation and reused for unrelated content.
          The Deep Report checks whether your pages could be read that way, and what to change if so.{" "}
          <a href="#next-step" className="whitespace-nowrap font-semibold text-foreground underline underline-offset-4 print:hidden">
            See the Deep Report
          </a>
        </p>
      )}
    </section>
  );
}

function SiteWidePages({ total }: { total: number | null }) {
  // A believable stand-in, never more pages than the site has.
  const shown = total ? Math.min(24, Math.max(1, Math.round(total * 0.3))) : 24;
  return (
    <a
      href="#deep-report"
      className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-dashed border-line px-3 py-2 text-sm hover:border-accent print:hidden"
    >
      <span className="min-w-0 text-muted">
        Affected pages{" "}
        <span aria-hidden className="select-none whitespace-nowrap font-semibold text-foreground blur-[4px]">
          {shown} of {total ? fmt(total) : "500"}
        </span>
      </span>
      <span className="shrink-0 font-semibold text-accent">
        Deep Report →
      </span>
    </a>
  );
}

/**
 * Shown when the form served an earlier result instead of running a new check (the free Quick Check
 * runs once per site): say it plainly on top, then point to the next step. Once the site has a Deep
 * Report, that step is Monitoring. Public copy rule: never state how often Monitoring re-checks a
 * site, and never promise a result.
 */
function AlreadyChecked({
  domain,
  date,
  deepPages,
  monitoring,
}: {
  domain: string;
  date: string;
  deepPages: number;
  monitoring: boolean;
}) {
  return (
    <section className="sl-fade-up mt-6 flex flex-col gap-4 rounded-2xl border border-accent/40 bg-accent/5 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6 print:hidden">
      <div className="min-w-0">
        <p className="font-semibold">You&apos;ve already run a Quick Check on {domain}.</p>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          The free Quick Check runs once per site per year, so here is that result again{date ? `, from ${date}` : ""}.{" "}
          {monitoring
            ? `${domain} already has a Deep Report. Monitoring turns its action plan into a dashboard you tick off, re-checks your fixes and runs new analyses of your site, including when Google rolls out an update.`
            : `To go further, the Deep Report reviews up to ${fmt(deepPages)} pages one by one and uses your Search Console.`}
        </p>
      </div>
      <a
        href={monitoring ? "/monitoring" : "#next-step"}
        className="inline-flex shrink-0 items-center justify-center rounded-xl bg-accent px-5 py-2.5 font-semibold text-white transition hover:bg-accent-strong"
      >
        {monitoring ? "See Monitoring →" : "See the Deep Report ↓"}
      </a>
    </section>
  );
}

/**
 * Partial checks lead with this instead of the score gauge: how many pages were checked, as a
 * share of the site. A score from a small sample must not read as a verdict on the whole site.
 */
function CoverageMeter({ sampled, c }: { sampled: number; c: Coverage }) {
  const R = 52;
  const circ = 2 * Math.PI * R;
  const share = c.share ?? 0;
  return (
    <div className="relative mx-auto size-32 sm:size-40">
      <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden>
        <circle cx="60" cy="60" r={R} fill="none" stroke="var(--line)" strokeWidth="9" />
        {c.share !== null && (
          <circle
            cx="60"
            cy="60"
            r={R}
            fill="none"
            stroke="#f59e0b"
            strokeWidth="9"
            strokeLinecap="round"
            strokeDasharray={`${(circ * share) / 100} ${circ}`}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-4xl font-semibold tabular-nums sm:text-5xl">{sampled}</span>
        <span className="mt-1 text-xs text-muted">{c.total !== null ? `of ${fmt(c.total)} pages` : pagesWord(sampled)}</span>
      </div>
    </div>
  );
}

/** In place of the score when too little of the site was checked to rate it. */
function UnknownRing() {
  return (
    <div className="relative mx-auto size-32 sm:size-40">
      <svg viewBox="0 0 120 120" className="size-full" aria-hidden>
        <circle cx="60" cy="60" r="52" fill="none" stroke="var(--line)" strokeWidth="9" strokeDasharray="6 7" />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="text-5xl font-semibold text-muted" aria-label="No score: too few pages checked">
          ?
        </span>
      </div>
    </div>
  );
}

/** Next to the score: how much of the site the estimate is based on. */
function CoverageNote({ sampled, c, lowScore }: { sampled: number; c: Coverage; lowScore: boolean }) {
  if (c.complete && c.total !== null) return <WholeSiteNote total={c.total} />;
  return (
    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-amber-900 dark:text-amber-200">
      <div className="flex items-start gap-3">
        <svg aria-hidden viewBox="0 0 20 20" className="mt-0.5 size-5 shrink-0 fill-amber-500">
          <path d="M8.26 2.9a2 2 0 0 1 3.48 0l6.3 11.2A2 2 0 0 1 16.3 17H3.7a2 2 0 0 1-1.74-2.9ZM10 7a1 1 0 0 0-1 1v3a1 1 0 1 0 2 0V8a1 1 0 0 0-1-1Zm0 8a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 0 0 0 2.2Z" />
        </svg>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">
            {c.total
              ? `Based on ${sampled} of ${fmt(c.total)} pages (${c.percent} of your site)`
              : `Based on ${sampled} ${pagesWord(sampled)} only`}
          </p>
          {c.share !== null && (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-amber-500/20" aria-hidden>
              <div className="h-full rounded-full bg-amber-500" style={{ width: `${c.share}%` }} />
            </div>
          )}
          <p className="mt-2 text-sm text-amber-900/80 dark:text-amber-200/80">
            {c.total
              ? `The other ${fmt(c.unseen)} ${c.unseen === 1 ? "page wasn't" : "pages weren't"} checked, including any that are losing traffic.`
              : "We found no sitemap, so we can't tell how much of your site that is. Pages losing traffic weren't checked."}{" "}
            <a href="#deep-report" className="font-semibold underline underline-offset-4 print:hidden">
              Check every page
            </a>
          </p>
          {lowScore && (
            <p className="mt-2 text-sm text-amber-900/80 dark:text-amber-200/80">
              Lost traffic after an update anyway? The cause can sit in pages this sample didn&apos;t include, or come from a
              core update rather than spam. Only your Search Console data can tell.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** Small and one-page sites: the Quick Check saw everything, so no coverage warning. */
function WholeSiteNote({ total }: { total: number }) {
  return (
    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-emerald-900 dark:text-emerald-200">
      <div className="flex items-start gap-3">
        <svg aria-hidden viewBox="0 0 20 20" className="mt-0.5 size-5 shrink-0 fill-emerald-500">
          <path d="M10 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16Zm3.7 5.3a1 1 0 0 0-1.4 0L9 10.6 7.7 9.3a1 1 0 0 0-1.4 1.4l2 2a1 1 0 0 0 1.4 0l4-4a1 1 0 0 0 0-1.4Z" />
        </svg>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">
            {total === 1 ? "Your site has a single page, and we checked it" : `All ${fmt(total)} pages checked (100% of your site)`}
          </p>
          <p className="mt-2 text-sm text-emerald-900/80 dark:text-emerald-200/80">
            {total === 1
              ? "Nothing was extrapolated: this score is about your whole site."
              : "We found these pages on your site and checked every one: nothing was extrapolated."}{" "}
            It doesn&apos;t use your Search Console traffic yet.
          </p>
        </div>
      </div>
    </div>
  );
}

export default function ReportPage({ params, searchParams }: PageProps<"/report/[id]">) {
  return (
    <Suspense
      fallback={<main className="mx-auto w-full max-w-4xl flex-1 px-4 py-12 text-muted sm:px-6">Loading report…</main>}
    >
      <Report params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Report({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const check = await getCheck(id);
  if (!check) notFound();
  const gsc = await getQuickImport(typeof query.g === "string" ? query.g : undefined, id);
  const gscResult = typeof query.gsc === "string" ? query.gsc : undefined;
  // The Quick Check already counted the sitemap: price the Deep Report for this site's size.
  const sitemapCount = check.metrics.sitemapUrlCount;
  const tier = tierFor(sitemapCount);
  const pricing = await deepPricingNow(tier);
  // Bigger sites pick their size in the checkout box (the one that fits pre-selected): the card shows
  // the entry price, "from $19", and names the recommended size next to it.
  const fromPricing = tier === "small" ? pricing : await deepPricingNow("small");
  const recommendedPrice = formatUsd(pricing.cents);
  const deepPrice = tier === "small" && sitemapCount ? recommendedPrice : `from ${formatUsd(fromPricing.cents)}`;
  const deepCta = !deepReportEnabled()
    ? "Join the Deep Report waitlist"
    : pricing.promo
      ? `Get the Deep Report (${deepPrice}, ${pricing.promo.label} -${pricing.promo.percentOff}%)`
      : `Get the Deep Report (${deepPrice})`;
  /** "Recommended for your 1,201 pages: up to 2,500 pages, $59." Only when there's a size to choose. */
  // Same count as the rest of the page (pages found, not only the sitemap), so the two never disagree.
  const sizePages = sitemapCount ? Math.max(sitemapCount + 1, coverage(check.pagesAnalyzed, check.metrics).total ?? 0) : null;
  const recommendedLine =
    tier !== "small" && sizePages !== null
      ? `Recommended for your ${fmt(sizePages)} pages: up to ${fmt(tierMaxPages(tier))} pages, ${recommendedPrice}.`
      : null;
  const a = check.analysis;
  const sampled = check.pagesAnalyzed;
  const c = coverage(sampled, check.metrics);
  const whole = c.complete && c.total !== null ? wholeSite(c.total) : null;
  const range = scoreRange(a?.riskScore ?? 0, c);
  const unlocked =
    (await cookies()).has(unlockCookie(id)) || validUnlockToken(id, typeof query.u === "string" ? query.u : undefined);
  const benchmark = a ? await benchmarkFor(a.riskScore, a.scoreVersion) : null;
  const flagged = a ? a.signals.filter((s) => s.level === "moderate" || s.level === "high").length : 0;
  const head = quickHeadline(sampled, c, flagged);
  const date = check.createdAt?.toDate?.().toLocaleDateString("en-US", { dateStyle: "medium" }) ?? "";
  // ?again=1: the form asked for a new check and got this earlier one back (the free check runs once per site per year).
  const again = query.again === "1";
  const monitoringNext = again && monitoringEnabled() && (await hasDeepReport(check.domain));
  /** Search Console sits right under the score, merged with the traffic-drop question. */
  const gscOn = !!gsc || gscEnabled();
  // Signals, most serious first: the free preview shows the top half.
  const signals = a ? [...a.signals].sort((x, y) => (y.level === "unknown" ? -1 : y.score) - (x.level === "unknown" ? -1 : x.score)) : [];
  const lockedSignals = unlocked ? 0 : Math.max(0, signals.length - FREE_SIGNALS);
  const lockedIssues = unlocked || !a ? 0 : Math.max(0, a.topIssues.length - FREE_ISSUES);
  const hitQuestion = (
    <HitQuestion
      kind="check"
      bare={gscOn}
      id={id}
      replies={{
        yes: (
          <>
            <span className="font-semibold text-foreground">
              {head.showScore ? "Then don't go by this score." : "Then look at your traffic, not this sample."}
            </span>{" "}
            {head.scoreIsVerdict
              ? "This check saw your pages, not your traffic."
              : `This check saw ${sampled} ${pagesWord(sampled)}, and the pages that lost traffic may not be among them.`}{" "}
            The Deep Report connects your Search Console, finds the pages that lost clicks and when, and reviews them
            first.{" "}
            <a href="#deep-report" className="whitespace-nowrap font-semibold text-accent">
              Find the pages that lost traffic →
            </a>
          </>
        ),
        unsure: (
          <>
            Your Search Console can tell.{" "}
            {gsc
              ? "Your clicks around each Google update are just below, or let the "
              : gscOn
                ? "Connect it below for free (read-only) to see your clicks around each Google update, or let the "
                : "Let the "}
            <a href="#deep-report" className="font-semibold text-foreground underline underline-offset-4">
              Deep Report
            </a>{" "}
            do it for you.
          </>
        ),
        no: "Good. Google runs several spam updates a year: keep an eye on your Search Console after the next one.",
      }}
    />
  );

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-12 sm:px-6">
      <p className="text-sm text-muted">
        Quick Check ·{" "}
        {whole
          ? `${c.total === 1 ? "1 page" : `all ${fmt(c.total!)} pages`} checked`
          : `${sampled}${c.total ? ` of ${fmt(c.total)}` : ""} ${pagesWord(c.total ?? sampled)} sampled${c.percent ? ` (${c.percent})` : ""}`}{" "}
        · {date}
      </p>
      <h1 className="mt-2 break-words text-3xl font-semibold tracking-tight sm:text-4xl">{check.domain}</h1>
      {again && a && !check.robotsBlocked && (
        <AlreadyChecked domain={check.domain} date={date} deepPages={tierMaxPages(tier)} monitoring={monitoringNext} />
      )}

      {check.robotsBlocked || !a ? (
        <p className="mt-8 rounded-2xl border border-line bg-surface p-6 text-muted">
          Your robots.txt blocks crawlers from your homepage, so we couldn&apos;t analyze the site. Allow
          SpamlyzeBot (or all crawlers) and run the check again.
        </p>
      ) : (
        <>
          {head.scoreIsVerdict ? (
            <section className="sl-fade-up mt-8 flex flex-col gap-8 rounded-2xl border border-line bg-surface p-6 sm:flex-row sm:items-center sm:p-8">
              <div className="shrink-0 text-center sm:w-40">
                <ScoreGauge score={a.riskScore} level={a.riskLevel} />
                <p className="-mt-3 text-sm text-muted">estimated risk</p>
                <p className="mt-1 text-xs tabular-nums text-muted">
                  rough range {range.low}–{range.high}
                </p>
                <div className="mt-2">
                  <LevelBadge level={a.riskLevel} />
                </div>
              </div>
              <div className="sl-fade-up min-w-0 flex-1 [animation-delay:300ms]">
                {benchmark && (
                  <div className="mb-4">
                    <RiskRank benchmark={benchmark} score={a.riskScore} />
                  </div>
                )}
                <p className="leading-relaxed">{humanize(a.summary)}</p>
                <ScoreReason analysis={a} />
                <div className="mt-5">
                  <CoverageNote sampled={sampled} c={c} lowScore={a.riskScore < 30} />
                </div>
              </div>
            </section>
          ) : (
            <section className="sl-fade-up mt-8 flex flex-col gap-8 rounded-2xl border border-line bg-surface p-6 md:flex-row md:items-start md:p-8">
              <div className="flex shrink-0 justify-center gap-4 sm:gap-6">
                <div className="w-32 text-center sm:w-40">
                  <CoverageMeter sampled={sampled} c={c} />
                  <p className="mt-1 text-sm text-muted">pages checked</p>
                  {c.percent !== null && (
                    <p className="mt-1 text-xs font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                      {c.percent} of your site
                    </p>
                  )}
                </div>
                <div className="w-32 text-center sm:w-40">
                  {head.showScore ? (
                    <>
                      <ScoreGauge score={a.riskScore} level={head.scoreWarning ? "uncertain" : a.riskLevel} small />
                      <p className="mt-1 text-sm text-muted">sample score</p>
                      <p className="mt-1 text-xs tabular-nums text-muted">
                        rough range {range.low}–{range.high}
                      </p>
                      <div className="mt-2">
                        {head.scoreWarning ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-200">
                            ⚠ May be wrong
                          </span>
                        ) : (
                          <LevelBadge level={a.riskLevel} />
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <UnknownRing />
                      <p className="mt-1 text-sm text-muted">site risk</p>
                      <p className="mt-1 text-xs text-muted">too few pages to score</p>
                    </>
                  )}
                </div>
              </div>
              <div className="sl-fade-up min-w-0 flex-1 [animation-delay:300ms]">
                <p className="text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                  {head.showScore ? "Partial check" : "Too little checked to conclude"}
                </p>
                <h2 className="mt-1 text-2xl font-semibold leading-snug tracking-tight">{head.title}</h2>
                <p className="mt-2 font-medium text-amber-800 dark:text-amber-200">
                  {head.detail}{" "}
                  {head.showScore && (
                    <a href="#deep-report" className="whitespace-nowrap font-semibold underline underline-offset-4 print:hidden">
                      Check every page
                    </a>
                  )}
                </p>
                {head.scoreWarning && (
                  <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
                    <span aria-hidden>⚠</span>
                    <p>
                      <span className="font-semibold">{head.scoreWarning}</span> It rates the {sampled} {pagesWord(sampled)} we saw.
                      A problem repeated on pages we didn&apos;t see wouldn&apos;t show in it.
                    </p>
                  </div>
                )}
                {head.showScore ? (
                  <>
                    <p className="mt-4 leading-relaxed">{humanize(a.summary)}</p>
                    <ScoreReason analysis={a} />
                    {!head.scoreWarning && (
                      <p className="mt-3 text-sm leading-relaxed text-muted">
                        {flagged > 0
                          ? `The sample score rates the ${sampled} ${pagesWord(sampled)} we saw, not your whole site.`
                          : "A low sample score only means these pages look clean. It isn't a verdict on your whole site."}
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <div className="mt-5 rounded-xl border border-line p-4">
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                        What the {sampled} {pagesWord(sampled)} showed
                      </p>
                      <p className="mt-2 leading-relaxed">{humanize(a.summary)}</p>
                      <p className="mt-3 text-sm tabular-nums text-muted">
                        Sample score: {a.riskScore}/100, from these {sampled} {pagesWord(sampled)} only.
                      </p>
                    </div>
                    <a
                      href="#deep-report"
                      className="mt-5 inline-flex items-center justify-center text-center rounded-xl bg-accent px-5 py-2.5 font-semibold text-white transition hover:bg-accent-strong print:hidden"
                    >
                      {/* The Deep Report has a page limit: never promise more than it reviews. */}
                      {(c.total ?? 0) <= tierMaxPages(tier)
                        ? `Check the other ${fmt(c.unseen)} pages`
                        : `Check up to ${fmt(tierMaxPages(tier))} pages`}
                    </a>
                  </>
                )}
              </div>
            </section>
          )}
          <div className="sl-fade-up mt-6 [animation-delay:150ms]">
            {gscOn ? (
              <GscSection
                connectHref={`/api/gsc/connect?check=${id}`}
                gsc={gsc}
                result={gscResult}
                enabled={gscEnabled()}
                question={hitQuestion}
                pitch="Check it with your own data: connect Search Console and see whether your clicks fell when each spam or core update rolled out."
                note={
                  gsc ? (
                    <>
                      <span className="font-semibold text-foreground">Your Search Console data isn&apos;t used in this score.</span>{" "}
                      It&apos;s shown below for information. The Deep Report crawls the pages that lost clicks and builds them
                      into the score and the action plan.
                    </>
                  ) : (
                    "Shown for information: it doesn't change this Quick Check score."
                  )
                }
                upsell={
                  <>
                    <p className="mt-2 text-muted">
                      The Deep Report lists them one by one with their clicks before and after, reviews up to 2,500 pages
                      and gives you a prioritized action plan.
                    </p>
                    <a
                      href="#deep-report"
                      className="mt-4 inline-flex items-center justify-center rounded-full bg-accent px-5 py-2.5 font-semibold text-white"
                    >
                      {deepCta}
                    </a>
                  </>
                }
              />
            ) : (
              hitQuestion
            )}
          </div>
          {a.domainHistory && a.domainHistory.verdict !== "no_history" && a.domainHistory.note && (
            <DomainPast verdict={a.domainHistory.verdict} note={a.domainHistory.note} years={check.domainHistory?.status === "found" ? check.domainHistory.years : []} />
          )}
          <DeepNextStep
            sampled={sampled}
            c={c}
            deepPages={tierMaxPages(tier)}
            action={
              deepReportEnabled() ? (
                <DeepCheckout url={check.url} price={deepPrice} expectedCents={sitemapCount && tier === "small" ? pricing.cents : undefined} />
              ) : (
                <a
                  href="#deep-report"
                  className="flex h-12 w-full items-center justify-center rounded-xl bg-accent px-6 font-semibold text-white transition hover:bg-accent-strong"
                >
                  {deepReportEnabled() ? `Get the Deep Report · ${deepPrice}` : "Join the Deep Report waitlist"}
                </a>
              )
            }
            reassurance={
              deepReportEnabled() ? (
                <>
                  {pricing.promo && (
                    <span className="mr-2 inline-block rounded-full bg-accent/10 px-2 py-0.5 font-semibold text-accent">
                      {pricing.promo.label} −{pricing.promo.percentOff}%
                    </span>
                  )}
                  {recommendedLine && (
                    <>
                      <span className="font-semibold text-foreground">{recommendedLine}</span> Smaller sizes cost less:
                      you choose before paying.{" "}
                    </>
                  )}
                  One-time payment, no subscription. Right after payment, connect Search Console (read-only) before
                  the report starts: it&apos;s what shows whether you were actually hit. Automatic refund if the report
                  can&apos;t be produced.
                </>
              ) : (
                "We'll email you once, the day it opens."
              )
            }
          />

          <section className="mt-16 sm:mt-20">
            <h2 className="text-2xl font-semibold tracking-tight">Top 3 things to fix</h2>
            <p className="mt-2 text-sm text-muted">
              {whole ? `Based on ${whole}.` : `Based on the ${sampled} sampled ${pagesWord(sampled)} only.`}
            </p>
            <div className="mt-6 rounded-2xl border border-line bg-surface p-6 sm:p-8">
              <ol className="divide-y divide-line">
                {a.topIssues.map((t, i) => (
                  <li
                    key={t.title}
                    className="sl-fade-up flex gap-4 py-6 first:pt-0 last:pb-0"
                    style={{ animationDelay: `${500 + i * 120}ms` }}
                  >
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-line text-sm font-semibold tabular-nums text-muted">
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1 pt-0.5">
                      <h3 className="font-semibold leading-snug">{humanize(t.title)}</h3>
                      {unlocked || i < FREE_ISSUES ? (
                        <>
                          <p className="mt-2 leading-relaxed text-muted">{humanize(t.why)}</p>
                          <p className="mt-3 leading-relaxed">
                            <span className="font-semibold">Fix: </span>
                            {humanize(t.fix)}
                          </p>
                          <UrlList urls={t.exampleUrls} />
                        </>
                      ) : (
                        <LockedLines />
                      )}
                    </div>
                  </li>
                ))}
              </ol>
              <ReportEmailForm
                checkId={id}
                unlocked={unlocked}
                lockedIssues={lockedIssues}
                lockedSignals={lockedSignals}
                flagged={flagged}
              />
            </div>
            <p className="mt-5 text-sm leading-relaxed text-muted">
              {whole
                ? `These come from ${whole}, but not from your traffic. The Deep Report adds your Search Console data and turns these fixes into a prioritized plan.`
                : `${
                    c.unseen > 0
                      ? `These come from ${sampled} ${pagesWord(sampled)}. The other ${fmt(c.unseen)} ${c.unseen === 1 ? "page wasn't" : "pages weren't"} checked.`
                      : `These come from a sample of ${sampled} ${pagesWord(sampled)}.`
                  } The Deep Report lists the exact pages to fix, in order.`}{" "}
              <a href="#deep-report" className="whitespace-nowrap font-semibold text-foreground hover:text-accent print:hidden">
                {whole ? "Add your traffic data →" : "Check every page →"}
              </a>
            </p>
          </section>

          <section className="mt-16 sm:mt-20">
            <h2 className="text-2xl font-semibold tracking-tight">Spam signals</h2>
            <p className="mt-2 text-sm text-muted">
              We rated your site on the 5 signals Google&apos;s spam updates target
              {flagged > 0 ? `: ${flagged} ${flagged === 1 ? "needs" : "need"} attention` : ""}.
              {lockedSignals > 0 && (
                <>
                  {" "}
                  The other {lockedSignals} ratings come with the{" "}
                  <a href="#unlock" className="text-foreground underline decoration-line underline-offset-4 hover:decoration-foreground">
                    free detailed Quick Check
                  </a>
                  .
                </>
              )}
            </p>
            <ul className="mt-6 divide-y divide-line rounded-2xl border border-line bg-surface">
              {signals.map((s, i) => {
                const open = unlocked || i < FREE_SIGNALS;
                return (
                <li key={s.id} className="sl-fade-up px-6 py-5 sm:px-8 sm:py-6" style={{ animationDelay: `${900 + i * 90}ms` }}>
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="font-semibold">{SIGNAL_LABELS[s.id] ?? s.id}</h3>
                    {open ? (
                      <span className="flex shrink-0 items-center gap-3">
                        {a.scoreVersion && s.level !== "unknown" && <span className="text-sm tabular-nums text-muted">{s.score}/100</span>}
                        <LevelBadge level={s.level} />
                      </span>
                    ) : (
                      <LockedBadge />
                    )}
                  </div>
                  {SIGNAL_HELP[s.id] && <p className="mt-1 text-sm leading-relaxed text-muted">{SIGNAL_HELP[s.id]}</p>}
                  {open ? (
                    <>
                      <h4 className="mt-4 text-sm font-semibold">What we found</h4>
                      <p className="mt-1 text-sm leading-relaxed text-muted">{humanize(s.finding)}</p>
                      <UrlList urls={s.exampleUrls} />
                      <SiteWidePages total={c.total} />
                    </>
                  ) : (
                    <LockedLines lines={1} />
                  )}
                </li>
                );
              })}
              <li className="px-6 py-5 sm:px-8 sm:py-6">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-semibold">Traffic drops around updates</h3>
                  <LevelBadge level="unknown" />
                </div>
                <p className="mt-2 text-sm leading-relaxed text-muted">
                  {gsc ? (
                    <>
                      See your{" "}
                      <a href="#search-console" className="text-foreground underline decoration-line underline-offset-4 hover:decoration-foreground">
                        Search Console results
                      </a>{" "}
                      above.
                    </>
                  ) : gscEnabled() ? (
                    <>
                      Needs Search Console.{" "}
                      <a href="#search-console" className="text-foreground underline decoration-line underline-offset-4 hover:decoration-foreground">
                        Connect it for free
                      </a>
                      .
                    </>
                  ) : (
                    "Needs Search Console. Coming soon."
                  )}
                </p>
              </li>
            </ul>
          </section>

        </>
      )}

      <section id="deep-report" className="mt-16 scroll-mt-8 rounded-2xl border border-line bg-surface p-6 shadow-sm sm:mt-20 sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-wide text-accent">Deep Report</p>
        <h2 className="mt-2 text-2xl font-semibold tracking-tight">From an estimate to a diagnosis</h2>
        <p className="mt-2 max-w-2xl leading-relaxed text-muted">
          {whole
            ? `This check looked at ${whole}, without your traffic. The Deep Report reviews ${whole} in depth and gives you a prioritized action plan.`
            : `This check estimated your risk from ${sampled} ${pagesWord(sampled)}. The Deep Report reviews ${
                c.total !== null && c.total <= tierMaxPages(tier)
                  ? `all ${fmt(c.total)} pages of your site`
                  : `up to ${fmt(tierMaxPages(tier))} pages`
              } one by one and gives you a prioritized action plan with the exact pages to fix.`}{" "}
          It&apos;s a separate, in-depth report written from scratch, not an extension of this preview.
        </p>
        <div className="mt-6 max-w-2xl rounded-xl bg-background p-5">
          <p className="font-semibold">Built on your Search Console data</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            The Deep Report connects to Search Console (read-only), finds the pages that lost clicks around each Google
            update, reviews them, and builds that traffic into the score and the action plan. The Quick Check doesn&apos;t.
          </p>
        </div>
        <div className="mt-8 max-w-md">
          {deepReportEnabled() ? (
            <>
              <p className="mb-3 text-sm text-muted">
                {recommendedLine
                  ? `${recommendedLine} You choose the size before paying, from ${formatUsd(fromPricing.cents)}.`
                  : whole && c.total !== null
                    ? `Your site has ${fmt(c.total)} ${pagesWord(c.total)}: this price covers up to ${fmt(tierMaxPages(tier))} pages.`
                    : sitemapCount === null
                      ? `We found no sitemap: from ${formatUsd(fromPricing.cents)} for up to ${fmt(tierMaxPages("small"))} pages, or up to ${fmt(LARGE_TIER_MAX_PAGES)} pages if your site is bigger.`
                      : `Your sitemap lists ${sitemapCount.toLocaleString("en-US")} pages: this price covers up to ${fmt(tierMaxPages(tier))} pages.`}
              </p>
              <DeepCheckout
                url={check.url}
                price={sitemapCount ? deepPrice : undefined}
                expectedCents={sitemapCount && tier === "small" ? pricing.cents : undefined}
              />
            </>
          ) : (
            <WaitlistForm source="report" site={check.domain} cta="Notify me at launch" />
          )}
        </div>
      </section>

      {apiEnabled() && (
        <p className="mt-10 text-sm text-muted">
          Checking many sites, or working with an AI assistant? The same checks are available through the{" "}
          <a href="/docs/api" className="underline underline-offset-4 hover:text-foreground">
            Spamlyze API
          </a>{" "}
          and the{" "}
          <a href="/docs/mcp" className="underline underline-offset-4 hover:text-foreground">
            MCP server
          </a>
          .
        </p>
      )}

      <p className="mt-10 text-xs text-muted">
        This is an estimate extrapolated from a small sample of public pages. It is not a guarantee, and Spamlyze is not
        affiliated with Google.
      </p>
    </main>
  );
}
