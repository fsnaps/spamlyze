import "server-only";
import { isSearchUpdate, overlapping, statusOf, type RankingUpdate } from "./updates";
import type { SearchSignals } from "./signals";
import { fillGaps, type DailyPoint } from "./daily";
import { analyzeDrop, stillDown, toStored, type StoredDrop } from "@/lib/traffic-drop/analyze";

const API = "https://searchconsole.googleapis.com/webmasters/v3";
export const WINDOW_DAYS = 28;
const MIN_AFTER_DAYS = 14;

export type { DailyPoint };
export type UpdateImpact = RankingUpdate & {
  beforeClicks: number;
  afterClicks: number;
  clicksChange: number;
  impressionsChange: number;
  verdict: "hit" | "possible" | "stable" | "gain";
  /** Other updates rolling out around the same time: a drop can't be pinned on this one alone. */
  overlapsWith?: string[];
};
export type PageLoss = { url: string; before: number; after: number };
export type GscData = {
  property: string;
  importedAt: string;
  daily: DailyPoint[];
  updates: UpdateImpact[];
  losers: { update: string; pages: PageLoss[] } | null;
  /** How many pages lost clicks around the worst update (shown when the list itself is withheld). */
  lostPages?: number;
  /** Before/after figures for each recent spam and core update (Deep Reports imported since 2026-12-06). */
  updateMetrics?: UpdateMetrics[];
  /** When clicks fell, with or without an update (imports since 2026-12-31). Null: too little data to tell. */
  trafficDrop?: StoredDrop | null;
  /** Deep Reports: brand searches and suspicious queries (signals.ts). */
  signals?: SearchSignals;
};

/** A page or a query that lost clicks, figures per 28 days. */
export type LosingRow = {
  clicksBefore: number;
  clicksAfter: number;
  changePct: number | null;
  positionBefore: number | null;
  positionAfter: number | null;
};
export type UpdateMetrics = {
  name: string;
  kind: "spam" | "core";
  start: string;
  end: string | null;
  /** measured: figures below. rolling: still rolling out. too_recent: under 14 days of data after it. */
  status: "measured" | "rolling" | "too_recent";
  windows: { before: { from: string; to: string }; after: { from: string; to: string } | null };
  clicks: { before: number; after: number; changePct: number | null } | null;
  impressions: { before: number; after: number; changePct: number | null } | null;
  /** In percent: 2.57 is 2.57%. */
  ctr: { before: number | null; after: number | null; changePts: number | null; changePct: number | null } | null;
  /** Average position, weighted by impressions. A positive change means the site moved down. */
  position: { before: number | null; after: number | null; change: number | null } | null;
  verdict: UpdateImpact["verdict"] | null;
  overlapsWith: string[];
  topLosingPages: (LosingRow & { url: string })[];
  topLosingQueries: (LosingRow & { query: string })[];
};

export class GscError extends Error {
  constructor(public code: "no_property" | "api") {
    super(code);
  }
}

async function call<T>(token: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    console.error("gsc api", path.split("?")[0], res.status, (await res.text()).slice(0, 300));
    throw new GscError("api");
  }
  return (await res.json()) as T;
}

/** Picks the property for this domain: domain property first, then URL-prefix ones. */
export async function findProperty(token: string, domain: string): Promise<string> {
  const { siteEntry = [] } = await call<{ siteEntry?: { siteUrl: string; permissionLevel: string }[] }>(token, "/sites");
  const usable = siteEntry.filter((s) => s.permissionLevel !== "siteUnverifiedUser").map((s) => s.siteUrl);
  const candidates = [
    `sc-domain:${domain}`,
    `https://${domain}/`,
    `https://www.${domain}/`,
    `http://${domain}/`,
    `http://www.${domain}/`,
  ];
  const found = candidates.find((c) => usable.includes(c));
  if (!found) throw new GscError("no_property");
  return found;
}

/** Sites read at once for the traffic drop checker: an agency account can hold hundreds. */
const MAX_SITES = 40;
export type SiteDaily = { site: string; daily: DailyPoint[] };

