import type { Metadata } from "next";
import { Suspense } from "react";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ReferralCard } from "@/components/referral-card";
import { friendPercentOff, referralsEnabled } from "@/lib/referrals/config";
import { DeepRunner } from "@/components/deep-runner";
import { DeepGscPitch } from "@/components/deep-gsc-pitch";
import { GscSection } from "@/components/gsc-section";
import { dropSentence, fell, TrafficDropSection } from "@/components/traffic-drop-view";
import { stillDown } from "@/lib/traffic-drop/analyze";
import { SearchSignalsSection } from "@/components/search-signals";
import { Badge, Chevron, ExamplePages, FlaggedLink, Label, PRIORITY_LABELS } from "@/components/deep-report-parts";
import { ExpandAll, OpenDetailsOnPrint } from "@/components/deep-details";
import { PagesToReview } from "@/components/deep-pages";
import { humanize, SIGNAL_HELP, SIGNAL_LABELS } from "@/lib/check/labels";
import { actionId } from "@/lib/deep/actions";
import { DeepGscCarry } from "@/components/deep-gsc-carry";
import { CARRY_COOKIE, carryMark, readCarry } from "@/lib/gsc/carry";
import { gscEnabled } from "@/lib/gsc/oauth";
import { PrintButton } from "@/components/print-button";
import { PurchaseTracker } from "@/components/purchase-tracker";
import { deepPricing } from "@/lib/pricing";
import { ScoreReason } from "@/components/score-reason";
import { ScoreGauge } from "@/components/score-gauge";
import { confirmPayment, getDeepPages, getDeepReport, isDeepId } from "@/lib/deep/job";
import { publicStatus } from "@/lib/deep/status";
import { reviewOf } from "@/lib/deep/review";
import type { DeepReport } from "@/lib/deep/types";
import { canViewDeep, maskEmail, privateModeAvailable } from "@/lib/deep/access";
import { DeepPrivacyToggle, DeepPrivateGate } from "@/components/deep-privacy";
import { HitQuestion } from "@/components/hit-question";
import { MonitoringUpsellCard } from "@/components/monitoring-upsell";
import { monitoringUpsellFor } from "@/lib/monitoring/upsell";
import { partialReview } from "@/lib/deep/partial";
import { compareSignals, priorQuickCheck, type ComparableSignal, type PriorQuickCheck } from "@/lib/deep/quick-compare";

export const metadata: Metadata = {
  title: "Deep Report",
  robots: { index: false, follow: false },
};

