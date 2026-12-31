import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import type { ReactNode } from "react";
import { Suspense } from "react";
import { connection } from "next/server";
import type { Timestamp } from "firebase-admin/firestore";
import { AdminPage, AdminSkeleton } from "../ui";
import { db } from "@/lib/firebase-admin";
import { Badge, DropBadge, GscBadge, HitBadge } from "../badges";
import { RerunDeepButton } from "../rerun-deep-button";
import { PendingDot } from "../nav";
import { SubmitButton } from "../submit-button";
import { INPUT } from "../ui";

export const metadata: Metadata = { title: "Admin · All reports", robots: { index: false, follow: false } };

// Every report we can find again, newest first:
//   checks                       Quick Checks (site, or API/MCP with source "api")
//   deepReports                  Deep Reports: site, API/MCP, admin tests, Monitoring analyses, unpaid checkouts
//   monitoredSites/{id}/runs     Monitoring action checks (re-crawl of the pages of a ticked action)
// The latest WINDOW of each is read, then filtered here (no composite index needed). A search on
// an exact domain also reads that domain's older reports.

const WINDOW = 1000;
const PER_PAGE = 50;

const KINDS = {
  quick: "Quick Check",
  "quick-api": "Quick Check · API/MCP",
  deep: "Deep Report",
  "deep-api": "Deep Report · API/MCP",
  "deep-test": "Deep Report · test",
  monitoring: "Monitoring analysis",
  "monitoring-check": "Monitoring action check",
  unpaid: "Unpaid checkout",
} as const;
type Kind = keyof typeof KINDS;
const isKind = (k: string): k is Kind => k in KINDS;

const KIND_CLS: Record<Kind, string> = {
  quick: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  "quick-api": "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  deep: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  "deep-api": "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  "deep-test": "bg-stone-500/10 text-muted",
  monitoring: "bg-teal-500/10 text-teal-700 dark:text-teal-300",
  "monitoring-check": "bg-teal-500/10 text-teal-700 dark:text-teal-300",
  unpaid: "bg-stone-500/10 text-muted",
};

type Row = {
  kind: Kind;
  id: string;
  domain: string;
  href: string;
  at: number;
  score: string;
  who: string;
  pages: string;
  badges: ReactNode;
  rerun?: boolean;
};

// Only what the list shows: a full Deep Report doc is large (analysis, URLs, Search Console data).
const COMMON = ["domain", "createdAt", "source", "accountId", "analysis.riskScore", "hitAnswer", "gscStarts", "gscFailure"];
const CHECK_FIELDS = [...COMMON, "pagesAnalyzed", "robotsBlocked", "gscConnectedAt"];
const DEEP_FIELDS = [
  ...COMMON,
  ...["status", "test", "siteId", "previousDeepId", "email", "maxPages", "pagesCrawled", "refunded", "private", "rerunAt", "gsc.property", "retryOf", "fromTrafficDrop"],
];

type Snap = FirebaseFirestore.QueryDocumentSnapshot;
const ms = (t: Timestamp | null | undefined) => t?.toMillis?.() ?? 0;
const when = (t: number) => (t ? new Date(t).toISOString().slice(0, 16).replace("T", " ") : "–");

function deepKind(d: Snap): Kind {
  if (d.get("status") === "awaiting_payment") return "unpaid";
  if (d.get("test")) return "deep-test";
  if (d.get("source") === "api") return "deep-api";
  if (d.get("source") === "monitoring" || d.get("siteId")) return "monitoring";
  return "deep";
}

export default function ReportsPage({ searchParams }: PageProps<"/admin/reports">) {
  return (
    <AdminPage title="All reports" wide>
      <Suspense fallback={<AdminSkeleton rows={10} />}>
        <Reports searchParams={searchParams} />
      </Suspense>
    </AdminPage>
  );
}

