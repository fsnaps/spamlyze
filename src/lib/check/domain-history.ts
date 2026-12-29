import "server-only";
import { extract } from "./crawl";
import { USER_AGENT } from "./safe-fetch";

/**
 * What the domain looked like in the past, from the Internet Archive's Wayback Machine: one homepage
 * capture per year, and the text of a few of them. A domain whose old homepage was about something
 * else, or that vanished for years, may be an expired domain bought for its links (Google's
 * expired domain abuse policy). Free, no key; the archive blocks heavy automated use, so every
 * failure just means "no history" and never holds up a report.
 */

const CDX = "https://web.archive.org/cdx/search/cdx";
const SNAPSHOTS = 4;
const MAX_BYTES = 1_500_000;

export type DomainSnapshot = { year: number; date: string; title: string; description: string; h1: string; lang: string; excerpt: string };
export type DomainHistory =
  | {
      status: "found";
      /** First capture of the homepage. */
      firstSeen: string;
      /** Years with at least one capture that returned a page. */
      years: number[];
      /** Runs of 2+ years with no capture between the first and the last: the domain may have lapsed. */
      gaps: { from: number; to: number }[];
      snapshots: DomainSnapshot[];
    }
  | { status: "none" }
  | { status: "unavailable"; reason: string };

async function get(url: string, timeoutMs: number): Promise<Response> {
  return fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { "user-agent": USER_AGENT } });
}

/** Spread picks: the first year, the last, and the ones in between at even steps. */
export function pickYears<T>(items: T[], n = SNAPSHOTS): T[] {
  if (items.length <= n) return items;
  return Array.from({ length: n }, (_, i) => items[Math.round((i * (items.length - 1)) / (n - 1))]);
}

export function gapsIn(years: number[]): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (let i = 1; i < years.length; i++) if (years[i] - years[i - 1] >= 3) out.push({ from: years[i - 1] + 1, to: years[i] - 1 });
  return out;
}

/** About 1 + SNAPSHOTS requests to web.archive.org, in parallel, within `budgetMs`. */
export async function domainHistory(domain: string, budgetMs = 20_000): Promise<DomainHistory> {
  const host = domain.toLowerCase().replace(/^www\./, "");
  const started = Date.now();
  let rows: string[][];
  try {
    const res = await get(`${CDX}?url=${encodeURIComponent(host)}&output=json&fl=timestamp,original&filter=statuscode:200&collapse=timestamp:4&limit=60`, Math.min(10_000, budgetMs));
    if (!res.ok) return { status: "unavailable", reason: `archive answered HTTP ${res.status}` };
    const text = await res.text();
    rows = text.trim() ? (JSON.parse(text) as string[][]) : [];
  } catch (err) {
    return { status: "unavailable", reason: err instanceof Error ? err.name : "fetch failed" };
  }
  const captures = rows
    .slice(rows[0]?.[0] === "timestamp" ? 1 : 0)
    .filter((r) => /^\d{14}$/.test(r[0] ?? "") && r[1])
    .map(([timestamp, original]) => ({ timestamp, original, year: Number(timestamp.slice(0, 4)) }));
  if (!captures.length) return { status: "none" };
  const years = [...new Set(captures.map((c) => c.year))].sort((a, b) => a - b);

  const left = budgetMs - (Date.now() - started);
  const picks = pickYears(captures);
  const snapshots = (
    await Promise.all(
      picks.map(async (c): Promise<DomainSnapshot | null> => {
        try {
          // id_: the page as archived, without the Wayback toolbar.
          const res = await get(`https://web.archive.org/web/${c.timestamp}id_/${c.original}`, Math.max(2000, left));
          if (!res.ok || !/html/i.test(res.headers.get("content-type") ?? "")) return null;
          const buf = await res.arrayBuffer();
          const html = new TextDecoder().decode(buf.byteLength > MAX_BYTES ? buf.slice(0, MAX_BYTES) : buf);
          const p = extract(c.original, 200, html, new URL(c.original).origin);
          return {
            year: c.year,
            date: `${c.timestamp.slice(0, 4)}-${c.timestamp.slice(4, 6)}-${c.timestamp.slice(6, 8)}`,
            title: p.title.slice(0, 200),
            description: p.metaDescription.slice(0, 300),
            h1: p.h1.slice(0, 200),
            lang: p.lang,
            excerpt: p.excerpt.slice(0, 400),
          };
        } catch {
          return null;
        }
      }),
    )
  ).filter((s): s is DomainSnapshot => s !== null);

  const first = captures[0].timestamp;
  return {
    status: "found",
    firstSeen: `${first.slice(0, 4)}-${first.slice(4, 6)}-${first.slice(6, 8)}`,
    years,
    gaps: gapsIn(years),
    snapshots,
  };
}
