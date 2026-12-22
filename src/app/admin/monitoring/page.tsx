import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { findDueFollowUps, MAX_PER_MONTH, MIN_GAP_DAYS } from "@/lib/monitoring/auto-follow-ups";
import { emailMinHours } from "@/lib/monitoring/auto-updates";
import { findDueChecks, lastAutoRun, monitoringChecksCronToken, recheckHours } from "@/lib/monitoring/auto-checks";
import { checksFor, type ActionCheck, type CheckStatus, type PageResult } from "@/lib/monitoring/checks";
import { autoChecksEnabled, autoEmailsEnabled, autoFollowUpsEnabled, monitoringEnabled } from "@/lib/monitoring/config";
import { reportHistory } from "@/lib/monitoring/follow-up";
import { allMarks } from "@/lib/monitoring/marks";
import { isLive, sitesFor, subscriptionsCol, type MonitoredSite, type MonitoringSubscription } from "@/lib/monitoring/store";
import { MAX_MEMORY_NOTE, siteMemory } from "@/lib/monitoring/memory";
import { monthSpendUsd, siteBudgetUsd } from "@/lib/monitoring/spend";
import { draftUpdate, sentUpdates } from "@/lib/monitoring/update-email";
import { PRICES } from "@/lib/stats";
import { CheckButton } from "./check-button";
import { FollowUpButton } from "./follow-up-button";
import { MemoryNote } from "./memory-note";
import { UpdateEmail } from "./update-email";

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
        <AutoChecks />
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
  const [marks, history, sent, spent, memory] = await Promise.all([
    allMarks(site.id),
    reportHistory(site.id, site.startDeepId),
    sentUpdates(site.id),
    monthSpendUsd(site.id),
    siteMemory(site.id),
  ]);
  const checks = await checksFor(site.id, marks);
  const actions = marks.filter((m) => m.kind === "action");
  const ticked = actions.filter((m) => m.status === "done");
  const pages = marks.length - actions.length;
  const active = site.status === "active";
  const draft = active ? draftUpdate(site, [...checks.values()], history, sent) : null;
  return (
    <li id={`site-${site.id}`} className="scroll-mt-6 rounded-2xl border border-line bg-surface p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="min-w-0 break-words text-base font-medium">
          {site.domain}
          {site.status === "paused" && <span className="text-muted"> · paused</span>}
        </p>
        <div className="flex flex-wrap items-start gap-2">
          {active && ticked.length > 0 && <CheckButton siteId={site.id} refs={ticked.map((m) => m.ref)} />}
          {active && history.some((r) => r.status === "done" && r.analysis) && (
            <FollowUpButton siteId={site.id} domain={site.domain} maxPages={site.maxPages} />
          )}
        </div>
      </div>
      <p className="mt-1 text-muted tabular-nums">
        Claude this month (action checks and follow-ups): ${spent.toFixed(2)} of ${siteBudgetUsd().toFixed(2)} budget
        {spent >= siteBudgetUsd() && " · automatic checks wait for next month"}
      </p>
      <p className="mt-3 font-medium">Reports</p>
      <ul className="mt-1 space-y-1 tabular-nums">
        {history.map((r) => (
          <li key={r.id}>
            <a href={`/deep/${r.id}`} className="text-accent underline">
              {day(r.finishedAt ?? r.createdAt)}
            </a>{" "}
            {r.status === "done" && r.analysis ? `${r.analysis.riskScore}/100 (${r.analysis.riskLevel})` : r.unchanged ? "no page changed, stopped before Claude" : r.status === "failed" && r.error ? `failed (${r.error})` : r.status}
            {r.followUp ? <span className="text-muted"> · automatic: {r.followUp.detail}</span> : null}
            {r.pagesUnchanged ? <span className="text-muted"> · {r.pagesUnchanged} pages unchanged, verdict kept</span> : null}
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
            {checks.has(m.ref) && <CheckResult check={checks.get(m.ref)!} />}
          </li>
        ))}
        {!actions.length && <li className="text-muted">None yet.</li>}
      </ul>
      {pages > 0 && <p className="mt-2 text-muted">{pages} pages marked one by one</p>}
      <p className="mt-3 font-medium">Site memory</p>
      <p className="text-muted">
        Sent to Claude with each new analysis of this site, with the customer&apos;s marks and the score history. Our note
        (theme, the owner&apos;s choices):
      </p>
      <MemoryNote siteId={site.id} note={site.memoryNote ?? ""} max={MAX_MEMORY_NOTE} />
      {memory && (
        <details className="mt-1">
          <summary className="cursor-pointer text-muted">What Claude gets</summary>
          <pre className="mt-1 overflow-x-auto rounded border border-line p-2 text-xs">{JSON.stringify(memory, null, 1)}</pre>
        </details>
      )}
      {active && (
        <>
          <p className="mt-3 font-medium">Email to the customer</p>
          {sent.map((u) => (
            <p key={u.n} className="mt-1 text-muted">
              Sent {day(u.sentAt)}
              {u.sentBy === "auto" ? " automatically" : ""}: {u.subject}
            </p>
          ))}
          {draft ? (
            <UpdateEmail key={draft.body} siteId={site.id} to={site.email} subject={draft.subject} body={draft.body} facts={draft.facts} />
          ) : (
            <p className="mt-1 text-muted">Nothing new to tell them.</p>
          )}
        </>
      )}
    </li>
  );
}

