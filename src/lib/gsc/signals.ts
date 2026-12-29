import "server-only";
import { gunzipSync, gzipSync } from "node:zlib";
import { pageKey, query, windows, type GscData, type Row } from "./data";

/**
 * Search Console signals for the Deep Report, read once when the owner connects (the token isn't kept):
 * - brand: searches for the site's own name, before and after each update. A site that stops ranking
 *   for its own name is the clearest sign of a spam action.
 * - suspicious queries: casino, pharma, adult or foreign-script searches that bring impressions to
 *   pages of the site, the usual trace of hacked or injected content.
 * - pages: every page with impressions over the last 90 days, compared with the sitemap later
 *   (indexCoverage) to find sitemap pages Google never shows and shown pages missing from the sitemap.
 */

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const day = (s: string) => Date.parse(`${s}T00:00:00Z`);
const round = (n: number, digits = 0) => Math.round(n * 10 ** digits) / 10 ** digits;
const pct = (a: number, b: number) => (a > 0 ? round(((b - a) / a) * 100, 1) : null);

export const RECENT_DAYS = 90;
/** Pages with impressions kept for the sitemap comparison. Past it, "no impressions" is a ceiling. */
export const MAX_GSC_PAGES = 10_000;
const BRAND_WEEKS = 26;
const SUSPICIOUS_ROWS = 30;

export type BrandUpdate = {
  name: string;
  kind: string;
  /** Brand clicks and impressions per day, before and after. */
  clicksBefore: number;
  clicksAfter: number;
  clicksChangePct: number | null;
  impressionsChangePct: number | null;
  positionBefore: number | null;
  positionAfter: number | null;
  /** lost: brand searches dropped sharply or the site fell for its own name. */
  verdict: "lost" | "stable" | "too_small";
};

export type SearchSignals = {
  /** Last day of data and how far back the "recent" figures go. */
  recent: { from: string; to: string };
  brand: {
    /** The name we looked for, as typed in searches (spaces, dots and hyphens allowed between letters). */
    term: string;
    /** Share of all clicks over the recent window that came from brand searches. */
    shareOfClicks: number | null;
    weekly: { weekFrom: string; clicks: number; impressions: number; position: number | null }[];
    updates: BrandUpdate[];
    /** Last 28 days against the 28 before. */
    lastMonth: { clicks: number; clicksBefore: number; changePct: number | null; position: number | null; positionBefore: number | null };
    topQueries: { query: string; clicks: number; impressions: number; position: number }[];
  } | null;
  suspicious: {
    /** Searches matched, over the recent window. */
    queries: number;
    pages: number;
    impressions: number;
    /** Their share of all the site's impressions: high means the site is simply about this topic or in this script. */
    shareOfImpressions: number | null;
    rows: { query: string; url: string; clicks: number; impressions: number }[];
  };
  /** Pages with impressions over the recent window (at most MAX_GSC_PAGES kept). */
  pagesWithImpressions: number;
  pagesCapped: boolean;
  /** How Google sees a sample of sitemap pages with no impression (URL Inspection API). */
  inspection?: Inspection | null;
};

/** A compact list of pages with impressions: [pageKey, clicks, impressions]. */
export type GscPageRow = [string, number, number];

/** The site's own name as people type it: "find-my-school.co.uk" → "findmyschool". Null when too short to mean anything. */
export function brandTerm(domain: string): string | null {
  const labels = domain.toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
  if (labels.length < 2) return null;
  labels.pop();
  if (labels.length > 1 && /^(co|com|org|net|ac|gov|edu|ne|or|gv|ltd|plc)$/.test(labels[labels.length - 1])) labels.pop();
  const name = (labels[labels.length - 1] ?? "").replace(/[^a-z0-9]/g, "");
  return name.length >= 4 ? name : null;
}

/** RE2 pattern (Search Console's includingRegex) matching the brand with optional separators. */
export function brandRegex(term: string): string {
  return term.split("").join("[ .\\-_]?");
}

/**
 * Hacked or injected content: gambling, pharma and adult searches, and searches in a script the site
 * likely doesn't use. RE2 syntax; Search Console matches it case-insensitively with (?i).
 */
export const SUSPICIOUS_REGEX =
  "(?i)(casino|\\bslots?\\b|slot gacor|judi|togel|poker|sportsbook|betting|1xbet|bet365|viagra|cialis|levitra|kamagra|sildenafil|tadalafil|pharmacy|xanax|tramadol|phentermine|oxycodone|\\bporn|\\bxxx\\b|\\bsex\\b|escort|hentai|payday loan|replica (watch|bag)|essay writing service|\\p{Hiragana}|\\p{Katakana}|\\p{Han}|\\p{Hangul}|\\p{Cyrillic}|\\p{Thai})";

