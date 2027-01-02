import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { db } from "@/lib/firebase-admin";
import { RerunDeepButton } from "./rerun-deep-button";
import { TestDeepForm } from "./test-deep-form";
import { DropBadge, GscBadge, HitBadge } from "./badges";
import { AdminPage, AdminSkeleton, Tile, TILE_GRID } from "./ui";
import { calibrationCounts } from "@/lib/check/calibration";
import { refundsByDay, totalRefunds } from "@/lib/deep/refunds";
import { apiCostUsd, lastDays, STAT_KEYS, type DayStats, type StatKey } from "@/lib/stats";
import { apiActivity } from "@/lib/api/activity";
import { DROP_CHECKS, DROP_CHECK_DAYS, DROP_KIND_LABELS, type DropKind } from "@/lib/traffic-drop/log";

export const metadata: Metadata = { title: "Admin", robots: { index: false, follow: false } };

const usd = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toFixed(2)}`;
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");

function sum(days: DayStats[]) {
  const total = Object.fromEntries(STAT_KEYS.map((k) => [k, 0])) as Record<StatKey, number>;
  for (const d of days) for (const k of STAT_KEYS) total[k] += d[k] ?? 0;
  return total;
}

export default function AdminStatsPage() {
  return (
    <AdminPage title="Stats">
      <Suspense fallback={<AdminSkeleton tiles={10} rows={8} />}>
        <Dashboard />
      </Suspense>
    </AdminPage>
  );
}

async function Dashboard() {
  await connection();
  const [days, checks, deeps, calib, refunds, api, dropChecks] = await Promise.all([
    lastDays(30),
    db().collection("checks").orderBy("createdAt", "desc").limit(15).get(),
    db().collection("deepReports").orderBy("createdAt", "desc").limit(30).get(),
    calibrationCounts(),
    refundsByDay(30),
    apiActivity(30),
    db().collection(DROP_CHECKS).orderBy("createdAt", "desc").limit(15).get(),
  ]);
  const t = sum(days);
  const t7 = sum(days.slice(0, 7));
  // Revenue is counted on the day of payment, refunds on the day they went out: the tiles show what was kept.
  const refunded = totalRefunds(refunds);
  const gross = t.revenueCents / 100;
  const revenue = gross - refunded.cents / 100;
  const cost = apiCostUsd(t);
  // Quick Checks with Search Console connected: flagged on the check, or found among the imports.
  const checkIds = checks.docs.map((c) => c.id);
  const imports = checkIds.length
    ? await db().collection("gscImports").where("checkId", "in", checkIds.slice(0, 30)).select("checkId").get()
    : null;
  const gscChecks = new Set(imports?.docs.map((d) => d.get("checkId") as string));
  for (const c of checks.docs) if (c.get("gscConnectedAt")) gscChecks.add(c.id);
  const paidDeeps = deeps.docs.filter((d) => d.get("status") !== "awaiting_payment").slice(0, 15);
  const listed = checks.docs.length + paidDeeps.length;
  const listedGsc = gscChecks.size + paidDeeps.filter((d) => d.get("gsc")).length;

  return (
    <>
      <p className="mt-2 text-sm text-muted">Last 30 days (UTC). Counting started when this page shipped.</p>
      <div className={TILE_GRID}>
        <Tile label="Quick Checks" value={String(t.quickChecks)} hint={`${t7.quickChecks} in the last 7 days · ${t.quickChecksCached} served again (cache or earlier check)`} />
        <Tile
          label="Deep Reports sold"
          value={String(t.deepPaid)}
          hint={`${t.deepCheckouts} checkouts opened${refunded.count ? ` · ${refunded.count} refunded` : ""}`}
        />
        <Tile
          label="Revenue"
          value={usd(revenue)}
          hint={`${refunded.count ? `after ${usd(refunded.cents / 100)} refunded (${usd(gross)} paid) · ` : ""}API cost ${usd(cost)} · net ${usd(revenue - cost)}`}
        />
        <Tile
          label="Conversion"
          value={pct(t.deepPaid, t.quickChecks)}
          hint={`checkout → paid ${pct(t.deepPaid, t.deepCheckouts)}`}
        />
        <Tile
          label="Email signups"
          value={String(t.signupsWaitlist + t.signupsReport + t.reportEmails)}
          hint={`${t.reportEmails} report emails after a Quick Check (${pct(t.reportEmails, t.quickChecks)}) · ${t.signupsReport} other from reports`}
        />
        <Tile
          label="Search Console connected"
          value={pct(listedGsc, listed)}
          hint={`${listedGsc} of the ${listed} reports below · 30 d: ${t.gscStarts} Connect clicks → ${t.gscConnected} imports, ${t.gscFailed} refused/failed`}
        />
        <Tile
          label="Hit by a spam update?"
          value={`${t.hitYes} yes`}
          hint={`${t.hitNo} no · ${t.hitUnsure} not sure · ${pct(t.hitYes + t.hitNo + t.hitUnsure, t.quickChecks)} of Quick Checks answered`}
        />
        <Tile
          label="Sites analysed (all time)"
          value={String(calib.sites)}
          hint={`${calib.answered} with a "hit?" answer · ${calib.withGsc} with Search Console · score review at 250`}
        />
        <Tile label="Monitoring / API interest" value={`${t.signupsMonitoring} / ${t.signupsApi}`} />
        <Tile
          label="API sign-ins"
          value={String(api.accounts)}
          warn={api.recent}
          href="/admin/api"
          hint={`${api.accounts7} in the last 7 days · ${api.keys} keys created${api.last ? ` · last: ${api.last}` : ""}`}
        />
        <Tile
          label="API / MCP calls"
          value={String(t.apiQuickChecks + t.apiDeepReports)}
          warn={t.apiNoCredits > 0}
          href="/admin/api"
          hint={`${t.apiQuickChecks} Quick Checks · ${t.apiDeepReports} Deep Reports · ${t.apiMcpToolCalls} MCP tool calls · ${t.apiNoCredits} refused for lack of credits · ${t.apiAuthFailures} with a bad key`}
        />
        <Tile
          label="API credits bought"
          value={usd(t.apiCreditsPurchasedCents / 100)}
          href="/admin/api"
          hint={`${usd((t.apiChargedCents - t.apiRefundedCents) / 100)} used by calls · ${t.apiTrialCredits} free $1 trials given`}
        />
        <Tile
          label="From Google Ads"
          value={`${t.adsDeepPaid + t.adsMonitoringSubscribed} sales · ${usd((t.adsRevenueCents - refunded.adsCents) / 100)}`}
          hint={`${t.adsQuickChecks} Quick Checks · ${t.adsDeepCheckouts} checkouts opened · ${t.adsDeepPaid} Deep Reports, ${t.adsMonitoringSubscribed} Monitoring · counted without cookies; ad spend is in Google Ads`}
        />
        <Tile
          label="Traffic drop checker"
          value={`${t.dropDeepPaid} ${t.dropDeepPaid === 1 ? "sale" : "sales"} · ${usd((t.dropRevenueCents - refunded.dropCents) / 100)}`}
          hint={`${t.dropExports} sites checked (${t7.dropExports} in the last 7 days) · Search Console: ${t.dropConnectStarts} clicks, ${t.dropConnected} connected, ${t.dropCarried} reused in a Deep Report · ${t.dropOffered} with a drop, Deep Report offered · ${t.dropCheckouts} checkouts opened · ${t.dropExportsFailed} files it couldn't use · from Google Ads: ${t.adsDropExports} sites checked, ${t.adsDropConnected} Search Console connected (${t.adsDropConnectStarts} clicks), ${t.adsDropCheckouts} checkouts opened, ${t.adsDropPaid} ${t.adsDropPaid === 1 ? "sale" : "sales"} · ${usd((t.adsDropRevenueCents - refunded.adsDropCents) / 100)} (new count: earlier visits unknown)`}
        />
        <Tile
          label="Errors"
          value={String(t.quickCheckErrors + t.deepFailed)}
          hint={`${t.deepFailed} failed Deep Reports (refunded)`}
        />
      </div>

      <div className="group">
        <div className="mt-12 flex items-baseline justify-between gap-3">
          <h2 className="text-xl font-semibold">By day</h2>
          {/* Phone: the last 7 days, the other 23 on demand. */}
          {days.length > 7 && (
            <label className="cursor-pointer text-sm text-accent underline sm:hidden">
              <input id="all-days" type="checkbox" className="sr-only" />
              <span className="group-has-[#all-days:checked]:hidden">All 30 days</span>
              <span className="hidden group-has-[#all-days:checked]:inline">Last 7 days</span>
            </label>
          )}
        </div>
        <div className="mt-4 overflow-x-auto rounded-2xl border border-line bg-surface">
          <table className="w-full text-sm whitespace-nowrap tabular-nums">
            <thead className="text-left text-muted">
              <tr>
                {["Day", "Checks", "GSC", "Checkouts", "Sold", "Revenue", "API cost", "Signups"].map((h) => (
                  <th key={h} className="px-3 py-2 font-medium first:sticky first:left-0 first:bg-surface sm:px-4">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {days.map((d, i) => (
                <tr key={d.day} className={i >= 7 ? "max-sm:hidden max-sm:group-has-[#all-days:checked]:table-row" : undefined}>
                  <td className="sticky left-0 bg-surface px-3 py-2 sm:px-4">
                    <span className="sm:hidden">{d.day.slice(5)}</span>
                    <span className="max-sm:hidden">{d.day}</span>
                  </td>
                  <td className="px-3 py-2 sm:px-4">{d.quickChecks ?? 0}</td>
                  <td className="px-3 py-2 sm:px-4">{d.gscConnected ?? 0}</td>
                  <td className="px-3 py-2 sm:px-4">{d.deepCheckouts ?? 0}</td>
                  <td className="px-3 py-2 sm:px-4">{d.deepPaid ?? 0}</td>
                  <td className="px-3 py-2 sm:px-4">
                    {usd(((d.revenueCents ?? 0) - (refunds.get(d.day)?.cents ?? 0)) / 100)}
                    {refunds.get(d.day) && (
                      <span className="ml-1 text-xs text-red-700 dark:text-red-300">
                        ({usd(-(refunds.get(d.day)!.cents) / 100)} refund{refunds.get(d.day)!.count > 1 ? "s" : ""})
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 sm:px-4">{usd(apiCostUsd(d))}</td>
                  <td className="px-3 py-2 sm:px-4">
                    {(d.signupsWaitlist ?? 0) + (d.signupsReport ?? 0) + (d.reportEmails ?? 0) + (d.signupsMonitoring ?? 0) + (d.signupsApi ?? 0)}
                  </td>
                </tr>
              ))}
              {!days.length && (
                <tr>
                  <td className="px-4 py-6 text-muted" colSpan={8}>
                    No data yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="mt-12 grid gap-8 lg:grid-cols-2">
        <section>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-xl font-semibold">Latest Quick Checks</h2>
            <a href="/admin/reports?type=quick" className="text-sm text-accent underline">
              All →
            </a>
          </div>
          <ul className="mt-4 divide-y divide-line rounded-2xl border border-line bg-surface text-sm">
            {checks.docs.map((c) => (
              <li key={c.id} className="px-4 py-2">
                <div className="flex items-baseline justify-between gap-3">
                  <a href={`/report/${c.id}`} className="min-w-0 break-all text-accent underline">
                    {c.get("domain")}
                  </a>
                  <span className="shrink-0 text-muted tabular-nums">{c.get("analysis.riskScore") ?? "–"}/100</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted tabular-nums">
                  <HitBadge doc={c} />
                  <GscBadge doc={c} connected={gscChecks.has(c.id)} />
                  {c.get("source") === "api" && <span>API</span>}
                  <span>{c.get("createdAt")?.toDate().toISOString().slice(0, 16).replace("T", " ")}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
        <section>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-xl font-semibold">Latest Deep Reports</h2>
            <a href="/admin/reports?type=deep" className="text-sm text-accent underline">
              All →
            </a>
          </div>
          <TestDeepForm />
          <ul className="mt-4 divide-y divide-line rounded-2xl border border-line bg-surface text-sm">
            {paidDeeps.map((d) => (
              <li key={d.id} className="px-4 py-2">
                <div className="flex items-baseline justify-between gap-3">
                  <a href={`/deep/${d.id}`} className="min-w-0 break-all text-accent underline">
                    {d.get("domain")}
                  </a>
                  {(d.get("status") === "done" || d.get("status") === "failed") && <RerunDeepButton id={d.id} />}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted tabular-nums">
                  <DropBadge doc={d} />
                  <HitBadge doc={d} />
                  <GscBadge doc={d} connected={d.get("gsc") != null} />
                  <span>
                    {d.get("test") ? "test · " : d.get("source") === "api" ? "API · " : d.get("source") === "monitoring" || d.get("siteId") ? "Monitoring · " : ""}
                    {d.get("status")}
                    {d.get("refunded") ? " · refunded" : ""}
                    {d.get("status") === "done" && typeof d.get("pagesCrawled") === "number" ? ` · ${d.get("pagesCrawled")} p.` : ""}
                    {d.get("status") === "done" && d.get("analysis.riskScore") != null ? ` · ${d.get("analysis.riskScore")}/100` : ""}
                  </span>
                  {d.get("email") ? <span className="break-all">{d.get("email")}</span> : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
        <section className="lg:col-span-2">
          <h2 className="text-xl font-semibold">Latest traffic drop checks</h2>
          <p className="mt-1 text-sm text-muted">
            No site is recorded (the page promises it): only the time, export or Search Console, the result and whether the visit came from Google Ads. Kept {DROP_CHECK_DAYS} days.
          </p>
          <ul className="mt-4 divide-y divide-line rounded-2xl border border-line bg-surface text-sm">
            {dropChecks.docs.length === 0 && <li className="px-4 py-2 text-muted">None yet. Checks made before this list existed weren&apos;t recorded.</li>}
            {dropChecks.docs.map((d) => (
              <li key={d.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2 tabular-nums">
                <span className="text-muted">{d.get("createdAt")?.toDate().toISOString().slice(0, 16).replace("T", " ")}</span>
                <span>{d.get("via") === "gsc" ? "Search Console" : "Export"}</span>
                <span className={d.get("kind") === "drop" ? "font-semibold text-accent" : ""}>
                  {d.get("result") === "failed" ? `failed${d.get("kind") ? ` · ${DROP_KIND_LABELS[d.get("kind") as DropKind]}` : ""}` : d.get("kind") ? DROP_KIND_LABELS[d.get("kind") as DropKind] : "–"}
                </span>
                {d.get("result") === "offered" && <span className="text-xs text-muted">Deep Report offered</span>}
                {d.get("ads") && <span className="rounded bg-accent/10 px-1.5 text-xs text-accent">Google Ads</span>}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
