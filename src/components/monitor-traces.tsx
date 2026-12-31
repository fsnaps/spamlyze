import Link from "next/link";
import { Chevron } from "@/components/deep-report-parts";
import { GSC_MESSAGES } from "@/components/gsc-section";
import type { Trace } from "@/lib/deep/traces";

const MESSAGES: Record<string, string> = {
  connected: "Search Console connected. Your figures and your action plan are up to date with it.",
  figures: "Your Search Console figures are up to date. Your action plan stays as it is for now: the next full check will use them.",
  busy: "A full check of your site is running. You can refresh Search Console once it is done.",
};

const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function TraceList({ traces }: { traces: Trace[] }) {
  return (
    <ul className="divide-y divide-line">
      {traces.map((t) => (
        <li key={t.id} className="flex items-start gap-3 py-2.5 text-sm">
          <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${t.warning ? "bg-red-500" : "bg-emerald-500"}`} />
          <span className="min-w-0 sm:flex sm:gap-3">
            <span className="block font-medium sm:w-52 sm:shrink-0">{t.title}</span>
            <span className="block text-muted">{t.text}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Monitoring dashboard: the report's "Other spam traces", warnings first and the rest folded, with how old the
 * Search Console data is and the button to read it again.
 */
export function MonitorTraces({
  siteId,
  deepId,
  traces,
  importedAt,
  canConnect,
  result,
  drop,
}: {
  siteId: string;
  deepId: string;
  traces: Trace[];
  /** When Search Console was last read. Null: never connected. */
  importedAt: string | null;
  canConnect: boolean;
  /** One sentence when clicks fell and are still down. */
  drop?: string;
  /** What came back from Google (?gsc=). */
  result?: string;
}) {
  const message = result ? (MESSAGES[result] ?? GSC_MESSAGES[result]) : undefined;
  if (!traces.length && !canConnect && !message) return null;
  const warnings = traces.filter((t) => t.warning);
  const fine = traces.filter((t) => !t.warning);
  // A plain link would be prefetched or handled by the router: this one leaves for Google.
  const connect = `/api/gsc/connect?site=${siteId}`;
  return (
    <section id="search-console" className="mt-8 scroll-mt-4 rounded-2xl border border-line bg-surface p-4 sm:p-5 print:hidden">
      {message && (
        <p role="status" className="mb-4 rounded-xl border border-line bg-background px-4 py-3 text-sm">
          {message}
        </p>
      )}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-lg font-semibold tracking-tight">Other spam traces</h2>
        {traces.length > 0 && (
          <Link href={`/deep/${deepId}#search-signals`} className="text-sm underline underline-offset-4 hover:text-foreground">
            See details
          </Link>
        )}
      </div>
      {drop && (
        <p className="mt-2 text-sm">
          <span className="font-medium">Traffic drop.</span> <span className="text-muted">{drop}</span>{" "}
          <Link href={`/deep/${deepId}#traffic-drop`} className="underline underline-offset-4 hover:text-foreground">
            Possible causes
          </Link>
        </p>
      )}
      {warnings.length > 0 && (
        <div className="mt-1">
          <TraceList traces={warnings} />
        </div>
      )}
      {fine.length > 0 && (
        <details className="group mt-1">
          <summary className="flex cursor-pointer list-none items-center gap-2 py-2 text-sm text-muted [&::-webkit-details-marker]:hidden">
            <span aria-hidden className="size-2 shrink-0 rounded-full bg-emerald-500" />
            <span className="ml-1">
              {warnings.length ? `${fine.length} ${fine.length === 1 ? "other looks" : "others look"} fine` : "Nothing unusual in what we looked at"}
            </span>
            <Chevron />
          </summary>
          <TraceList traces={fine} />
        </details>
      )}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-line pt-3 text-sm">
        {importedAt ? (
          <>
            <p className="text-muted">Search Console data from {fmtDay(importedAt)}</p>
            {canConnect && (
              <a href={connect} className="rounded-full border border-line px-4 py-1.5 font-semibold transition hover:border-foreground/40">
                Refresh
              </a>
            )}
          </>
        ) : (
          canConnect && (
            <>
              <p className="max-w-[60ch] text-muted">
                Connect Search Console for a much better plan: your real traffic, searches for your name, hacked pages and pages Google
                doesn&apos;t show.
              </p>
              <a href={connect} className="rounded-full bg-accent px-4 py-2 font-semibold text-white">
                Connect Search Console
              </a>
            </>
          )
        )}
      </div>
    </section>
  );
}
