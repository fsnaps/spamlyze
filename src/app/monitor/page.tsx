import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { ReferralLine } from "@/components/referral-line";
import { AddSiteForm } from "@/components/add-site-form";
import { Badge } from "@/components/deep-report-parts";
import { DeepRunner } from "@/components/deep-runner";
import { MonitorBoard, type BoardAction } from "@/components/monitor-board";
import { MonitorTraces } from "@/components/monitor-traces";
import { dropSentence } from "@/components/traffic-drop-view";
import { stillDown } from "@/lib/traffic-drop/analyze";
import { PassDates } from "@/components/monitor-history";
import { SiteBar, type SiteBarItem } from "@/components/site-bar";
import { accountEmail } from "@/lib/account/session";
import { humanize } from "@/lib/check/labels";
import { actionId } from "@/lib/deep/actions";
import { reviewOf } from "@/lib/deep/review";
import { tracesOf } from "@/lib/deep/traces";
import { publicStatus } from "@/lib/deep/status";
import { gscEnabled } from "@/lib/gsc/oauth";
import { deepTasksEnabled } from "@/lib/deep/tasks";
import { roomLeft } from "@/lib/monitoring/add-site";
import { checkViews } from "@/lib/monitoring/check-views";
import { checksFor } from "@/lib/monitoring/checks";
import { autoChecksEnabled, monitoringEnabled } from "@/lib/monitoring/config";
import { dashboardFor, reviewedPages, type DashboardSite } from "@/lib/monitoring/dashboard";
import { lastPasses, siteHistory } from "@/lib/monitoring/history";
import { allMarks, marksFor } from "@/lib/monitoring/marks";
import { deepIdOf } from "@/lib/monitoring/store";
import { site as brand } from "@/lib/site";

// The subscriber's dashboard: the sites followed, and for one site its score, its action plan and
// its pages to review, which the owner ticks off. Hidden (404) until MONITORING_ENABLED is "true".
// Public copy rule: no re-check frequency and no guarantee anywhere on this page.

export const metadata: Metadata = { title: "Monitoring", robots: { index: false, follow: false } };