const filter = (expression: string) => [{ filters: [{ dimension: "query", operator: "includingRegex", expression }] }];

type Daily = { d: string; c: number; i: number; p: number | null };

function sumWindow(points: Daily[], from: number, to: number) {
  const inRange = points.filter((p) => day(p.d) >= from && day(p.d) <= to);
  const n = Math.max(1, Math.round((to - from) / DAY) + 1);
  const clicks = inRange.reduce((s, p) => s + p.c, 0);
  const impressions = inRange.reduce((s, p) => s + p.i, 0);
  const weighted = inRange.filter((p) => p.p != null && p.i > 0);
  const w = weighted.reduce((s, p) => s + p.i, 0);
  return {
    clicksPerDay: clicks / n,
    impressionsPerDay: impressions / n,
    clicks,
    position: w > 0 ? round(weighted.reduce((s, p) => s + p.p! * p.i, 0) / w, 1) : null,
  };
}

function brandVerdict(before: ReturnType<typeof sumWindow>, after: ReturnType<typeof sumWindow>): BrandUpdate["verdict"] {
  if (before.clicksPerDay < 1 && before.impressionsPerDay < 10) return "too_small";
  const clicks = before.clicksPerDay > 0 ? (after.clicksPerDay - before.clicksPerDay) / before.clicksPerDay : 0;
  const fell = before.position != null && after.position != null && before.position <= 3 && after.position - before.position >= 3;
  return clicks <= -0.4 || fell ? "lost" : "stable";
}

/**
 * Brand searches, suspicious queries and the pages with impressions, for a Deep Report.
 * About 5 Search Console calls. `gsc` is what importSearchData returned for the same property.
 */
export async function importSearchSignals(
  token: string,
  property: string,
  domain: string,
  gsc: GscData,
): Promise<{ signals: SearchSignals; pages: GscPageRow[] }> {
  const endDate = Date.now() - 3 * DAY;
  const lastDay = gsc.daily.length ? day(gsc.daily[gsc.daily.length - 1].d) : endDate;
  const recentFrom = lastDay - (RECENT_DAYS - 1) * DAY;
  const recent = { from: iso(recentFrom), to: iso(lastDay) };
  const term = brandTerm(domain);

  const [brandRows, topBrand, suspiciousRows, pageRows] = await Promise.all([
    term
      ? query(token, property, { startDate: iso(day(gsc.daily[0]?.d ?? iso(endDate))), endDate: iso(lastDay), dimensions: ["date"], dimensionFilterGroups: filter(`(?i)${brandRegex(term)}`), rowLimit: 25_000 })
      : Promise.resolve([] as Row[]),
    term
      ? query(token, property, { startDate: iso(lastDay - 27 * DAY), endDate: iso(lastDay), dimensions: ["query"], dimensionFilterGroups: filter(`(?i)${brandRegex(term)}`), rowLimit: 10 })
      : Promise.resolve([] as Row[]),
    query(token, property, { startDate: recent.from, endDate: recent.to, dimensions: ["query", "page"], dimensionFilterGroups: filter(SUSPICIOUS_REGEX), rowLimit: 1000 }),
    query(token, property, { startDate: recent.from, endDate: recent.to, dimensions: ["page"], rowLimit: 25_000 }),
  ]);

  const recentTotals = sumWindow(gsc.daily.map((p) => ({ ...p, p: p.p ?? null })), recentFrom, lastDay);

  let brand: SearchSignals["brand"] = null;
  if (term) {
    const byDay = new Map(brandRows.map((r) => [r.keys[0], r]));
    const daily: Daily[] = gsc.daily.map((p) => {
      const r = byDay.get(p.d);
      return { d: p.d, c: r?.clicks ?? 0, i: r?.impressions ?? 0, p: r?.position ?? null };
    });
    const weekly: NonNullable<SearchSignals["brand"]>["weekly"] = [];
    for (let end = daily.length; end > 0 && weekly.length < BRAND_WEEKS; end -= 7) {
      const chunk = daily.slice(Math.max(0, end - 7), end);
      const s = sumWindow(chunk, day(chunk[0].d), day(chunk[chunk.length - 1].d));
      weekly.unshift({ weekFrom: chunk[0].d, clicks: Math.round(s.clicks), impressions: Math.round(chunk.reduce((t, p) => t + p.i, 0)), position: s.position });
    }
    const updates: BrandUpdate[] = gsc.updates
      .filter((u) => u.kind === "spam" || u.kind === "core")
      .map((u) => {
        const w = windows(u, lastDay);
        const b = sumWindow(daily, w.before.from, w.before.to);
        const a = sumWindow(daily, w.after.from, w.after.to);
        return {
          name: u.name,
          kind: u.kind,
          clicksBefore: round(b.clicksPerDay, 1),
          clicksAfter: round(a.clicksPerDay, 1),
          clicksChangePct: pct(b.clicksPerDay, a.clicksPerDay),
          impressionsChangePct: pct(b.impressionsPerDay, a.impressionsPerDay),
          positionBefore: b.position,
          positionAfter: a.position,
          verdict: brandVerdict(b, a),
        };
      });
    const last = sumWindow(daily, lastDay - 27 * DAY, lastDay);
    const prev = sumWindow(daily, lastDay - 55 * DAY, lastDay - 28 * DAY);
    const recentBrand = sumWindow(daily, recentFrom, lastDay);
    brand = {
      term,
      shareOfClicks: recentTotals.clicks > 0 ? round(recentBrand.clicks / recentTotals.clicks, 3) : null,
      weekly,
      updates,
      lastMonth: { clicks: Math.round(last.clicks), clicksBefore: Math.round(prev.clicks), changePct: pct(prev.clicks, last.clicks), position: last.position, positionBefore: prev.position },
      topQueries: topBrand.map((r) => ({ query: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: round(r.position ?? 0, 1) })),
    };
  }

  const totalImpressions = gsc.daily.filter((p) => day(p.d) >= recentFrom).reduce((s, p) => s + p.i, 0);
  const suspiciousImpressions = suspiciousRows.reduce((s, r) => s + r.impressions, 0);
  const suspicious: SearchSignals["suspicious"] = {
    queries: new Set(suspiciousRows.map((r) => r.keys[0])).size,
    pages: new Set(suspiciousRows.map((r) => pageKey(r.keys[1]))).size,
    impressions: suspiciousImpressions,
    shareOfImpressions: totalImpressions > 0 ? round(Math.min(1, suspiciousImpressions / totalImpressions), 3) : null,
    rows: [...suspiciousRows]
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, SUSPICIOUS_ROWS)
      .map((r) => ({ query: r.keys[0], url: r.keys[1], clicks: r.clicks, impressions: r.impressions })),
  };

  const pages: GscPageRow[] = pageRows
    .filter((r) => r.impressions > 0)
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, MAX_GSC_PAGES)
    .map((r) => [pageKey(r.keys[0]), r.clicks, r.impressions]);

  return {
    signals: { recent, brand, suspicious, pagesWithImpressions: pageRows.length, pagesCapped: pageRows.length > MAX_GSC_PAGES },
    pages,
  };
}