async function Reports({ searchParams }: { searchParams: PageProps<"/admin/reports">["searchParams"] }) {
  await connection();
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const typeParam = one(sp.type);
  // A pasted URL works too: keep its host.
  const q = one(sp.q).trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
  const page = Math.max(1, Number.parseInt(one(sp.page), 10) || 1);
  // Filters overlap on purpose: a Deep Report bought through the API is under "Deep Reports" and "API / MCP".
  const GROUPS: Record<string, Kind[]> = {
    quick: ["quick", "quick-api"],
    deep: ["deep", "deep-api", "deep-test", "monitoring"],
    api: ["quick-api", "deep-api"],
    monitoring: ["monitoring", "monitoring-check"],
  };
  const wanted: Kind[] | null = GROUPS[typeParam] ?? (isKind(typeParam) ? [typeParam] : null);

  const domainQuery = /^[a-z0-9.-]+\.[a-z]{2,}$/.test(q) ? q : null;
  const [checkSnap, deepSnap, siteSnap, waitSnap, importSnap, acctSnap, oldChecks, oldDeeps] = await Promise.all([
    db().collection("checks").select(...CHECK_FIELDS).orderBy("createdAt", "desc").limit(WINDOW).get(),
    db().collection("deepReports").select(...DEEP_FIELDS).orderBy("createdAt", "desc").limit(WINDOW).get(),
    db().collection("monitoredSites").select("domain", "email").get(),
    // Quick Check emails are only stored hashed on the check: the clear address is on the waitlist entry.
    db().collection("waitlist").select("email", "checkIds").get(),
    db().collection("gscImports").select("checkId").get(),
    db().collection("apiAccounts").select("name", "email").get(),
    domainQuery ? db().collection("checks").select(...CHECK_FIELDS).where("domain", "==", domainQuery).get() : null,
    domainQuery ? db().collection("deepReports").select(...DEEP_FIELDS).where("domain", "==", domainQuery).get() : null,
  ]);
  const runs = await Promise.all(
    siteSnap.docs.map((s) => s.ref.collection("runs").select("at", "status", "label", "totalPages").orderBy("at", "desc").limit(200).get().then((r) => [s, r] as const)),
  );

  const emailOfCheck = new Map<string, string>();
  for (const w of waitSnap.docs) for (const id of (w.get("checkIds") as string[] | undefined) ?? []) emailOfCheck.set(id, w.get("email"));
  const gscChecks = new Set(importSnap.docs.map((d) => d.get("checkId") as string));
  const accountName = new Map(acctSnap.docs.map((a) => [a.id, (a.get("name") as string) || (a.get("email") as string) || a.id]));

  const seen = new Set<string>();
  const uniq = (docs: Snap[]) => docs.filter((d) => !seen.has(d.ref.path) && seen.add(d.ref.path));
  const rows: Row[] = [];

  for (const c of uniq([...checkSnap.docs, ...(oldChecks?.docs ?? [])])) {
    const api = c.get("source") === "api";
    const score = c.get("analysis.riskScore");
    rows.push({
      kind: api ? "quick-api" : "quick",
      id: c.id,
      domain: c.get("domain") ?? "?",
      href: `/report/${c.id}`,
      at: ms(c.get("createdAt")),
      score: c.get("robotsBlocked") ? "robots.txt" : score != null ? `${score}/100` : "–",
      who: api ? `API: ${accountName.get(c.get("accountId")) ?? c.get("accountId")}` : (emailOfCheck.get(c.id) ?? ""),
      pages: typeof c.get("pagesAnalyzed") === "number" ? String(c.get("pagesAnalyzed")) : "–",
      badges: (
        <>
          <HitBadge doc={c} />
          <GscBadge doc={c} connected={!!c.get("gscConnectedAt") || gscChecks.has(c.id)} />
        </>
      ),
    });
  }

  const deepDocs = uniq([...deepSnap.docs, ...(oldDeeps?.docs ?? [])]);
  // A failed report bought again after "Test access again": the new report names it in retryOf.
  const boughtAgain = new Map<string, string>();
  for (const d of deepDocs) {
    const of = d.get("retryOf") as string | undefined;
    if (of && d.get("status") !== "awaiting_payment") boughtAgain.set(of, d.id);
  }
  for (const d of deepDocs) {
    const kind = deepKind(d);
    const status = d.get("status") as string;
    const score = d.get("analysis.riskScore");
    const crawled = d.get("pagesCrawled");
    const max = d.get("maxPages") ?? 500;
    rows.push({
      kind,
      id: d.id,
      domain: d.get("domain") ?? "?",
      href: `/deep/${d.id}`,
      at: ms(d.get("createdAt")),
      score: status === "done" && score != null ? `${score}/100` : status.replaceAll("_", " "),
      who:
        kind === "deep-api"
          ? `API: ${accountName.get(d.get("accountId")) ?? d.get("accountId") ?? "?"}`
          : ((d.get("email") as string | undefined) ?? ""),
      pages: typeof crawled === "number" && status !== "awaiting_payment" ? `${crawled} / ${max}` : `max ${max}`,
      badges: (
        <>
          <DropBadge doc={d} />
          <HitBadge doc={d} />
          <GscBadge doc={d} connected={d.get("gsc.property") != null} />
          {d.get("refunded") && <Badge label="refunded" cls="bg-red-500/10 text-red-700 dark:text-red-300" />}
          {d.get("private") && <Badge label="private" title="Only the buyer (and admins) can open it" cls="bg-stone-500/10 text-muted" />}
          {d.get("rerunAt") && <Badge label="rerun" title="Run again from /admin" cls="bg-stone-500/10 text-muted" />}
          {d.get("retryOf") && kind !== "unpaid" && (
            <Link href={`/deep/${d.get("retryOf")}`} title="Bought again after this site's earlier report failed behind a firewall">
              <Badge label="bought again ← failed report" cls="bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" />
            </Link>
          )}
          {boughtAgain.has(d.id) && (
            <Link href={`/deep/${boughtAgain.get(d.id)}`} title="The buyer let SpamlyzeBot in and bought a new report">
              <Badge label="bought again →" cls="bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" />
            </Link>
          )}
          {d.get("previousDeepId") && <Badge label="follow-up" title="Follow-up of a Monitoring site" cls="bg-stone-500/10 text-muted" />}
        </>
      ),
      rerun: status === "done" || status === "failed",
    });
  }

  for (const [site, snap] of runs) {
    for (const r of snap.docs) {
      const total = r.get("totalPages");
      rows.push({
        kind: "monitoring-check",
        id: r.id,
        domain: site.get("domain") ?? "?",
        href: `/admin/monitoring#site-${site.id}`,
        at: ms(r.get("at")),
        score: String(r.get("status") ?? "–").replaceAll("_", " "),
        who: (site.get("email") as string | undefined) ?? "",
        pages: typeof total === "number" ? String(total) : "–",
        badges: r.get("label") ? <span className="text-xs text-muted">{r.get("label")}</span> : null,
      });
    }
  }

  rows.sort((a, b) => b.at - a.at);
  const searched = q ? rows.filter((r) => r.domain.toLowerCase().includes(q) || r.who.toLowerCase().includes(q)) : rows;
  const counts = new Map<Kind, number>();
  for (const r of searched) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1);
  // Unpaid checkouts are noise in "All": only shown when asked for.
  const filtered = searched.filter((r) => (wanted ? wanted.includes(r.kind) : r.kind !== "unpaid"));
  const pages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const current = Math.min(page, pages);
  const shown = filtered.slice((current - 1) * PER_PAGE, current * PER_PAGE);

  const link = (patch: Record<string, string | number | null>) => {
    const p = new URLSearchParams();
    const merged = { type: typeParam || null, q: q || null, page: null, ...patch } as Record<string, string | number | null>;
    for (const [k, v] of Object.entries(merged)) if (v !== null && v !== "" && !(k === "page" && v === 1)) p.set(k, String(v));
    const s = p.toString();
    return `/admin/reports${s ? `?${s}` : ""}`;
  };
  const sumOf = (kinds: Kind[]) => kinds.reduce((s, k) => s + (counts.get(k) ?? 0), 0);
  const chips: [string, string, number][] = [
    ["", "All", sumOf((Object.keys(KINDS) as Kind[]).filter((k) => k !== "unpaid"))],
    ["quick", "Quick Checks", sumOf(GROUPS.quick)],
    ["deep", "Deep Reports", sumOf(GROUPS.deep)],
    ["api", "API / MCP", sumOf(GROUPS.api)],
    ["deep-test", "Tests", sumOf(["deep-test"])],
    ["monitoring", "Monitoring", sumOf(GROUPS.monitoring)],
    ["unpaid", "Unpaid checkouts", sumOf(["unpaid"])],
  ];

  return (
    <>
      <p className="mt-2 text-sm text-muted">
        Times in UTC. Reads the latest {WINDOW} Quick Checks and {WINDOW} Deep Reports; a search on a full domain (example.com) also finds older ones.
      </p>

      <Form action="/admin/reports" className="mt-5 flex gap-2">
        {typeParam && <input type="hidden" name="type" value={typeParam} />}
        <input
          name="q"
          defaultValue={q}
          placeholder="Search a domain or an email"
          type="search"
          enterKeyHint="search"
          className={`min-w-0 flex-1 rounded-lg bg-surface px-3 py-2 sm:py-2 ${INPUT}`}
        />
        <SubmitButton pendingLabel="Search" className="shrink-0 rounded-lg border border-line px-4 py-2 text-sm">
          Search
        </SubmitButton>
        {q && (
          <Link href={link({ q: null })} className="shrink-0 self-center text-sm text-muted underline">
            Clear
          </Link>
        )}
      </Form>

      <nav className="-mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1 text-sm [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0 [&::-webkit-scrollbar]:hidden">
        {chips.map(([value, label, n]) => {
          const active = value === typeParam || (!value && !wanted);
          return (
            <Link
              key={label}
              href={link({ type: value || null })}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 sm:py-1 ${active ? "border-accent bg-accent/10 font-medium" : "border-line text-muted"}`}
            >
              {label} <span className="tabular-nums">{n}</span>
              <PendingDot />
            </Link>
          );
        })}
      </nav>

      <div className="mt-4 rounded-2xl border border-line bg-surface text-sm">
        <div className="hidden gap-3 border-b border-line px-4 py-2 text-muted md:grid md:grid-cols-[10rem_minmax(0,1fr)_7.5rem_6.5rem_5.5rem_minmax(0,13rem)]">
          <span>Type</span>
          <span>Domain</span>
          <span>Date</span>
          <span>Score / status</span>
          <span>Pages</span>
          <span>Email / client</span>
        </div>
        <ul className="divide-y divide-line">
          {shown.map((r) => (
            <li
              key={`${r.kind}:${r.id}`}
              className="flex flex-col gap-1 px-3.5 py-3 sm:px-4 md:grid md:grid-cols-[10rem_minmax(0,1fr)_7.5rem_6.5rem_5.5rem_minmax(0,13rem)] md:items-start md:gap-3"
            >
              <span>
                <Badge label={KINDS[r.kind]} cls={KIND_CLS[r.kind]} />
              </span>
              <span className="min-w-0">
                <a href={r.href} className="break-all font-medium text-accent underline">
                  {r.domain}
                </a>
                <span className="mt-1 flex flex-wrap items-center gap-1.5">
                  {r.badges}
                  {r.rerun && <RerunDeepButton id={r.id} />}
                </span>
              </span>
              {/* One line on a phone (date · score · pages), three columns from md up. */}
              <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs tabular-nums md:contents md:text-sm">
                <span className="text-muted">{when(r.at)}</span>
                <span>{r.score}</span>
                <span>
                  {r.pages}
                  {r.pages !== "–" && <span className="text-muted md:hidden"> pages</span>}
                </span>
              </span>
              <span className={`min-w-0 break-all text-xs text-muted md:text-sm ${r.who ? "" : "max-md:hidden"}`}>{r.who || "–"}</span>
            </li>
          ))}
          {!shown.length && <li className="px-4 py-6 text-muted">No report found.</li>}
        </ul>
      </div>

      {pages > 1 && (
        <nav className="mt-4 flex flex-wrap items-center gap-3 text-sm">
          {current > 1 && (
            <Link href={link({ page: current - 1 })} className="inline-flex items-center gap-1.5 py-1 text-accent underline">
              ← Newer
              <PendingDot />
            </Link>
          )}
          <span className="text-muted tabular-nums">
            Page {current} of {pages} · {filtered.length} reports
          </span>
          {current < pages && (
            <Link href={link({ page: current + 1 })} className="inline-flex items-center gap-1.5 py-1 text-accent underline">
              Older →
              <PendingDot />
            </Link>
          )}
        </nav>
      )}
    </>
  );
}