export default function MonitorPage({ searchParams }: PageProps<"/monitor">) {
  return (
    <main data-wide className="mx-auto w-full max-w-5xl xl:max-w-6xl 2xl:max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Monitor searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Monitor({ searchParams }: { searchParams: PageProps<"/monitor">["searchParams"] }) {
  await connection();
  if (!monitoringEnabled()) notFound();
  const email = await accountEmail();
  if (!email) {
    return (
      <div className="mx-auto max-w-md py-8 text-center">
        <h1 className="text-3xl font-semibold tracking-tight">Monitoring</h1>
        <p className="mt-3 text-muted">Sign in to see your sites and their action plans.</p>
        <a href="/api/account/login?next=/monitor" className="mt-6 inline-block rounded-full bg-accent px-5 py-2.5 font-medium text-white">
          Sign in with Google
        </a>
        <p className="mt-3 text-xs text-muted">We only read your email address.</p>
      </div>
    );
  }
  const dashboard = await dashboardFor(email);
  if (!dashboard) redirect("/monitoring/subscribe");
  const { subscription, sites } = dashboard;
  const params = await searchParams;
  const wanted = params.site;
  const active = sites.filter((s) => s.status === "active");
  const canAdd = roomLeft(subscription, sites) > 0;
  const adding = canAdd && (params.add !== undefined || !active.length);
  const current = adding ? undefined : (active.find((s) => s.id === wanted) ?? active[0]);

  return (
    <>
      <p className="text-sm text-muted">
        Monitoring
        {subscription.sites > 1 && ` · ${active.length} of ${subscription.sites} sites`}
      </p>
      {subscription.status === "past_due" && (
        <p className="mt-3 rounded-xl bg-amber-500/10 px-4 py-3 text-sm">
          Your last payment failed. Please{" "}
          <Link href="/monitoring/subscribe" className="font-semibold underline underline-offset-4">
            update your card
          </Link>{" "}
          to keep your sites under watch.
        </p>
      )}
      {sites.length + Number(canAdd) > 1 && <SiteTabs sites={sites} currentId={current?.id} canAdd={canAdd} adding={adding} />}
      {current ? (
        <SiteView key={current.id} site={current} gscResult={typeof params.gsc === "string" ? params.gsc : undefined} />
      ) : adding ? (
        <section className="mt-5">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{sites.length ? "Add a site" : "Add your first site"}</h1>
          <AddSiteForm maxPages={subscription.pagesPerSite} />
        </section>
      ) : (
        <p className="mt-6 rounded-2xl border border-line bg-surface p-5">
          Your sites are paused. Questions? Write to{" "}
          <a className="text-accent underline" href={`mailto:${brand.contactEmail}`}>
            {brand.contactEmail}
          </a>
          .
        </p>
      )}
      <SiteBar sites={sites.map(barItem)} currentId={current?.id} canAdd={canAdd} adding={adding} />
      <p className="mt-10 border-t border-line pt-5 text-sm text-muted">
        Work through your plan with Claude or another AI assistant, included in your subscription.{" "}
        <Link href="/ai-agents#setup" className="font-medium text-foreground underline underline-offset-4">
          Connect it in 2 minutes
        </Link>
      </p>
      <ReferralLine />
    </>
  );
}

const SCORE_TEXT: Record<string, string> = {
  low: "text-emerald-700 dark:text-emerald-300",
  moderate: "text-amber-700 dark:text-amber-300",
  high: "text-red-700 dark:text-red-300",
};

function siteState(s: DashboardSite) {
  if (s.status === "paused") return "Paused";
  return s.report?.status === "running" ? "In progress" : s.report?.status === "failed" ? "Not finished" : "No analysis yet";
}

function barItem(s: DashboardSite): SiteBarItem {
  const a = s.status === "paused" ? undefined : s.report?.analysis;
  return {
    id: s.id,
    domain: s.domain,
    paused: s.status === "paused",
    value: a ? String(a.riskScore) : siteState(s),
    valueClass: a ? `font-semibold tabular-nums ${SCORE_TEXT[a.riskLevel] ?? ""}` : "text-muted",
  };
}

/** Wide screens: one tab per site followed, with its score. Smaller ones have the SiteBar instead. */
function SiteTabs({ sites, currentId, canAdd, adding }: { sites: DashboardSite[]; currentId?: string; canAdd: boolean; adding: boolean }) {
  return (
    <nav aria-label="Your sites" className="mt-3 hidden flex-wrap gap-2 lg:flex">
      {sites.map((s) => {
        const a = s.report?.analysis;
        const selected = s.id === currentId;
        const body = (
          <>
            <span className="min-w-0 truncate font-medium">{s.domain}</span>
            {s.status !== "paused" && a ? (
              <span className={`font-semibold tabular-nums ${SCORE_TEXT[a.riskLevel] ?? ""}`} aria-label={`risk score ${a.riskScore} out of 100`}>
                {a.riskScore}
              </span>
            ) : (
              <span className="text-xs text-muted">{siteState(s)}</span>
            )}
          </>
        );
        const cls = "flex max-w-64 shrink-0 items-center gap-3 rounded-xl border px-3.5 py-2 text-sm";
        return s.status === "paused" ? (
          <span key={s.id} className={`${cls} border-dashed border-line text-muted`}>
            {body}
          </span>
        ) : (
          <Link
            key={s.id}
            href={`/monitor?site=${s.id}`}
            aria-current={selected ? "page" : undefined}
            className={`${cls} transition ${selected ? "border-foreground bg-surface" : "border-line hover:border-foreground/40"}`}
          >
            {body}
          </Link>
        );
      })}
      {canAdd && (
        <Link
          href="/monitor?add=1"
          aria-current={adding ? "page" : undefined}
          className={`flex items-center rounded-xl border px-3.5 py-2 text-sm font-medium transition ${adding ? "border-foreground bg-surface" : "border-dashed border-line text-muted hover:border-foreground/40 hover:text-foreground"}`}
        >
          + Add a site
        </Link>
      )}
    </nav>
  );
}

async function SiteView({ site, gscResult }: { site: DashboardSite; gscResult?: string }) {
  const { report } = site;
  const startDeepId = deepIdOf(site);
  const a = report?.analysis;
  if (report && startDeepId && (report.status === "running" || report.status === "failed")) {
    return (
      <section className="mt-5">
        <h1 className="break-words text-2xl font-semibold tracking-tight sm:text-3xl">{site.domain}</h1>
        {report.status === "running" && !report.finishedAt && (
          <p className="mt-1.5 text-sm text-muted">
            Your action plan shows up here once the first analysis is done.
            {gscEnabled() && !report.gsc && (
              <>
                {" "}
                For a plan built on your real traffic,{" "}
                <Link href={`/deep/${startDeepId}`} className="underline underline-offset-4 hover:text-foreground">
                  connect Search Console
                </Link>
                .
              </>
            )}
          </p>
        )}
        <div className="mt-4">
          <DeepRunner id={startDeepId} host={site.domain} initial={publicStatus(report)} serverDriven={deepTasksEnabled()} included={report.source === "monitoring"} />
        </div>
      </section>
    );
  }
  if (!report || !startDeepId || report.status !== "done" || !a) {
    return (
      <section className="mt-5">
        <h1 className="break-words text-2xl font-semibold tracking-tight sm:text-3xl">{site.domain}</h1>
        <p className="mt-4 rounded-2xl border border-line bg-surface p-5 text-muted">
          {report && report.status !== "done" && startDeepId ? (
            <>
              The first analysis of this site isn&apos;t finished.{" "}
              <Link href={`/deep/${startDeepId}`} className="font-medium text-foreground underline underline-offset-4">
                See its progress
              </Link>
            </>
          ) : (
            <>
              We don&apos;t have an analysis to show for this site yet. Questions? Write to{" "}
              <a className="text-accent underline" href={`mailto:${brand.contactEmail}`}>
                {brand.contactEmail}
              </a>
              .
            </>
          )}
        </p>
      </section>
    );
  }

  const { byAction, update, lossNote } = reviewOf(report, await reviewedPages(startDeepId));
  const { groups, others } = byAction();
  const actions: BoardAction[] = a.actions.map((t, i) => ({
    id: actionId(t, i),
    title: t.title,
    priority: t.priority,
    effort: t.effort,
    steps: t.steps,
    why: humanize(t.why),
    affectedPattern: t.affectedPattern,
    pages: groups.get(actionId(t, i)) ?? [],
  }));
  const marks = await marksFor(
    site.id,
    actions.map((t) => t.id),
    [...actions.flatMap((t) => t.pages), ...others].map((p) => p.url),
  );
  const every = await allMarks(site.id);
  const checks = checkViews(every, await checksFor(site.id, every), report);
  const fall = report.gsc?.trafficDrop;
  const { last, lastFull } = lastPasses(await siteHistory(site));
  return (
    <MonitorBoard
      siteId={site.id}
      actions={actions}
      otherPages={others}
      marks={marks}
      checks={checks}
      verifying={autoChecksEnabled()}
      // Only on the report the site started from, not after a new analysis.
      welcome={!site.currentDeepId}
      update={update}
      lossNote={lossNote}
      traces={
        <MonitorTraces
          siteId={site.id}
          deepId={startDeepId}
          traces={tracesOf(report)}
          drop={fall?.kind === "drop" && stillDown(fall) ? dropSentence(fall) : undefined}
          importedAt={report.gsc?.importedAt ?? null}
          canConnect={gscEnabled()}
          result={gscResult}
        />
      }
      header={
        <>
          <h1 className="break-words text-2xl font-semibold tracking-tight sm:text-3xl">{site.domain}</h1>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <span>
              Risk score{" "}
              <span className={`font-semibold tabular-nums ${SCORE_TEXT[a.riskLevel] ?? ""}`}>{a.riskScore}/100</span>
            </span>
            <Badge value={a.riskLevel} />
            <Link href={`/deep/${startDeepId}`} className="underline underline-offset-4 hover:text-foreground">
              Full report
            </Link>
          </p>
          <PassDates
            last={last}
            lastFull={lastFull}
            historyLink={
              <Link href={`/monitor/history?site=${site.id}`} className="underline underline-offset-4 hover:text-foreground">
                Check history
              </Link>
            }
          />
        </>
      }
    />
  );
}