// --- sitemap comparison --------------------------------------------------------------

export const pack = (value: unknown) => gzipSync(Buffer.from(JSON.stringify(value)));
export const unpack = <T>(bytes: Uint8Array | Buffer): T => JSON.parse(gunzipSync(Buffer.from(bytes)).toString("utf8")) as T;

export type IndexCoverage = {
  recent: { from: string; to: string };
  /** Sitemap pages compared: all of them, or a spread sample when the sitemap is very large. */
  sitemapPages: number;
  sitemapSampled: boolean;
  /** Sitemap pages with no impression at all over the recent window. */
  withoutImpressions: number;
  withoutImpressionsShare: number;
  /** True when Search Console had more pages than we keep: some "no impression" pages may have a few. */
  approximate: boolean;
  /** Sections (first path segment) with the most sitemap pages and how many of them Google didn't show. */
  sections: { section: string; pages: number; withoutImpressions: number }[];
  examplesWithout: string[];
  /** Pages Google showed that aren't in the sitemap: forgotten pages, or pages injected by a hack. */
  outsideSitemap: number | null;
  outsideSections: { section: string; pages: number; impressions: number }[];
  topOutside: { url: string; clicks: number; impressions: number }[];
};

const sectionOf = (key: string) => {
  const [host, first] = key.split("/");
  return { host, section: `/${first ?? ""}`.replace(/\?.*$/, "") };
};

/**
 * Sitemap pages against the pages that had impressions. `sitemapKeys` are pageKey()s; `complete`
 * says they are the whole sitemap (pages outside the sitemap can only be counted then).
 */