async function AutoChecks() {
  await connection();
  if (!monitoringEnabled()) return null;
  const [{ due, overBudget }, last, followUps] = await Promise.all([findDueChecks(), lastAutoRun(), findDueFollowUps()]);
  let token = "";
  try {
    token = monitoringChecksCronToken();
  } catch {
    token = "<API_KEY_PEPPER is not set>";
  }
  return (
    <section className="mt-12 text-sm">
      <h2 className="text-lg font-semibold">Automatic checks of ticked actions</h2>
      <p className="mt-2 text-muted">
        {autoChecksEnabled() ? "On" : "Off (MONITORING_AUTO_CHECKS is not \"true\"): only the button above checks actions"}. An
        action not confirmed fixed is checked again after {recheckHours()} h; confirmed fixes and actions with no page are left
        alone. Each site stops at ${siteBudgetUsd()} of Claude calls per month. Update emails:{" "}
        {autoEmailsEnabled()
          ? `sent on their own when there is something new, at most one per ${emailMinHours()} h per site`
          : "sent by hand (MONITORING_AUTO_EMAILS is not \"true\")"}
        . Last run:{" "}
        {last ? new Date(last).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "never"}.
      </p>
      <p className="mt-2">
        Due now: {due.length}
        {due.slice(0, 10).map((d) => (
          <span key={d.siteId + d.ref} className="block text-muted">
            {d.neverChecked ? "New" : "Again"}: {d.label}
          </span>
        ))}
        {overBudget.length > 0 && <span className="block text-amber-800 dark:text-amber-300">Over budget: {overBudget.join(", ")}</span>}
      </p>
      <p className="mt-3 text-muted">
        Follow-up Deep Reports:{" "}
        {autoFollowUpsEnabled() && autoChecksEnabled()
          ? "started on their own"
          : `started by hand (MONITORING_AUTO_FOLLOW_UPS${autoChecksEnabled() ? "" : " or MONITORING_AUTO_CHECKS"} is not "true")`}
        . Due after a spam or core update, once enough fixes are confirmed, or when the last one is a month old; at least{" "}
        {MIN_GAP_DAYS} days apart, at most {MAX_PER_MONTH} a month per site, within the same budget.
      </p>
      <p className="mt-2">
        Follow-ups due now: {followUps.due.length}
        {followUps.due.map((d) => (
          <span key={d.siteId} className="block text-muted">
            {d.domain}: {d.detail}
          </span>
        ))}
        {followUps.overBudget.length > 0 && (
          <span className="block text-amber-800 dark:text-amber-300">Over budget: {followUps.overBudget.map((s) => s.domain).join(", ")}</span>
        )}
      </p>
      <p className="mt-3 text-muted">Cloud Scheduler job, one-time setup (every 15 minutes; a call does nothing while it is off):</p>
      <pre className="mt-2 overflow-x-auto rounded-xl border border-line bg-surface p-4 text-xs leading-relaxed">
        {`gcloud scheduler jobs create http monitoring-checks \\
  --project=spamlyze --location=europe-west1 \\
  --schedule="*/15 * * * *" --time-zone="Europe/Brussels" \\
  --uri="https://spamlyze.com/api/internal/monitoring-checks" --http-method=POST \\
  --headers="x-spamlyze-cron=${token}" \\
  --attempt-deadline=180s`}
      </pre>
    </section>
  );
}

const STATUS: Record<CheckStatus, [string, string]> = {
  confirmed: ["Confirmed fixed", "text-emerald-700 dark:text-emerald-300"],
  partial: ["Partly fixed", "text-amber-800 dark:text-amber-300"],
  not_detected: ["Not fixed yet", "text-red-700 dark:text-red-300"],
  unreachable: ["Pages didn't load, try again", "text-amber-800 dark:text-amber-300"],
  manual: ["No page to check: look at it yourself", "text-muted"],
};
const RESULT: Record<PageResult, string> = {
  fixed: "Fixed",
  not_fixed: "Not fixed",
  unclear: "Can't tell",
  unchanged: "Unchanged",
  unreachable: "Didn't load",
};

function CheckResult({ check: c }: { check: ActionCheck }) {
  const [label, color] = STATUS[c.status];
  const fixed = c.pages.filter((p) => p.result === "fixed").length;
  const cost = (c.usage.input * PRICES.opus.input + c.usage.output * PRICES.opus.output) / 1_000_000;
  return (
    <details className="mt-1 mb-2 border-l-2 border-line pl-3">
      <summary className="cursor-pointer">
        <span className={`font-medium ${color}`}>{label}</span>
        <span className="text-muted">
          {c.pages.length > 0 && ` · ${fixed} of ${c.pages.length} pages fixed`}
          {c.totalPages > c.pages.length && ` (${c.totalPages} in all)`} · checked {day(c.checkedAt)} · {c.pagesJudged} read by Claude, ${cost.toFixed(3)}
        </span>
      </summary>
      <ul className="mt-1 space-y-1">
        {c.pages.map((p) => (
          <li key={p.url} className="break-words">
            <span className="font-medium">{RESULT[p.result]}</span>{" "}
            <a href={p.url} target="_blank" rel="noreferrer" className="text-accent underline">
              {new URL(p.url).pathname}
            </a>{" "}
            <span className="text-muted">{p.note}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
