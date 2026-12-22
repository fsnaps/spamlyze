import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { dataForSeoConfigured } from "@/lib/outreach/prospect";
import { dailyLimit, getSettings, listItems, OUTREACH_POSTAL_LINE, outreachCronToken, smtpConfigured, type OutreachItem } from "@/lib/outreach/queue";
import { discoverNowAction, pauseAction, recheckReadyAction, recheckSkippedAction, removeAction, sendNowAction } from "./actions";
import { AddDomainsForm, ContactedForm, OneOffForm } from "./forms";
import { CheckAllButton } from "./check-all-button";
import { SubmitButton } from "../submit-button";

import { AdminPage, AdminSkeleton } from "../ui";

export const metadata: Metadata = { title: "Admin · Outreach", robots: { index: false, follow: false } };

const when = (iso?: string) => (iso ? iso.slice(0, 16).replace("T", " ") + " UTC" : "never");

type Search = Promise<Record<string, string | string[] | undefined>>;

/** ?to=…&subject=…&body=… prefills the one-off email form (nothing is sent until Send is clicked). */
export default function OutreachPage({ searchParams }: { searchParams: Search }) {
  return (
    <AdminPage title="Outreach">
      <Suspense fallback={<AdminSkeleton tiles={4} rows={6} />}>
        <Queue searchParams={searchParams} />
      </Suspense>
    </AdminPage>
  );
}