/**
 * The daily clicks of every site this account manages, busiest first, for the visitor to pick from.
 * The token is dropped right after, so all of them are read now. `more`: sites left out.
 */
export async function allSitesDaily(token: string): Promise<{ sites: SiteDaily[]; more: number }> {
  const { siteEntry = [] } = await call<{ siteEntry?: { siteUrl: string; permissionLevel: string }[] }>(token, "/sites");
  const all = siteEntry.filter((s) => s.permissionLevel !== "siteUnverifiedUser").map((s) => s.siteUrl);
  if (!all.length) throw new GscError("no_property");
  // Domain properties first: they cover the URL-prefix ones.
  const urls = all.sort((a, b) => Number(b.startsWith("sc-domain:")) - Number(a.startsWith("sc-domain:"))).slice(0, MAX_SITES);
  const sites: SiteDaily[] = [];
  let failed = 0;
  for (let i = 0; i < urls.length; i += 10) {
    await Promise.all(
      urls.slice(i, i + 10).map(async (property) => {
        try {
          const daily = await dailyOf(token, property);
          if (daily.some((p) => p.i > 0)) sites.push({ site: property.replace(/^sc-domain:/, "").replace(/^https?:\/\//, "").replace(/\/$/, ""), daily });
        } catch {
          failed++;
        }
      }),
    );
  }
  if (failed === urls.length) throw new GscError("api");
  const clicks = (s: SiteDaily) => s.daily.reduce((n, p) => n + p.c, 0);
  return { sites: sites.sort((a, b) => clicks(b) - clicks(a)), more: all.length - urls.length };
}

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const day = (s: string) => Date.parse(`${s}T00:00:00Z`);
const DAY = 86_400_000;

export { fillGaps };

export type Row = { keys: string[]; clicks: number; impressions: number; position?: number };

export async function query(token: string, property: string, body: Record<string, unknown>): Promise<Row[]> {
  const { rows = [] } = await call<{ rows?: Row[] }>(
    token,
    `/sites/${encodeURIComponent(property)}/searchAnalytics/query`,
    { type: "web", ...body },
  );
  return rows;
}

function avg(points: DailyPoint[], from: number, to: number, key: "c" | "i") {
  const inRange = points.filter((p) => day(p.d) >= from && day(p.d) <= to);
  if (!inRange.length) return 0;
  return inRange.reduce((s, p) => s + p[key], 0) / inRange.length;
}

export function windows(u: RankingUpdate, lastDay: number) {
  const start = day(u.start);
  const end = u.end ? day(u.end) : null;
  const before = { from: start - WINDOW_DAYS * DAY, to: start - DAY };
  const afterFrom = (end ?? start) + DAY;
  const after = { from: afterFrom, to: Math.min(afterFrom + (WINDOW_DAYS - 1) * DAY, lastDay) };
  return { before, after, enoughAfter: after.to - after.from >= (MIN_AFTER_DAYS - 1) * DAY };
}

const change = (a: number, b: number) => (a > 0 ? (b - a) / a : 0);

/**
 * How many standard errors separate the daily click averages before and after (Poisson noise,
 * after window counted at its 14-day minimum). Small sites swing ±25% on noise alone: 2.5 → 1.9
 * clicks a day is not a hit.
 */
function dropSignificance(beforeClicks: number, afterClicks: number): number {
  const se = Math.sqrt(beforeClicks / WINDOW_DAYS + afterClicks / MIN_AFTER_DAYS);
  return se > 0 ? (beforeClicks - afterClicks) / se : 0;
}

function verdictFor(clicksChange: number, beforeClicks: number, afterClicks: number): UpdateImpact["verdict"] {
  if (beforeClicks < 1) return "stable";
  const z = dropSignificance(beforeClicks, afterClicks);
  if (clicksChange <= -0.2 && z >= 3) return "hit";
  if (clicksChange <= -0.1 && z >= 2) return "possible";
  if (clicksChange >= 0.1) return "gain";
  return "stable";
}

/** Pages kept for the Deep Report to crawl first and cross-reference with its verdicts. */
const MAX_LOSSES = 150;

const TOP_ROWS = 10;
const round = (n: number, digits = 0) => Math.round(n * 10 ** digits) / 10 ** digits;
const pct = (a: number, b: number) => (a > 0 ? round(((b - a) / a) * 100, 1) : null);

/** Totals of a window from the daily series, scaled to 28 days; position weighted by impressions. */
function totals(points: DailyPoint[], from: number, to: number) {
  const inRange = points.filter((p) => day(p.d) >= from && day(p.d) <= to);
  const scale = inRange.length ? WINDOW_DAYS / inRange.length : 0;
  const clicks = inRange.reduce((s, p) => s + p.c, 0);
  const impressions = inRange.reduce((s, p) => s + p.i, 0);
  const weighted = inRange.filter((p) => p.p != null && p.i > 0);
  const weight = weighted.reduce((s, p) => s + p.i, 0);
  return {
    clicks: round(clicks * scale),
    impressions: round(impressions * scale),
    ctr: impressions > 0 ? round((clicks / impressions) * 100, 2) : null,
    position: weight > 0 ? round(weighted.reduce((s, p) => s + p.p! * p.i, 0) / weight, 1) : null,
  };
}

/** Rows that lost clicks between two windows, per 28 days, biggest loss first. */
function losing(before: Row[], after: Row[], beforeDays: number, afterDays: number) {
  const afterMap = new Map(after.map((r) => [r.keys[0], r]));
  return before
    .map((r) => {
      const a = afterMap.get(r.keys[0]);
      const clicksBefore = round((r.clicks / beforeDays) * WINDOW_DAYS);
      const clicksAfter = round(((a?.clicks ?? 0) / afterDays) * WINDOW_DAYS);
      return {
        key: r.keys[0],
        clicksBefore,
        clicksAfter,
        changePct: pct(clicksBefore, clicksAfter),
        positionBefore: r.position != null ? round(r.position, 1) : null,
        positionAfter: a?.position != null ? round(a.position, 1) : null,
      };
    })
    .filter((p) => p.clicksBefore - p.clicksAfter > 0)
    .sort((x, y) => y.clicksBefore - y.clicksAfter - (x.clicksBefore - x.clicksAfter));
}

/** Runs `fn` on each item, `limit` at a time (Search Console rate limits). */
async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

/** The latest day Search Console has finished counting. */
const lastDate = () => Date.now() - 3 * DAY;

/** 16 months of daily clicks, without holes. */
async function dailyOf(token: string, property: string): Promise<DailyPoint[]> {
  const endDate = lastDate();
  const rows = await query(token, property, {
    startDate: iso(endDate - 485 * DAY),
    endDate: iso(endDate),
    dimensions: ["date"],
    rowLimit: 25_000,
  });
  return fillGaps(
    rows
      .map((r) => ({ d: r.keys[0], c: r.clicks, i: r.impressions, ...(r.position != null ? { p: round(r.position, 2) } : {}) }))
      .sort((a, b) => a.d.localeCompare(b.d)),
    iso(endDate),
  );
}

/**
 * Imports 16 months of daily clicks/impressions and measures each finished spam or core update
 * (`known` = getRankingUpdates()). One still rolling out isn't measured: its "after" would
 * start in the middle of the rollout. `losses` is the longer list of pages that lost clicks
 * around the worst update.
 *
 * With `details` (Deep Reports), every recent spam and core update also gets clicks, impressions,
 * CTR and position before and after, and its top losing pages and queries (`updateMetrics`):
 * 4 more Search Console calls per measured update.
 */
export async function importSearchData(
  token: string,
  property: string,
  known: RankingUpdate[],
  opts: { details?: boolean } = {},
): Promise<{ data: GscData; losses: PageLoss[] }> {
  const endDate = lastDate();
  const daily = await dailyOf(token, property);
  const first = daily.length ? day(daily[0].d) : endDate;
  const last = daily.length ? day(daily[daily.length - 1].d) : endDate;

  const updates: UpdateImpact[] = [];
  for (const u of known.filter((k) => isSearchUpdate(k) && statusOf(k) === "done")) {
    const w = windows(u, last);
    if (w.before.from < first || !w.enoughAfter) continue;
    const beforeClicks = avg(daily, w.before.from, w.before.to, "c");
    const afterClicks = avg(daily, w.after.from, w.after.to, "c");
    const clicksChange = change(beforeClicks, afterClicks);
    updates.push({
      ...u,
      beforeClicks,
      afterClicks,
      clicksChange,
      impressionsChange: change(avg(daily, w.before.from, w.before.to, "i"), avg(daily, w.after.from, w.after.to, "i")),
      verdict: verdictFor(clicksChange, beforeClicks, afterClicks),
      overlapsWith: overlapping(u, known),
    });
  }

  const span = (w: { from: number; to: number }) => (w.to - w.from) / DAY + 1;
  const byDim = (dim: "page" | "query", w: { from: number; to: number }) =>
    query(token, property, { startDate: iso(w.from), endDate: iso(w.to), dimensions: [dim], rowLimit: 1000 });

  // Per-update detail: totals from the daily series, losing pages and queries from 4 calls.
  const pageLosses = new Map<string, ReturnType<typeof losing>>();
  let updateMetrics: UpdateMetrics[] | undefined;
  if (opts.details) {
    const recent = known
      .filter((k) => isSearchUpdate(k) && (k.kind === "spam" || k.kind === "core"))
      .filter((k) => day(k.start) - WINDOW_DAYS * DAY >= first)
      .sort((a, b) => b.start.localeCompare(a.start));
    updateMetrics = await pool(recent, 3, async (u): Promise<UpdateMetrics> => {
      const w = windows(u, last);
      const rolling = statusOf(u) !== "done";
      const measured = !rolling && w.enoughAfter;
      const impact = updates.find((x) => x.name === u.name);
      const base = {
        name: u.name,
        kind: u.kind as "spam" | "core",
        start: u.start,
        end: u.end,
        status: (rolling ? "rolling" : measured ? "measured" : "too_recent") as UpdateMetrics["status"],
        windows: {
          before: { from: iso(w.before.from), to: iso(w.before.to) },
          after: measured ? { from: iso(w.after.from), to: iso(w.after.to) } : null,
        },
        verdict: impact?.verdict ?? null,
        overlapsWith: overlapping(u, known),
      };
      if (!measured) {
        return { ...base, clicks: null, impressions: null, ctr: null, position: null, topLosingPages: [], topLosingQueries: [] };
      }
      const b = totals(daily, w.before.from, w.before.to);
      const a = totals(daily, w.after.from, w.after.to);
      const [pb, pa, qb, qa] = await Promise.all([
        byDim("page", w.before),
        byDim("page", w.after),
        byDim("query", w.before),
        byDim("query", w.after),
      ]);
      const pages = losing(pb, pa, span(w.before), span(w.after));
      const queries = losing(qb, qa, span(w.before), span(w.after));
      pageLosses.set(u.name, pages);
      return {
        ...base,
        clicks: { before: b.clicks, after: a.clicks, changePct: pct(b.clicks, a.clicks) },
        impressions: { before: b.impressions, after: a.impressions, changePct: pct(b.impressions, a.impressions) },
        ctr: {
          before: b.ctr,
          after: a.ctr,
          changePts: b.ctr != null && a.ctr != null ? round(a.ctr - b.ctr, 2) : null,
          changePct: b.ctr != null && a.ctr != null ? pct(b.ctr, a.ctr) : null,
        },
        position: {
          before: b.position,
          after: a.position,
          change: b.position != null && a.position != null ? round(a.position - b.position, 1) : null,
        },
        topLosingPages: pages.slice(0, TOP_ROWS).map(({ key, ...r }) => ({ url: key, ...r })),
        topLosingQueries: queries.slice(0, TOP_ROWS).map(({ key, ...r }) => ({ query: key, ...r })),
      };
    });
  }

  // Pages that lost the most clicks around the worst update (spam updates first on ties).
  const trafficDrop = toStored(analyzeDrop(daily, known, iso(Date.now())));
  const current = trafficDrop?.kind === "drop" && stillDown(trafficDrop) ? trafficDrop : null;
  let worst: UpdateImpact | undefined = [...updates]
    .filter((u) => u.verdict === "hit" || u.verdict === "possible")
    .sort((a, b) => a.clicksChange - b.clicksChange || (a.kind === "spam" ? -1 : 1))[0];
  // A clear drop that started outside any update, inside the window measured after this one: those
  // clicks weren't lost to the update.
  if (worst && current?.strength === "clear" && !current.updates.length) {
    const { after } = windows(worst, last);
    const start = day(current.start);
    if (worst.verdict === "possible" || (start >= after.from && start <= after.to)) worst = undefined;
  }
  let losers: GscData["losers"] = null;
  let lostPages = 0;
  let losses: PageLoss[] = [];
  if (worst) {
    const w = windows(worst, last);
    let lost = pageLosses.get(worst.name);
    if (!lost) {
      const [before, after] = await Promise.all([byDim("page", w.before), byDim("page", w.after)]);
      lost = losing(before, after, span(w.before), span(w.after));
    }
    const pages = lost.map((r) => ({ url: r.key, before: r.clicksBefore, after: r.clicksAfter }));
    losers = { update: worst.name, pages: pages.slice(0, 15) };
    lostPages = pages.length;
    losses = pages.slice(0, MAX_LOSSES);
  }
  if (current) {
    // The pages and queries that fell with the drop. Without an update to follow, the job reviews these first.
    const span2 = (w: { from: string; to: string }) => ({ from: day(w.from), to: day(w.to) });
    const [b, a] = [span2(current.before), span2(current.after)];
    if (!worst || opts.details) {
      const [pb, pa, qb, qa] = await Promise.all([
        byDim("page", b),
        byDim("page", a),
        opts.details ? byDim("query", b) : [],
        opts.details ? byDim("query", a) : [],
      ]);
      const lost = losing(pb, pa, span(b), span(a));
      current.lostPages = lost.length;
      if (opts.details) {
        current.topLosingPages = lost.slice(0, TOP_ROWS).map(({ key, ...r }) => ({ url: key, ...r }));
        current.topLosingQueries = losing(qb, qa, span(b), span(a)).slice(0, TOP_ROWS).map(({ key, ...r }) => ({ query: key, ...r }));
      }
      if (!worst) losses = lost.slice(0, MAX_LOSSES).map((r) => ({ url: r.key, before: r.clicksBefore, after: r.clicksAfter }));
    }
  }

  return {
    data: { property, importedAt: new Date().toISOString(), daily, updates, losers, lostPages, trafficDrop, ...(updateMetrics ? { updateMetrics } : {}) },
    losses,
  };
}

/**
 * The site's Search Console traffic as the Deep Report's model reads it: when its data starts, and
 * clicks and impressions week by week. A site too young for a 28-day "before" window gets no
 * per-update figures, and a site with almost no clicks has none to lose: impressions show the drop.
 */
export function trafficSummary(daily: DailyPoint[], weeks = 16) {
  const firstSeen = daily.find((p) => p.i > 0 || p.c > 0)?.d ?? null;
  if (!firstSeen) return { firstDataDay: null, daysOfData: 0, weekly: [] as { weekFrom: string; clicks: number; impressions: number }[] };
  const points = daily.filter((p) => p.d >= firstSeen);
  const weekly: { weekFrom: string; clicks: number; impressions: number }[] = [];
  for (let end = points.length; end > 0 && weekly.length < weeks; end -= 7) {
    const chunk = points.slice(Math.max(0, end - 7), end);
    weekly.unshift({
      weekFrom: chunk[0].d,
      clicks: Math.round(chunk.reduce((s, p) => s + p.c, 0)),
      impressions: Math.round(chunk.reduce((s, p) => s + p.i, 0)),
    });
  }
  return { firstDataDay: firstSeen, daysOfData: points.length, weekly };
}

/** Compares URLs from Search Console and from the crawl: ignores scheme, "www.", trailing slash and hash. */
export function pageKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "") || "/"}${u.search}`;
  } catch {
    return url;
  }
}
