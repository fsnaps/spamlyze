import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { monitoringEnabled } from "@/lib/monitoring/config";
import { reportHistory } from "@/lib/monitoring/follow-up";
import { allMarks } from "@/lib/monitoring/marks";
import { isLive, sitesFor, subscriptionsCol, type MonitoredSite, type MonitoringSubscription } from "@/lib/monitoring/store";
import { FollowUpButton } from "./follow-up-button";

export const metadata: Metadata = { title: "Admin · Monitoring", robots: { index: false, follow: false } };

const day = (t: FirebaseFirestore.Timestamp | null | undefined) => t?.toDate().toISOString().slice(0, 10) ?? "–";

export default function MonitoringAdminPage() {
  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-12 sm:px-6">
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="text-3xl font-semibold tracking-tight">Monitoring</h1>
        <a href="/admin" className="text-sm text-muted underline">
          ← Stats
        </a>
      </div>
      <Suspense fallback={<p className="mt-8 text-muted">Loading…</p>}>
        <Subscribers />
      </Suspense>
    </main>
  );
}

async function Subscribers() {
  await connection();
  if (!monitoringEnabled()) notFound();
  const snap = await subscriptionsCol().orderBy("createdAt", "desc").limit(100).get();
  // Checkouts never paid have no startedAt.
  const started = snap.docs.map((d) => ({ id: d.id, ...(d.data() as MonitoringSubscription) })).filter((s) => s.startedAt);
  const subs = [...started.filter((s) => isLive(s.status)), ...started.filter((s) => !isLive(s.status))];
  const sites = await Promise.all(subs.map((s) => sitesFor(s.id)));
  return (
    <div className="mt-8 space-y-10">
      {!subs.length && <p className="text-muted">No subscribers yet.</p>}
      {subs.map((s, i) => (
        <section key={s.id}>
          <h2 className="break-words text-xl font-semibold">{s.email}</h2>
          <p className="mt-1 text-sm text-muted">
            {s.plan} · {s.status}
            {s.cancelAtPeriodEnd ? " · cancels at period end" : ""} · {sites[i].length} of {s.sites} sites · since {day(s.startedAt)}
          </p>
          <ul className="mt-4 space-y-3">
            {sites[i].map((site) => (
              <SiteCard key={site.id} site={site} />
            ))}
            {!sites[i].length && <li className="text-sm text-muted">No site added yet.</li>}
          </ul>
        </section>
      ))}
    </div>
  );
}

async function SiteCard({ site }: { site: MonitoredSite & { id: string } }) {
  const [marks, history] = await Promise.all([allMarks(site.id), reportHistory(site.id, site.startDeepId)]);
  const actions = marks.filter((m) => m.kind === "action");
  const pages = marks.length - actions.length;
  return (
    <li className="rounded-2xl border border-line bg-surface p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="min-w-0 break-words text-base font-medium">
          {site.domain}
          {site.status === "paused" && <span className="text-muted"> · paused</span>}
        </p>
        {site.status === "active" && history.some((r) => r.status === "done" && r.analysis) && <FollowUpButton siteId={site.id} domain={site.domain} maxPages={site.maxPages} />}
      </div>
      <p className="mt-3 font-medium">Reports</p>
      <ul className="mt-1 space-y-1 tabular-nums">
        {history.map((r) => (
          <li key={r.id}>
            <a href={`/deep/${r.id}`} className="text-accent underline">
              {day(r.finishedAt ?? r.createdAt)}
            </a>{" "}
            {r.status === "done" && r.analysis ? `${r.analysis.riskScore}/100 (${r.analysis.riskLevel})` : r.status}
          </li>
        ))}
        {!history.length && <li className="text-muted">None.</li>}
      </ul>
      <p className="mt-3 font-medium">Actions marked by the customer</p>
      <ul className="mt-1 space-y-1">
        {actions.map((m) => (
          <li key={m.ref}>
            {m.status === "done" ? "Done" : "Doesn't apply"}: {m.label}
            {m.reason && <span className="text-muted"> ({m.reason})</span>} <span className="text-muted">· {day(m.markedAt)}</span>
          </li>
        ))}
        {!actions.length && <li className="text-muted">None yet.</li>}
      </ul>
      {pages > 0 && <p className="mt-2 text-muted">{pages} pages marked one by one</p>}
    </li>
  );
}