export function indexCoverage(sitemapKeys: string[], complete: boolean, pages: GscPageRow[], signals: SearchSignals): IndexCoverage | null {
  if (!sitemapKeys.length) return null;
  const shown = new Map(pages.map((p) => [p[0], p]));
  const inSitemap = new Set(sitemapKeys);
  const mainHost = sectionOf(sitemapKeys[0]).host;
  const label = (key: string) => {
    const { host, section } = sectionOf(key);
    return host === mainHost ? section : `${host}${section}`;
  };

  const sections = new Map<string, { pages: number; withoutImpressions: number }>();
  const without: string[] = [];
  for (const key of inSitemap) {
    const s = sections.get(label(key)) ?? { pages: 0, withoutImpressions: 0 };
    s.pages++;
    if (!shown.has(key)) {
      s.withoutImpressions++;
      without.push(key);
    }
    sections.set(label(key), s);
  }

  let outsideSitemap: number | null = null;
  const outsideSections = new Map<string, { pages: number; impressions: number }>();
  const outside: GscPageRow[] = [];
  if (complete) {
    for (const p of pages) {
      if (inSitemap.has(p[0])) continue;
      outside.push(p);
      const s = outsideSections.get(label(p[0])) ?? { pages: 0, impressions: 0 };
      s.pages++;
      s.impressions += p[2];
      outsideSections.set(label(p[0]), s);
    }
    outsideSitemap = outside.length;
  }

  const url = (key: string) => `https://${key}`;
  return {
    recent: signals.recent,
    sitemapPages: inSitemap.size,
    sitemapSampled: !complete,
    withoutImpressions: without.length,
    withoutImpressionsShare: round(without.length / inSitemap.size, 3),
    approximate: signals.pagesCapped,
    sections: [...sections.entries()]
      .map(([section, v]) => ({ section, ...v }))
      .sort((a, b) => b.withoutImpressions - a.withoutImpressions || b.pages - a.pages)
      .slice(0, 10),
    examplesWithout: without.slice(0, 10).map(url),
    outsideSitemap,
    outsideSections: [...outsideSections.entries()]
      .map(([section, v]) => ({ section, ...v }))
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, 8),
    topOutside: outside
      .sort((a, b) => b[2] - a[2])
      .slice(0, 15)
      .map((p) => ({ url: url(p[0]), clicks: p[1], impressions: p[2] })),
  };
}

// --- URL Inspection: why sitemap pages get no impressions ----------------------------------

/** Sitemap pages without impressions asked about, at most (quota: 2,000 a day per property). */
export const INSPECT_SAMPLE = 40;
const INSPECT_CONCURRENCY = 10;

export type Inspection = {
  /** Sitemap pages with no impression that we asked Google about. */
  inspected: number;
  /** Google's coverage state ("Crawled - currently not indexed", "Submitted and indexed"...), most frequent first. */
  states: { state: string; pages: number; examples: string[] }[];
};

type InspectResponse = { inspectionResult?: { indexStatusResult?: { coverageState?: string; verdict?: string } } };

/**
 * Asks Search Console's URL Inspection API how Google sees each URL, `INSPECT_CONCURRENCY` at a time,
 * starting no new call after `budgetMs`. URLs outside a URL-prefix property are skipped.
 */
export async function inspectUrls(token: string, property: string, urls: string[], budgetMs = 10_000): Promise<Inspection | null> {
  const inProperty = property.startsWith("sc-domain:") ? urls : urls.filter((u) => u.startsWith(property));
  if (!inProperty.length) return null;
  const deadline = Date.now() + budgetMs;
  const results: { url: string; state: string }[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(INSPECT_CONCURRENCY, inProperty.length) }, async () => {
      while (next < inProperty.length && Date.now() < deadline) {
        const url = inProperty[next++];
        try {
          const res = await fetch("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", {
            method: "POST",
            headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
            body: JSON.stringify({ inspectionUrl: url, siteUrl: property }),
            signal: AbortSignal.timeout(Math.max(1000, deadline - Date.now() + 2000)),
          });
          if (!res.ok) {
            // Quota or permission: no point asking for the others.
            if (res.status === 429 || res.status === 403) next = inProperty.length;
            continue;
          }
          const state = ((await res.json()) as InspectResponse).inspectionResult?.indexStatusResult?.coverageState;
          if (state) results.push({ url, state });
        } catch {}
      }
    }),
  );
  if (!results.length) return null;
  const byState = new Map<string, string[]>();
  for (const r of results) byState.set(r.state, [...(byState.get(r.state) ?? []), r.url]);
  return {
    inspected: results.length,
    states: [...byState.entries()]
      .map(([state, list]) => ({ state, pages: list.length, examples: list.slice(0, 3) }))
      .sort((a, b) => b.pages - a.pages),
  };
}

/** Sitemap URLs (on the site's real origin) with no impression, spread across the list. */
export function inspectionCandidates(sitemapUrls: string[], pages: GscPageRow[], max = INSPECT_SAMPLE): string[] {
  const shown = new Set(pages.map((p) => p[0]));
  const missing = sitemapUrls.filter((u) => !shown.has(pageKey(u)));
  if (missing.length <= max) return missing;
  return Array.from({ length: max }, (_, i) => missing[Math.floor((i * missing.length) / max)]);
}