export default function DeepReportPage({ params, searchParams }: PageProps<"/deep/[id]">) {
  return (
    <Suspense
      fallback={<main className="mx-auto w-full max-w-4xl flex-1 px-4 py-12 text-muted sm:px-6">Loading report…</main>}
    >
      <DeepView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function DeepView({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Firestore and Stripe clients use random ids: render at request time only.
  await connection();
  const query = await searchParams;
  const sessionId = query.session_id;
  const gscResult = typeof query.gsc === "string" ? query.gsc : undefined;
  const { id } = await params;
  if (!isDeepId(id)) notFound();
  let report = await getDeepReport(id);
  if (!report) notFound();

  if (report.status === "awaiting_payment" && typeof sessionId === "string" && sessionId.startsWith("cs_")) {
    try {
      if (await confirmPayment(id, sessionId)) report = (await getDeepReport(id))!;
    } catch (err) {
      console.error("deep: payment confirmation failed", err instanceof Error ? err.message : err);
    }
  }

  if (!(await canViewDeep(id, report))) {
    return (
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-12 sm:px-6">
        <DeepPrivateGate id={id} masked={maskEmail(report.email ?? "")} expired={query.access === "expired"} />
      </main>
    );
  }

  // Search Console was connected on the traffic drop checker before paying, in this browser: no second time.
  const waitingToken = report.status === "waiting_for_search_console" && report.gscCarry && !gscResult ? readCarry((await cookies()).get(CARRY_COOKIE)?.value) : null;
  const carried = waitingToken !== null && report.gscCarry === carryMark(waitingToken);
  const finishedOn =
    report.status === "done" ? report.finishedAt?.toDate?.().toLocaleDateString("en-US", { dateStyle: "medium" }) : undefined;
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm text-muted">
            Deep Report
            {finishedOn ? ` · ${finishedOn}` : report.maxPages ? ` · up to ${report.maxPages} pages` : ""}
          </p>
          <h1 className="mt-1 break-words text-3xl font-semibold tracking-tight sm:text-4xl">{report.domain}</h1>
        </div>
        {report.status === "done" && (
          <div className="flex flex-wrap items-center gap-2">
            {privateModeAvailable(report) && (
              <DeepPrivacyToggle id={id} isPrivate={Boolean(report.private)} masked={maskEmail(report.email!)} />
            )}
            {report.analysis && <PrintButton />}
          </div>
        )}
      </div>
      {report.status !== "awaiting_payment" && typeof sessionId === "string" && (
        <PurchaseTracker id={id} value={(report.priceCents ?? deepPricing().cents) / 100} />
      )}
      <div className={report.status === "done" ? "mt-3" : "mt-8"}>
        {report.status === "awaiting_payment" ? (
          <div className="rounded-3xl border border-line bg-surface p-6 sm:p-8">
            <h2 className="text-xl font-semibold">Waiting for payment confirmation</h2>
            <p className="mt-2 text-muted">
              If you just paid, refresh this page in a few seconds. If it stays here, write to{" "}
              <a className="text-accent underline" href="mailto:hello@spamlyze.com">
                hello@spamlyze.com
              </a>{" "}
              with this page&apos;s address.
            </p>
          </div>
        ) : carried ? (
          <DeepGscCarry id={id} />
        ) : report.status === "waiting_for_search_console" && report.source !== "api" ? (
          // Just paid on the site: Search Console first, or start without it (on its own at the deadline).
          <DeepGscPitch id={id} stage="before" result={gscResult} startsAt={report.gscWait?.until ?? 0} />
        ) : report.status === "waiting_for_search_console" ? (
          <DeepGscPitch
            id={id}
            stage="waiting"
            result={gscResult}
            until={
              report.gscWait
                ? `${new Date(report.gscWait.until).toLocaleString("en-US", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" })} UTC`
                : undefined
            }
          />
        ) : report.status === "done" ? (
          <FinishedReport id={id} report={report} gscResult={gscResult} />
        ) : (
          <>
            {report.status === "running" && <GscWhileRunning id={id} report={report} result={gscResult} />}
            {/* API reports: the integrator already sent its own answers, and the server drives the job. */}
            {report.status === "running" && report.source !== "api" && (
              <div className="mb-6">
                <DeepHitQuestion id={id} report={report} />
              </div>
            )}
            <DeepRunner id={id} host={report.domain} initial={publicStatus(report)} serverDriven={report.source === "api"} included={report.source === "monitoring"} />
          </>
        )}
      </div>
    </main>
  );
}

/** "Did your traffic drop after a spam update?" The answer goes to the analysis as context, never into the score. */
function DeepHitQuestion({ id, report, low }: { id: string; report: DeepReport; low?: boolean }) {
  const connect = report.gsc ? null : (
    <>
      {" "}
      <a href="#search-console" className="font-semibold text-foreground underline underline-offset-4">
        Connect Search Console
      </a>{" "}
      so we can see which pages lost clicks and when.
    </>
  );
  const done = report.status === "done";
  return (
    <HitQuestion
      kind="deep"
      id={id}
      initial={report.hitAnswer}
      replies={{
        yes: done ? (
          low ? (
            <>
              <span className="font-semibold text-foreground">This report found little spam risk, so the drop may have another cause:</span>{" "}
              pages we didn&apos;t review, a core update, a technical issue or competition.
              {connect ?? " Compare your drop with the update dates in the Search Console section below."}
            </>
          ) : (
            <>Start with the action plan below: the pages it lists are the likeliest cause.{connect}</>
          )
        ) : (
          <>Thanks, we&apos;ll take it into account in your report.{connect}</>
        ),
        unsure: <>Your Search Console can tell.{connect ?? " Your clicks around each Google update are in this report."}</>,
        no: "Thanks, noted.",
      }}
    />
  );
}

/** What the owner told us, next to the score: a drop after a spam update with a low score needs another explanation. */
function HitContext({ report, score, reviewed }: { report: DeepReport; score: number; reviewed: number }) {
  if (report.hitAnswer !== "yes") return null;
  const gsc = report.gsc;
  const low = score < 40;
  return (
    <div className="flex gap-3 border-t border-line bg-amber-500/10 px-5 py-4 text-sm leading-relaxed sm:px-6">
      <span aria-hidden className="mt-2 size-2 shrink-0 rounded-full bg-amber-500" />
      <p>
        <span className="font-semibold">
          {low
            ? "You told us your traffic dropped after a spam update, yet the spam risk here is low."
            : "You told us your traffic dropped after a spam update."}
        </span>{" "}
        {gsc?.losers
          ? `Search Console shows the biggest drop after the ${gsc.losers.update}: ${(gsc.lostPages ?? 0).toLocaleString("en-US")} pages lost clicks. ${
              low
                ? "The pages we reviewed mostly look fine, which points to another cause: a core update, a technical issue or competition."
                : "The action plan starts with them."
            }`
          : gsc
            ? gsc.trafficDrop?.kind === "drop"
              ? `${dropSentence(gsc.trafficDrop)}${stillDown(gsc.trafficDrop) ? " See the traffic drop section below." : ""}`
              : "Your Search Console shows no clear drop right after recent Google updates. Compare the date of your drop with the update timeline below: a drop that doesn't match a spam update usually has another cause (core update, technical issue, seasonality)."
            : low
              ? `We reviewed ${reviewed} pages and found little spam risk. The cause may sit in pages we didn't review, or come from a core update rather than spam. Connect Search Console below: we'll find the pages that lost clicks and when.`
              : "Connect Search Console below so the plan starts with the pages that lost clicks."}
      </p>
    </div>
  );
}

/** Offers Search Console while the job runs, so the pages that lost clicks are reviewed first. */
function GscWhileRunning({ id, report, result }: { id: string; report: DeepReport; result?: string }) {
  if (!gscEnabled() && !report.gsc) return null;
  if (report.gsc) {
    const losers = report.gsc.losers;
    return (
      <div id="search-console" className="mb-6 scroll-mt-8 rounded-2xl border border-line bg-surface p-6" role="status">
        <p className="font-semibold">Search Console connected</p>
        <p className="mt-1 text-muted">
          {losers && (report.gsc.lostPages ?? 0) > 0
            ? `${report.gsc.lostPages} pages lost clicks after the ${losers.update}. We review them first and build your action plan around them.`
            : report.gsc.trafficDrop?.kind === "drop" && stillDown(report.gsc.trafficDrop)
              ? "Your clicks fell, but not clearly after a Google update. We review the pages that lost clicks and look for other causes too."
              : "No clear traffic drop after recent Google updates. Your traffic history will be in the report."}
        </p>
      </div>
    );
  }
  return <DeepGscPitch id={id} stage="running" result={result} />;
}

async function FinishedReport({ id, report, gscResult }: { id: string; report: DeepReport; gscResult?: string }) {
  const a = report.analysis;
  // Only while the clicks are still missing: a drop that came back is on the traffic chart.
  const fall = report.gsc?.trafficDrop;
  const drop = fall?.kind === "slow_decline" || (fall?.kind === "drop" && stillDown(fall)) ? fall : null;
  // First for those who came about a drop. For a preventive check, the plan and the spam signals come first.
  const dropFirst = !!drop && (report.fromTrafficDrop === true || report.hitAnswer === "yes");
  const dropLink = { href: "#traffic-drop", label: "Traffic drop" };
  if (report.unchanged) {
    return (
      <p className="rounded-2xl border border-line bg-surface p-6 text-muted">
        We went over {report.domain} again and no page had changed, so the previous report still stands.
      </p>
    );
  }
  if (report.robotsBlocked || !a) {
    return (
      <p className="rounded-2xl border border-line bg-surface p-6 text-muted">
        Your robots.txt blocks crawlers from your homepage, so we couldn&apos;t analyze the site. Allow SpamlyzeBot (or
        all crawlers) and write to hello@spamlyze.com: we&apos;ll run your report again for free.
      </p>
    );
  }
  const [pages, quick] = await Promise.all([
    getDeepPages(id),
    priorQuickCheck(report.domain, report.createdAt?.toDate?.() ?? new Date()).catch(() => null),
  ]);
  const counts = { good: 0, ok: 0, weak: 0, spammy: 0 } as Record<string, number>;
  for (const p of pages) if (p.verdict) counts[p.verdict.quality] = (counts[p.verdict.quality] ?? 0) + 1;
  const { flagged, update, lossNote, flaggedWith, qualityOf, losingReviewed, examples } = reviewOf(report, pages);
  const upsell = monitoringUpsellFor(id, report);
  const partial = partialReview(report, pages.length);
  const signals = [...a.signals].sort((x, y) => (y.level === "unknown" ? -1 : y.score) - (x.level === "unknown" ? -1 : x.score));

  return (
    <>
      <OpenDetailsOnPrint />
      <Coverage report={report} reviewed={pages.length} losingReviewed={losingReviewed} />

      <section className="sl-fade-up mt-6 overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:gap-6 sm:p-6">
          <div className="flex shrink-0 items-center gap-5 sm:block sm:w-40 sm:text-center">
            <div className="sm:mx-auto">
              <ScoreGauge score={a.riskScore} level={a.riskLevel} small />
            </div>
            <div>
              <p className="text-sm text-muted sm:-mt-3">risk score</p>
              <div className="mt-1.5 sm:mt-2">
                <Badge value={a.riskLevel} />
              </div>
            </div>
          </div>
          <div>
            <p className="leading-relaxed">{humanize(a.summary)}</p>
            <ScoreReason analysis={a} />
          </div>
        </div>
        {partial && <PartialReviewNote partial={partial} />}
        <QualityBar counts={counts} total={pages.length} />
        <HitContext report={report} score={a.riskScore} reviewed={Math.max(pages.length, report.pagesAnalyzed ?? 0)} />
      </section>

      {!report.hitAnswer && (
        <div className="mt-6">
          <DeepHitQuestion id={id} report={report} low={a.riskScore < 40} />
        </div>
      )}
      {/* Right under the score: the action plan below gets much sharper with real traffic losses. */}
      {!report.gsc && gscEnabled() && <DeepGscPitch id={id} stage="done" result={gscResult} />}

      {drop && !dropFirst && (
        <p className="mt-6 text-sm leading-relaxed text-muted">
          Search Console also shows that your clicks fell {fell(drop.change)}.{" "}
          <a href="#traffic-drop" className="font-medium text-foreground underline underline-offset-4">
            See what could explain it
          </a>
        </p>
      )}

      <nav
        aria-label="Report sections"
        className="sticky top-0 z-10 -mx-4 mt-6 flex overflow-x-auto border-b border-line bg-background/90 px-2 py-2 text-sm backdrop-blur [scrollbar-width:none] sm:mx-0 sm:gap-1 sm:px-0 print:hidden"
      >
        {[
          ...(dropFirst ? [dropLink] : []),
          { href: "#action-plan", label: "Action plan", count: a.actions.length },
          { href: "#signals", label: "Signals", count: a.signals.length },
          ...(drop && !dropFirst ? [dropLink] : []),
          ...(report.gsc ? [{ href: "#search-console", label: "Traffic" }] : []),
          ...(flagged.length ? [{ href: "#pages", label: "Pages", count: flagged.length }] : []),
        ].map((l: { href: string; label: string; count?: number }) => (
          <a key={l.href} href={l.href} className="whitespace-nowrap rounded-full px-2.5 py-1.5 font-medium hover:bg-surface sm:px-3">
            {l.label} {l.count !== undefined && <span className="tabular-nums text-muted">{l.count}</span>}
          </a>
        ))}
      </nav>

      {dropFirst && <TrafficDropSection drop={drop} diagnosis={a.trafficDiagnosis} />}

      <section id="action-plan" className={`${dropFirst ? "mt-12" : "mt-8"} scroll-mt-16`}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="break-after-avoid text-2xl font-semibold tracking-tight">Action plan</h2>
          <ExpandAll target="action-plan" />
        </div>
        <ol className="mt-4 space-y-3">
          {a.actions.map((t, i) => (
            <li key={actionId(t, i)}>
              <details open={i === 0} className="group rounded-2xl border border-line bg-surface">
                <summary className="break-after-avoid flex cursor-pointer list-none items-start gap-3 p-4 sm:gap-4 sm:p-5 [&::-webkit-details-marker]:hidden">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full border border-line text-sm font-semibold tabular-nums">
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1 sm:flex sm:items-start sm:justify-between sm:gap-4">
                    <h3 className="font-semibold leading-snug sm:pt-0.5">{t.title}</h3>
                    <span className="mt-2 flex shrink-0 items-center gap-2 sm:mt-0.5">
                      <Badge value={t.priority} label={PRIORITY_LABELS[t.priority]} />
                      <span className="whitespace-nowrap text-xs text-muted first-letter:uppercase inline-block">{t.effort} effort</span>
                    </span>
                  </span>
                  <Chevron />
                </summary>
                <div className="space-y-6 px-4 pb-5 sm:pb-6 sm:pl-16 sm:pr-6">
                  <div className="break-inside-avoid">
                    <Label>What to do</Label>
                    <ol className="mt-2 list-decimal space-y-2 pl-5 leading-relaxed marker:text-muted">
                      {t.steps.map((s) => (
                        <li key={s} className="pl-1 [overflow-wrap:anywhere]">
                          {s}
                        </li>
                      ))}
                    </ol>
                  </div>
                  <div className="break-inside-avoid">
                    <Label>Why</Label>
                    <p className="mt-2 text-sm leading-relaxed text-muted [overflow-wrap:anywhere]">{humanize(t.why)}</p>
                  </div>
                  <div className="break-inside-avoid">
                    <Label>Pages concerned</Label>
                    <p className="mt-2 text-sm leading-relaxed [overflow-wrap:anywhere]">{t.affectedPattern}</p>
                    {t.affectedUrls.length > 0 && <ExamplePages pages={examples(t.affectedUrls)} lossNote={lossNote} />}
                    <FlaggedLink signal={t.signal} count={flaggedWith(t.signal)} />
                  </div>
                </div>
              </details>
            </li>
          ))}
        </ol>
      </section>

      {upsell && <MonitoringUpsellCard upsell={upsell} domain={report.domain} />}

      <section id="signals" className="mt-12 scroll-mt-16">
        <h2 className="break-after-avoid text-2xl font-semibold tracking-tight">Spam signals</h2>
        {quick && <QuickCheckComparison quick={quick} signals={a.signals} reviewed={pages.length} />}
        <div className="mt-4 divide-y divide-line rounded-2xl border border-line bg-surface">
          {signals.map((s) => (
            <details key={s.id} open={s.level === "high" || s.level === "moderate"} className="group">
              <summary className="break-after-avoid flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 p-4 sm:px-5 [&::-webkit-details-marker]:hidden">
                <h3 className="min-w-0 flex-1 font-semibold">{SIGNAL_LABELS[s.id] ?? s.id}</h3>
                {a.scoreVersion && s.level !== "unknown" && <span className="text-sm tabular-nums text-muted">{s.score}/100</span>}
                <Badge value={s.level} />
                <Chevron />
                {SIGNAL_HELP[s.id] && <p className="w-full text-sm leading-relaxed text-muted">{SIGNAL_HELP[s.id]}</p>}
              </summary>
              <div className="px-4 pb-5 sm:px-5">
                <Label>What we found</Label>
                <p className="mt-2 text-sm leading-relaxed text-muted [overflow-wrap:anywhere]">{humanize(s.finding)}</p>
                {s.exampleUrls.length > 0 && (
                  <div className="mt-4 break-inside-avoid">
                    <Label>Example pages</Label>
                    <ExamplePages pages={examples(s.exampleUrls)} lossNote={lossNote} />
                  </div>
                )}
                <FlaggedLink signal={s.id} count={flaggedWith(s.id)} />
              </div>
            </details>
          ))}
        </div>
      </section>

      {drop && !dropFirst && <TrafficDropSection drop={drop} diagnosis={a.trafficDiagnosis} />}

      {/* Without Search Console data, the pitch at the top of the report is the way to connect. */}
      {report.gsc && (
        <GscSection
          connectHref={`/api/gsc/connect?deep=${id}`}
          gsc={report.gsc}
          result={gscResult}
          enabled={gscEnabled()}
          verdictOf={qualityOf}
        />
      )}
      <SearchSignalsSection signals={report.gsc?.signals} coverage={report.indexCoverage} history={report.domainHistory} pace={report.publishingPace} />

      {/* The longest list comes last, so nothing sits out of reach below it. */}
      {flagged.length > 0 && (
        <section id="pages" className="mt-12 scroll-mt-16">
          <h2 className="break-after-avoid text-2xl font-semibold tracking-tight">Pages to review</h2>
          <p className="mt-2 text-sm text-muted">
            The {flagged.length} pages we rated weak or spammy
            {flagged.some((p) => p.loss) ? ", biggest click losses first" : ""}.
          </p>
          <PagesToReview update={update} pages={flagged} />
        </section>
      )}

      {referralsEnabled() && report.email && report.stripeSessionId && !report.accountId && !report.test && !report.refunded && (
        <ReferralCard id={id} masked={maskEmail(report.email)} percentOff={friendPercentOff()} />
      )}

      <p className="mt-8 text-xs text-muted">
        {report.gsc
          ? "This report is based on your public pages and your Search Console data."
          : "This report is an estimate based on public pages only, without your traffic data."}{" "}
        It is not a guarantee, and Spamlyze is not affiliated with
        Google.
      </p>
    </>
  );
}

const signalNames = (ids: string[]) => {
  const names = ids.map((id) => (SIGNAL_LABELS[id] ?? id).toLowerCase());
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
};

/**
 * What became of the Quick Check's ratings once every page was read. Without it, a warning the sample
 * raised and this report doesn't confirm looks like something the paid report missed.
 */
function QuickCheckComparison({ quick, signals, reviewed }: { quick: PriorQuickCheck; signals: ComparableSignal[]; reviewed: number }) {
  const changes = compareSignals(quick.analysis, { signals });
  if (!changes.length) return null;
  const ids = (kind: string) => changes.filter((c) => c.kind === kind).map((c) => c.id);
  const cleared = ids("cleared");
  const confirmed = ids("confirmed");
  const raised = ids("raised");
  const date = quick.createdAt.toLocaleDateString("en-US", { dateStyle: "medium" });
  return (
    <div className="mt-4 break-inside-avoid rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <h3 className="font-semibold">Compared with your Quick Check</h3>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Your{" "}
        <a href={`/report/${quick.id}`} className="text-foreground underline decoration-line underline-offset-4 hover:decoration-foreground">
          Quick Check
        </a>{" "}
        of {date} rated {quick.pagesAnalyzed} sampled {quick.pagesAnalyzed === 1 ? "page" : "pages"}. This report read{" "}
        {reviewed.toLocaleString("en-US")} pages one by one, so its ratings replace the Quick Check&apos;s.
      </p>
      <ul className="mt-2 space-y-1.5 text-sm leading-relaxed">
        {cleared.length > 0 && (
          <li>
            <span className="font-semibold">Not confirmed: </span>
            {signalNames(cleared)}. The sample suggested a problem, but it doesn&apos;t hold up across your whole site. That&apos;s
            good news, and the details are below.
          </li>
        )}
        {confirmed.length > 0 && (
          <li>
            <span className="font-semibold">Confirmed: </span>
            {signalNames(confirmed)}. The action plan lists the exact pages.
          </li>
        )}
        {raised.length > 0 && (
          <li>
            <span className="font-semibold">New: </span>
            {signalNames(raised)}, which the sample didn&apos;t show.
          </li>
        )}
      </ul>
      <table className="mt-4 w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted">
            <th className="pb-1.5 font-medium">Signal</th>
            <th className="pb-1.5 font-medium">Quick Check</th>
            <th className="pb-1.5 font-medium">This report</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {changes.map((c) => (
            <tr key={c.id}>
              <td className="py-1.5 pr-2">{SIGNAL_LABELS[c.id] ?? c.id}</td>
              <td className="py-1.5 pr-2">
                <Badge value={c.quick.level} />
              </td>
              <td className="py-1.5">
                <Badge value={c.deep.level} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const QUALITY_BARS = [
  { id: "good", label: "good", cls: "bg-emerald-500" },
  { id: "ok", label: "OK", cls: "bg-stone-400 dark:bg-stone-500" },
  { id: "weak", label: "weak", cls: "bg-amber-500" },
  { id: "spammy", label: "spammy", cls: "bg-red-500" },
];

/** How the reviewed pages split by quality. */
function QualityBar({ counts, total }: { counts: Record<string, number>; total: number }) {
  return (
    <div className="border-t border-line px-5 py-4 sm:px-6">
      <p className="text-sm font-semibold">Quality of the {total.toLocaleString("en-US")} pages we reviewed</p>
      <div aria-hidden className="mt-3 flex h-2 gap-0.5 overflow-hidden rounded-full">
        {QUALITY_BARS.filter((q) => counts[q.id]).map((q) => (
          <span key={q.id} className={q.cls} style={{ flexGrow: counts[q.id], flexBasis: 0, minWidth: 4 }} />
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {QUALITY_BARS.map((q) => (
          <li key={q.id} className="flex items-center gap-1.5">
            <span aria-hidden className={`size-2 rounded-full ${q.cls}`} />
            <span className="font-semibold tabular-nums">{counts[q.id] ?? 0}</span>
            <span className="text-muted">{q.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const ERROR_LABELS: Record<string, string> = {
  challenge: "blocked by an anti-bot firewall",
  timeout: "timed out",
  http_429: "rate-limited (HTTP 429)",
  http_403: "refused (HTTP 403)",
  http_404: "not found (HTTP 404)",
  not_html: "not HTML pages",
  network: "network errors",
  blocked: "not reachable",
};

/** Right under the score when the site is bigger than the size bought: how much of it the score rates. */
function PartialReviewNote({ partial }: { partial: NonNullable<ReturnType<typeof partialReview>> }) {
  return (
    <div
      className={`mx-5 mb-5 rounded-xl border p-4 text-sm leading-relaxed sm:mx-6 ${
        partial.most ? "border-line text-muted" : "border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200"
      }`}
    >
      <p className={`font-semibold ${partial.most ? "text-foreground" : ""}`}>{partial.title}</p>
      <p className="mt-1">{partial.detail}</p>
    </div>
  );
}

/** What the report is built on, under the title: pages read, Search Console pages covered, pages we couldn't load and why. */
function Coverage({ report, reviewed, losingReviewed }: { report: DeepReport; reviewed: number; losingReviewed: number }) {
  const notLoaded = Object.entries(report.crawlErrors ?? {}).filter(([, n]) => n > 0);
  const missing = notLoaded.reduce((sum, [, n]) => sum + n, 0);
  const losing = report.gscLosses?.length ?? 0;
  return (
    <div className="space-y-1 text-sm leading-relaxed text-muted">
      <p>
        {reviewed.toLocaleString("en-US")} pages reviewed
        {!report.sitemapUrlCount
          ? ""
          : reviewed > report.sitemapUrlCount
            ? ` (your sitemap lists ${report.sitemapUrlCount.toLocaleString("en-US")}; the others came from your links${losing > 0 ? " and Search Console" : ""})`
            : ` of ${report.sitemapUrlCount.toLocaleString("en-US")} in your sitemap`}
        {losing > 0 ? `, including ${losingReviewed} of the ${losing} that lost the most clicks` : ""}.
      </p>
      {missing > 0 && (
        <p>
          {missing} page{missing === 1 ? "" : "s"} couldn&apos;t be loaded:{" "}
          {notLoaded.map(([code, n]) => `${n} ${ERROR_LABELS[code] ?? code}`).join(", ")}.
        </p>
      )}
      {report.sitemapStatus === "unreadable" && (
        <p>
          Your sitemap exists but we couldn&apos;t read it{report.sitemapChallenged ? " (an anti-bot firewall answered instead)" : ""}
          . Pages were picked from your site&apos;s links instead.
        </p>
      )}
    </div>
  );
}
