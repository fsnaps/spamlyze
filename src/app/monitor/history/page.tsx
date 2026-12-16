import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { groupByDay, MonitorHistory } from "@/components/monitor-history";
import { accountEmail } from "@/lib/account/session";
import { monitoringEnabled } from "@/lib/monitoring/config";
import { dashboardFor } from "@/lib/monitoring/dashboard";
import { siteHistory } from "@/lib/monitoring/history";

// Every pass of SpamlyzeBot on one of the customer's sites: full checks and re-checks of the actions
// they marked done. Hidden (404) until MONITORING_ENABLED is "true".
// Public copy rule: no re-check frequency and no guarantee anywhere on this page.

export const metadata: Metadata = { title: "Check history", robots: { index: false, follow: false } };

export default function HistoryPage({ searchParams }: PageProps<"/monitor/history">) {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <History searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function History({ searchParams }: { searchParams: PageProps<"/monitor/history">["searchParams"] }) {
  await connection();
  if (!monitoringEnabled()) notFound();
  const { site: wanted } = await searchParams;
  const email = await accountEmail();
  if (!email) redirect(`/api/account/login?next=${encodeURIComponent(`/monitor${typeof wanted === "string" ? `?site=${wanted}` : ""}`)}`);
  const dashboard = await dashboardFor(email);
  if (!dashboard) redirect("/monitoring/subscribe");
  const site = dashboard.sites.find((s) => s.id === wanted);
  if (!site) redirect("/monitor");
  const history = await siteHistory(site);
  return (
    <>
      <Link href={`/monitor?site=${site.id}`} className="text-sm text-muted underline underline-offset-4 hover:text-foreground">
        ← Back to the dashboard
      </Link>
      <h1 className="mt-4 break-words text-2xl font-semibold tracking-tight sm:text-3xl">{site.domain}</h1>
      <p className="mt-1.5 text-muted">
        Every time SpamlyzeBot went over your site: full checks, and re-checks of the actions you marked done.
      </p>
      <div className="mt-6">
        <MonitorHistory days={groupByDay(history)} />
      </div>
    </>
  );
}