async function Queue({ searchParams }: { searchParams: Search }) {
  await connection();
  const params = await searchParams;
  const param = (k: string) => (typeof params[k] === "string" ? (params[k] as string) : "");
  const [items, settings] = await Promise.all([listItems(), getSettings()]);
  const by = (s: OutreachItem["status"]) => items.filter((i) => i.status === s);
  const ready = by("ready").sort((a, b) => (a.inspectedAt ?? "").localeCompare(b.inspectedAt ?? ""));
  const sent = [...by("sent"), ...by("failed"), ...by("sending")].sort((a, b) => (b.sentAt ?? b.inspectedAt ?? "").localeCompare(a.sentAt ?? a.inspectedAt ?? ""));
  const oneOffs = items
    .flatMap((i) => Object.values(i.oneOffs ?? {}).map((o) => ({ ...o, domain: i.domain })))
    .sort((a, b) => b.at.localeCompare(a.at));
  const skipped = by("skipped");
  const candidates = by("candidate");
  let token = "";
  try {
    token = outreachCronToken();
  } catch {
    token = "<API_KEY_PEPPER is not set>";
  }

  return (
    <>
      <div className="mt-6 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4 sm:gap-3">
        <Stat label="Candidates" value={candidates.length} />
        <Stat label="Ready to send" value={ready.length} />
        <Stat label="Sent" value={by("sent").length} />
        <Stat label="Skipped" value={skipped.length} />
      </div>

      <div className="mt-4 rounded-2xl border border-line bg-surface p-4 text-sm">
        <p>
          <strong>{settings.paused ? "Paused" : "Running"}</strong>: {dailyLimit()} email a day on weekdays (Brussels), from{" "}
          {process.env.OUTREACH_SMTP_USER ?? "—"}.{" "}
          {!smtpConfigured() && <span className="text-red-700 dark:text-red-300">SMTP not configured: set OUTREACH_SMTP_PASSWORD.</span>}
        </p>
        <p className="mt-1 text-xs text-muted">
          Last check of candidates: {when(settings.lastInspectAt)}. Last send run: {when(settings.lastSendAt)}
          {settings.lastResult ? ` (${settings.lastResult})` : ""}.
        </p>
        <p className="mt-1 text-xs text-muted">
          Finding domains:{" "}
          {dataForSeoConfigured() ? (
            <>
              automatic (DataForSEO, when fewer than 10 are waiting, once a day at most). Last run: {when(settings.lastDiscoverAt)}
              {settings.lastDiscover ? ` (${settings.lastDiscover})` : ""}. Spent so far: ${(settings.discoverCostUsd ?? 0).toFixed(2)}.
            </>
          ) : (
            <span className="text-red-700 dark:text-red-300">off: set DATAFORSEO_LOGIN and the DATAFORSEO_PASSWORD secret.</span>
          )}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <form action={pauseAction}>
            <input type="hidden" name="paused" value={settings.paused ? "false" : "true"} />
            <SubmitButton pendingLabel="Saving…" className="rounded-full border border-line px-4 py-1.5 font-semibold hover:border-foreground/40">
              {settings.paused ? "Resume" : "Pause"}
            </SubmitButton>
          </form>
          <form action={discoverNowAction}>
            <SubmitButton pendingLabel="Finding domains…" className="rounded-full border border-line px-4 py-1.5 hover:border-foreground/40">Find new domains now</SubmitButton>
          </form>
          <CheckAllButton className="rounded-full border border-line px-4 py-1.5 hover:border-foreground/40" />
          <form action={sendNowAction}>
            <SubmitButton pendingLabel="Sending…" className="rounded-full border border-line px-4 py-1.5 hover:border-foreground/40">Send the next one now</SubmitButton>
          </form>
        </div>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <AddDomainsForm />
        <ContactedForm />
      </div>

      <div className="mt-4">
        <OneOffForm
          from={process.env.OUTREACH_SMTP_USER ?? "the outreach mailbox"}
          postalLine={OUTREACH_POSTAL_LINE}
          initial={{ to: param("to"), subject: param("subject"), body: param("body") }}
        />
      </div>

      <h2 className="mt-10 text-lg font-semibold">Ready to send ({ready.length})</h2>
      <p className="mt-1 text-xs text-muted">Sent in this order. Remove one to never email it.</p>
      {ready.length > 0 && (
        <form action={recheckReadyAction} className="mt-3">
          <SubmitButton pendingLabel="Queuing…" className="rounded-full border border-line px-4 py-1.5 text-sm hover:border-foreground/40">
            Refresh these emails
          </SubmitButton>
        </form>
      )}
      <div className="mt-3 space-y-2">
        {ready.map((i) => (
          <details key={i.domain} className="rounded-xl border border-line bg-surface p-3 text-sm">
            <summary className="cursor-pointer">
              <strong className="break-all">{i.domain}</strong>
              <span className="text-muted">
                {" "}
                · {i.pages?.toLocaleString("en-US")} pages · {i.perDay}/day · <span className="break-words">{i.email}</span>
              </span>
            </summary>
            <p className="mt-2 text-xs text-muted">Subject: {i.subject}</p>
            <pre className="mt-2 whitespace-pre-wrap text-xs leading-relaxed">{i.body}</pre>
            <form action={removeAction} className="mt-2">
              <input type="hidden" name="domain" value={i.domain} />
              <SubmitButton pendingLabel="Removing…" className="text-xs text-red-700 underline dark:text-red-300">Remove (never email)</SubmitButton>
            </form>
          </details>
        ))}
        {!ready.length && <p className="text-sm text-muted">Nothing ready yet. New domains are found and checked every hour.</p>}
      </div>

      <h2 className="mt-10 text-lg font-semibold">Sent ({sent.length})</h2>
      <Table rows={sent.map((i) => [i.domain, i.email ?? "", when(i.sentAt), i.status === "sent" ? (i.error ?? "sent") : `${i.status}${i.error ? `: ${i.error}` : ""}`])} head={["Domain", "Email", "When", "Status"]} />

      {oneOffs.length > 0 && (
        <>
          <h2 className="mt-10 text-lg font-semibold">One-off emails ({oneOffs.length})</h2>
          <div className="mt-3 space-y-2">
            {oneOffs.map((o) => (
              <details key={`${o.to}${o.at}`} className="rounded-xl border border-line bg-surface p-3 text-sm">
                <summary className="cursor-pointer break-words">
                  <strong className="break-all">{o.to}</strong> · {o.subject} · {when(o.at)} · {o.status}
                  {o.error ? `: ${o.error}` : ""}
                </summary>
                <pre className="mt-2 whitespace-pre-wrap text-xs leading-relaxed">{o.body}</pre>
              </details>
            ))}
          </div>
        </>
      )}

      <details className="mt-10">
        <summary className="cursor-pointer text-lg font-semibold">
          Skipped ({skipped.length}) and waiting ({candidates.length})
        </summary>
        {skipped.length > 0 && (
          <form action={recheckSkippedAction} className="mt-3">
            <SubmitButton pendingLabel="Queuing…" className="rounded-full border border-line px-4 py-1.5 text-sm hover:border-foreground/40">
              Check skipped domains again
            </SubmitButton>
          </form>
        )}
        <Table
          rows={[...candidates.map((i) => [i.domain, "waiting for check"]), ...skipped.map((i) => [i.domain, i.reason ?? ""])]}
          head={["Domain", "Reason"]}
        />
      </details>

      <h2 className="mt-10 text-lg font-semibold">Schedule (Cloud Scheduler)</h2>
      <p className="mt-2 text-sm text-muted">One-time setup: new domains found and checked every hour, on weekdays, one email every 30 minutes from 3 pm to 7:30 pm Brussels (9 am to 1:30 pm New York) until the daily limit is reached.</p>
      <pre className="mt-3 overflow-x-auto rounded-xl border border-line bg-surface p-4 text-xs leading-relaxed">
        {`gcloud scheduler jobs create http outreach-inspect \\
  --project=spamlyze --location=europe-west1 \\
  --schedule="20 * * * *" --time-zone="Europe/Brussels" \\
  --uri="https://spamlyze.com/api/internal/outreach?step=inspect" --http-method=POST \\
  --headers="x-spamlyze-cron=${token}" \\
  --attempt-deadline=90s

gcloud scheduler jobs create http outreach-send \\
  --project=spamlyze --location=europe-west1 \\
  --schedule="0,30 15-19 * * 1-5" --time-zone="Europe/Brussels" \\
  --uri="https://spamlyze.com/api/internal/outreach?step=send" --http-method=POST \\
  --headers="x-spamlyze-cron=${token}" \\
  --attempt-deadline=90s`}
      </pre>
    </>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-3.5 sm:p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function Table({ head, rows }: { head: string[]; rows: string[][] }) {
  if (!rows.length) return <p className="mt-3 text-sm text-muted">None yet.</p>;
  return (
    <>
      {/* Phone: first column as the title, the others underneath. */}
      <ul className="mt-3 divide-y divide-line rounded-2xl border border-line bg-surface text-sm sm:hidden">
        {rows.map((r) => (
          <li key={r[0]} className="px-3.5 py-2.5">
            <p className="break-all font-medium">{r[0]}</p>
            {r.slice(1).some(Boolean) && <p className="mt-0.5 break-words text-xs text-muted">{r.slice(1).filter(Boolean).join(" · ")}</p>}
          </li>
        ))}
      </ul>
      <TableWide head={head} rows={rows} />
    </>
  );
}

function TableWide({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="mt-3 hidden overflow-x-auto rounded-2xl border border-line bg-surface sm:block">
      <table className="w-full text-sm">
        <thead className="text-left text-muted">
          <tr>{head.map((h) => <th key={h} className="p-3 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => (
            <tr key={r[0]}>{r.map((c, j) => <td key={j} className="p-3">{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
