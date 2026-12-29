import type { ReactNode } from "react";
import type { SearchSignals, IndexCoverage } from "@/lib/gsc/signals";
import type { DomainHistory } from "@/lib/check/domain-history";
import { isMassPublishing, type PublishingPace } from "@/lib/deep/publishing";

/**
 * Deep Report, after the traffic chart: what Search Console says beyond clicks per update.
 * Your own name, searches that point to a hack, and sitemap pages Google never shows.
 */

/** Above this share of impressions, "suspicious" searches are simply what the site is about (or its language). */
const SUSPICIOUS_MAX_SHARE = 0.3;

const n = (x: number) => x.toLocaleString("en-US");
const sign = (x: number | null) => (x == null ? "n/a" : `${x > 0 ? "+" : ""}${Math.round(x)}%`);
const path = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}` || "/";
  } catch {
    return url;
  }
};

function Card({ title, tone, wide, children }: { title: string; tone?: "bad" | "ok"; wide?: boolean; children: ReactNode }) {
  const dot = tone === "bad" ? "bg-red-500" : tone === "ok" ? "bg-emerald-500" : "bg-stone-400";
  return (
    <div className={`min-w-0 break-inside-avoid rounded-2xl border border-line bg-surface p-5 sm:p-6 ${wide ? "lg:col-span-2" : ""}`}>
      <h3 className="flex items-center gap-2 font-semibold">
        <span className={`size-2 shrink-0 rounded-full ${dot}`} aria-hidden />
        {title}
      </h3>
      <div className="mt-2 space-y-3 text-sm leading-6 text-muted">{children}</div>
    </div>
  );
}

function Brand({ brand }: { brand: NonNullable<SearchSignals["brand"]> }) {
  const lost = brand.updates.filter((u) => u.verdict === "lost");
  const measured = brand.updates.filter((u) => u.verdict !== "too_small");
  const m = brand.lastMonth;
  if (!measured.length && m.clicks + m.clicksBefore < 20) {
    return (
      <Card title="Searches for your own name">
        <p>
          Almost nobody searches for &ldquo;{brand.term}&rdquo; yet, so your own name can&apos;t tell us whether Google
          demoted the whole site.
        </p>
      </Card>
    );
  }
  return (
    <Card title="Searches for your own name" tone={lost.length ? "bad" : "ok"} wide>
      <p>
        {lost.length
          ? `Searches for "${brand.term}" dropped after the ${lost.map((u) => u.name).join(" and the ")}. When a site loses its own name, Google usually demoted it as a whole: check Search Console's Manual actions report too.`
          : `Searches for "${brand.term}" held up through Google's updates: Google still sees you as the answer for your own name.`}
      </p>
      {measured.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[20rem] text-left text-xs tabular-nums sm:text-sm">
            <thead className="text-xs uppercase tracking-wide">
              <tr>
                <th className="py-1 pr-3 font-medium">Update</th>
                <th className="py-1 pr-3 font-medium">Brand clicks a day</th>
                <th className="py-1 font-medium">Position</th>
              </tr>
            </thead>
            <tbody>
              {measured.slice(0, 6).map((u) => (
                <tr key={u.name} className={`border-t border-line ${u.verdict === "lost" ? "text-red-700 dark:text-red-300" : ""}`}>
                  <td className="py-1.5 pr-3 text-foreground">{u.name}</td>
                  <td className="py-1.5 pr-3">
                    {u.clicksBefore} → {u.clicksAfter} <span className="text-xs">({sign(u.clicksChangePct)})</span>
                  </td>
                  <td className="py-1.5">
                    {u.positionBefore ?? "n/a"} → {u.positionAfter ?? "n/a"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs">
        Last 28 days: {n(m.clicks)} brand clicks ({sign(m.changePct)} on the 28 days before)
        {brand.shareOfClicks != null ? `, ${Math.round(brand.shareOfClicks * 100)}% of your clicks over 90 days` : ""}.
      </p>
    </Card>
  );
}

function Suspicious({ s }: { s: SearchSignals["suspicious"] }) {
  if (!s.queries) {
    return (
      <Card title="Signs of hacked content" tone="ok">
        <p>No casino, pharma, adult or foreign-script searches showed your pages over the last 90 days.</p>
      </Card>
    );
  }
  return (
    <Card title="Signs of hacked content" tone="bad">
      <p>
        {n(s.queries)} {s.queries === 1 ? "search" : "searches"} you probably never targeted showed {n(s.pages)}{" "}
        {s.pages === 1 ? "page" : "pages"} of your site ({n(s.impressions)} impressions in 90 days). Hackers often inject
        pages like these: check them, and Search Console&apos;s Security issues report.
      </p>
      <ul className="space-y-1">
        {s.rows.slice(0, 8).map((r) => (
          <li key={`${r.query}|${r.url}`} className="border-t border-line pt-1.5">
            <span className="block font-medium text-foreground">&ldquo;{r.query}&rdquo;</span>
            <a href={r.url} rel="nofollow noopener" target="_blank" className="break-all underline">
              {path(r.url)}
            </a>
            <span className="tabular-nums"> · {n(r.impressions)} impressions</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Coverage({ c, inspection }: { c: IndexCoverage; inspection?: SearchSignals["inspection"] }) {
  const share = Math.round(c.withoutImpressionsShare * 100);
  const about = c.approximate ? "about " : "";
  const sections = c.sections.filter((s) => s.withoutImpressions > 0 && s.pages >= 5).slice(0, 5);
  return (
    <Card title="Pages Google doesn't show" tone={share >= 40 ? "bad" : share <= 15 ? "ok" : undefined}>
      <p>
        {about}
        {n(c.withoutImpressions)} of the {n(c.sitemapPages)} pages {c.sitemapSampled ? "we read from" : "in"} your sitemap ({share}%) had
        no impression at all in Google over the last 90 days.
        {share >= 40 ? " Google indexes or ranks few of them: a common sign of pages it judges thin or mass-produced." : ""}
      </p>
      {sections.length > 0 && (
        <ul className="space-y-1 tabular-nums">
          {sections.map((s) => (
            <li key={s.section}>
              <span className="font-medium text-foreground">{s.section}</span>: {n(s.withoutImpressions)} of {n(s.pages)} never shown
            </li>
          ))}
        </ul>
      )}
      {inspection && inspection.inspected > 0 && (
        <p>
          We asked Google about {inspection.inspected} of them:{" "}
          {inspection.states
            .slice(0, 3)
            .map((x) => `${n(x.pages)} "${x.state}"`)
            .join(", ")}
          .
          {inspection.states[0]?.state.startsWith("Crawled")
            ? " Google read these pages and chose not to index them: it doesn't find them useful enough."
            : ""}
        </p>
      )}
      {c.outsideSitemap != null && c.outsideSitemap > 0 && (
        <p>
          {n(c.outsideSitemap)} {c.outsideSitemap === 1 ? "page" : "pages"} Google showed {c.outsideSitemap === 1 ? "isn't" : "aren't"} in your
          sitemap, for example{" "}
          {c.topOutside.slice(0, 3).map((p, i) => (
            <span key={p.url}>
              {i > 0 && ", "}
              <a href={p.url} rel="nofollow noopener" target="_blank" className="break-all underline">
                {path(p.url)}
              </a>
            </span>
          ))}
          . Old pages you forgot, or pages someone else added.
        </p>
      )}
    </Card>
  );
}

function History({ h }: { h: Extract<DomainHistory, { status: "found" }> }) {
  const shown = h.snapshots.filter((x) => x.title || x.h1 || x.description);
  return (
    <Card title="Your domain's past" tone={h.gaps.length ? "bad" : undefined}>
      <p>
        The Internet Archive has kept your homepage since {h.firstSeen.slice(0, 4)}.
        {h.gaps.map((g) => ` Nothing was archived from ${g.from} to ${g.to}: the domain may have lapsed then.`).join("")}{" "}
        A domain bought for its old reputation and reused for unrelated content falls under Google&apos;s expired domain abuse
        policy: our verdict is in the expired domain signal above.
      </p>
      {shown.length > 0 && (
        <ul className="space-y-1.5">
          {shown.map((x) => (
            <li key={x.date} className="border-t border-line pt-1.5">
              <span className="font-medium tabular-nums text-foreground">{x.year}</span>: {x.title || x.h1}
              {x.description && <span className="block text-xs">{x.description}</span>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const fmtDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function Pace({ p }: { p: PublishingPace }) {
  const mass = isMassPublishing(p.burst);
  const max = Math.max(...p.monthly.map((m) => m.pages), 1);
  const b = p.burst;
  return (
    <Card title="Publishing pace" tone={mass ? "bad" : "ok"}>
      <p>
        {mass && b
          ? `${n(b.pages)} pages of your sitemap were published or updated between ${fmtDay(b.from)} and ${fmtDay(b.to)}, against about ${n(Math.round(b.usualPer30Days))} in a usual month before. A wave of pages on one template in a few weeks is what Google's scaled content policy looks for.`
          : "No sudden wave of new pages in your sitemap: your publishing pace looks steady."}
      </p>
      <div className="flex h-16 items-end gap-0.5" role="img" aria-label="Pages published or updated per month, last 24 months">
        {p.monthly.map((m) => (
          <span
            key={m.month}
            title={`${m.month}: ${m.pages}`}
            className="flex-1 rounded-t-sm bg-accent/60"
            style={{ height: `${Math.max(2, (m.pages / max) * 100)}%` }}
          />
        ))}
      </div>
      <p className="flex justify-between text-xs">
        <span>{p.monthly[0].month}</span>
        <span>Pages per month, from your sitemap dates</span>
        <span>{p.monthly[p.monthly.length - 1].month}</span>
      </p>
      {mass && b && b.sections.length > 0 && (
        <p className="text-xs">
          Mostly in {b.sections.slice(0, 3).map((x) => `${x.section} (${n(x.pages)})`).join(", ")}.
        </p>
      )}
    </Card>
  );
}

export function SearchSignalsSection({
  signals,
  coverage,
  history,
  pace,
}: {
  signals?: SearchSignals;
  coverage?: IndexCoverage;
  history?: DomainHistory;
  pace?: PublishingPace | null;
}) {
  const past = history?.status === "found" ? history : null;
  const steady = pace && !pace.sameDate ? pace : null;
  if (!signals && !coverage && !past && !steady) return null;
  const suspicious = signals && (signals.suspicious.shareOfImpressions ?? 0) <= SUSPICIOUS_MAX_SHARE ? signals.suspicious : null;
  return (
    <section id="search-signals" className="mt-12 scroll-mt-16">
      <h2 className="break-after-avoid text-2xl font-semibold tracking-tight">Other spam traces</h2>
      <p className="mt-2 text-sm text-muted">
        {signals || coverage
          ? "What your Search Console data, your sitemap dates and your domain's past say, beyond the pages we reviewed."
          : "What your sitemap dates and your domain's past say, beyond the pages we reviewed."}
      </p>
      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        {signals?.brand && <Brand brand={signals.brand} />}
        {suspicious && <Suspicious s={suspicious} />}
        {coverage && <Coverage c={coverage} inspection={signals?.inspection} />}
        {steady && <Pace p={steady} />}
        {past && <History h={past} />}
      </div>
    </section>
  );
}
