import { fillGaps, type DailyPoint } from "@/lib/gsc/daily";
import { isSearchUpdate, type RankingUpdate } from "@/lib/gsc/updates";

// The traffic drop checker: plain arithmetic on the daily chart of a Search Console export, run in
// the visitor's browser. It finds when clicks fell and what fell with them. It never names a cause:
// a date that lines up with an update is a coincidence worth checking, not a proof.

const DAY = 86_400_000;
const WINDOW = 28;
const MIN_AFTER = 14;
/** Days around a rollout that still count as "at the same time": the start of a drop is an estimate. */
const MARGIN = 3;
/** A site that loses most of its clicks overnight: one week on each side is enough to see it. */
const COLLAPSE = -0.5;
const WEEK = 7;
export const MIN_DAYS = 56;

const time = (d: string) => Date.parse(`${d}T00:00:00Z`);
const shift = (d: string, days: number) => new Date(time(d) + days * DAY).toISOString().slice(0, 10);

const daysBetween = (a: string, b: string) => Math.round((time(b) - time(a)) / DAY);

/** Averages of a window, per day. Position is weighted by impressions. */
export type Level = { from: string; to: string; clicks: number; impressions: number; ctr: number | null; position: number | null };

export type Fell = "rankings" | "visibility" | "ctr" | "mixed";

export type Drop = {
  start: string;
  /** Clicks after the start against before: -0.42 is -42%. */
  change: number;
  /** clear: well beyond the site's usual swings. possible: could still be noise. */
  strength: "clear" | "possible";
  /** The fall is spread over weeks: the start date is approximate. */
  gradual: boolean;
  before: Level;
  after: Level;
  /** The last 28 days against the level before the drop, once they no longer overlap `after`. */
  now: { level: Level; change: number } | null;
  fell: Fell;
  /** Spam and core updates rolling out when the drop started. Several: can't tell them apart. */
  updates: RankingUpdate[];
  /** Change over the same weeks a year earlier, when the export goes back that far. */
  yearAgo: number | null;
  /** Clicks against the same days a year earlier, before the drop and now: the season taken out. */
  vsLastYear: { before: number; now: number } | null;
  /** The season alone explains most of the fall. */
  seasonal: boolean;
  /** No update at that time, but one ended (days < 0) or started (days > 0) close to it. */
  nearby: { name: string; days: number } | null;
  /** Clicks kept falling well after the drop: the updates that rolled out in between. Null: they didn't. */
  fellFurther: string[] | null;
  /** Under two months of data: judged on short windows, on a site that may just be new. */
  shortHistory: boolean;
  /** Google stopped serving 100 results per page in Sept 2025: impressions and position moved for everyone. */
  impressionsUnreliable: boolean;
};

export type Analysis =
  | { kind: "too_short"; days: number }
  | { kind: "too_few_clicks"; daily: DailyPoint[]; perDay: number }
  | { kind: "no_drop"; daily: DailyPoint[] }
  /** No single break, but the latest weeks are well below the best ones. */
  | { kind: "slow_decline"; daily: DailyPoint[]; change: number; peak: Level; now: Level }
  | { kind: "drop"; daily: DailyPoint[]; drop: Drop };

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);

function level(points: DailyPoint[]): Level {
  const clicks = mean(points.map((p) => p.c));
  const impressions = mean(points.map((p) => p.i));
  const ranked = points.filter((p) => p.p != null && p.i > 0);
  const weight = ranked.reduce((s, p) => s + p.i, 0);
  return {
    from: points[0].d,
    to: points[points.length - 1].d,
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : null,
    position: weight ? ranked.reduce((s, p) => s + p.p! * p.i, 0) / weight : null,
  };
}

/**
 * How noisy the site is beyond plain counting noise: 1 for a Poisson series, more when clicks swing
 * from week to week. Each day is compared with the same weekday a week earlier.
 */
function dispersion(c: number[]): number {
  const m = mean(c);
  if (!m || c.length < 14) return 1;
  const diffs = c.slice(7).map((x, i) => (x - c[i]) ** 2 / 2);
  return Math.max(1, mean(diffs) / m);
}

const relative = (before: number, after: number) => (before > 0 ? (after - before) / before : 0);

function whatFell(before: Level, after: Level): Fell {
  if (before.position != null && after.position != null) {
    const slip = after.position - before.position;
    if (slip >= 1 && slip / before.position >= 0.1) return "rankings";
  }
  if (!before.impressions || !after.impressions || !before.ctr) return "visibility";
  if (!after.ctr) return "ctr";
  // Clicks = impressions x CTR: how much of the fall each of the two explains.
  const impressions = Math.log(after.impressions / before.impressions);
  const ctr = Math.log(after.ctr / before.ctr);
  const share = impressions / (impressions + ctr);
  return share >= 0.65 ? "visibility" : share <= 0.35 ? "ctr" : "mixed";
}

export function analyzeDrop(raw: DailyPoint[], updates: RankingUpdate[], today = new Date().toISOString().slice(0, 10)): Analysis {
  let points = fillGaps([...raw].sort((a, b) => a.d.localeCompare(b.d)));
  // The latest days are still being counted by Google: they always look like a drop.
  points = points.filter((p) => p.d <= shift(today, -3));
  const first = points.findIndex((p) => p.i > 0 || p.c > 0);
  points = first < 0 ? [] : points.slice(first);
  const n = points.length;
  const shortHistory = n < MIN_DAYS;
  const span = shortHistory ? WEEK : WINDOW;

  const c = points.map((p) => p.c);
  const candidates: { t: number; z: number; change: number; end: number; size: number }[] = [];
  let peak = 0;
  let peakAt = WINDOW;
  for (let t = span; t <= n; t++) {
    const beforeDays = c.slice(t - span, t);
    const before = mean(beforeDays);
    if (before > peak) [peak, peakAt] = [before, t];
    if (t > n - WEEK || before < 1) continue;
    // Whole weeks only, or a window with one weekend too many looks like a drop.
    const length = Math.floor(Math.min(WINDOW, n - t) / 7) * 7;
    const after = mean(c.slice(t, t + length));
    const change = relative(before, after);
    const brief = shortHistory || length < MIN_AFTER;
    if (change > (brief ? COLLAPSE : -0.15)) continue;
    const z = (before - after) / Math.sqrt(dispersion(beforeDays) * (before / span + after / length));
    // 4, not the usual 3: we try hundreds of dates, and one of them always looks unusual. More on a single week.
    if (z >= (brief ? 7 : 4)) candidates.push({ t, z, change, end: t + length, size: (before - after) / Math.sqrt(before + after) });
  }
  // The biggest loss, or a later one of a similar size: the owner is asking about the latest.
  const largest = Math.max(...candidates.map((x) => x.size));
  const latest = candidates.findLast((x) => x.size >= 0.7 * largest)?.t ?? 0;
  const best = candidates.filter((x) => x.t > latest - WINDOW && x.t <= latest).sort((a, b) => b.size - a.size)[0];
  if (shortHistory && !best) return { kind: "too_short", days: n };
  if (peak < 1) return { kind: "too_few_clicks", daily: points, perDay: peak };

  const last = level(points.slice(-WINDOW));
  if (!best) {
    const change = relative(peak, last.clicks);
    const far = n - peakAt >= WINDOW;
    const noise = Math.sqrt((dispersion(c.slice(peakAt - WINDOW, peakAt)) * (peak + last.clicks)) / WINDOW);
    if (far && change <= -0.25 && (peak - last.clicks) / noise >= 4) {
      return { kind: "slow_decline", daily: points, change, peak: level(points.slice(peakAt - WINDOW, peakAt)), now: last };
    }
    return { kind: "no_drop", daily: points };
  }

  const { t, z, change, end } = best;
  const before = level(points.slice(t - span, t));
  const after = level(points.slice(t, end));
  const start = points[t].d;
  // How much of the fall happened from one week to the next.
  const jump = mean(c.slice(t - 7, t)) - mean(c.slice(t, t + 7));
  // When most of it happens overnight the date is exact, so an update that starts days later isn't "at that time".
  const overnight = mean(c.slice(t - 3, t)) - mean(c.slice(t, t + 3)) >= 0.7 * (before.clicks - after.clicks);
  const searchUpdates = updates.filter(isSearchUpdate);
  const matching = searchUpdates.filter((u) => start >= shift(u.start, overnight ? -1 : -MARGIN) && start <= shift(u.end ?? today, MARGIN));
  const nearby = matching.length
    ? null
    : (searchUpdates
        .map((u) => ({ name: u.name, days: start < u.start ? daysBetween(start, u.start) : -daysBetween(u.end ?? today, start) }))
        .filter((u) => u.days >= -MIN_AFTER && u.days <= WEEK)
        .sort((x, y) => Math.abs(x.days) - Math.abs(y.days))[0] ?? null);

  const now = n - WINDOW >= end ? { level: last, change: relative(before.clicks, last.clicks) } : null;
  const fellFurther =
    now && now.change < change - 0.1 ? searchUpdates.filter((u) => u.start > start && !matching.includes(u)).map((u) => u.name) : null;

  let yearAgo: number | null = null;
  let vsLastYear: Drop["vsLastYear"] = null;
  let seasonal = false;
  const past = t - 364; // 52 weeks: same weekdays.
  if (past - WINDOW >= 0) {
    const against = (from: number, to: number) => relative(mean(c.slice(from - 364, to - 364)), mean(c.slice(from, to)));
    yearAgo = relative(mean(c.slice(past - WINDOW, past)), mean(c.slice(past, past + (end - t))));
    const [yearBefore, yearAfter] = [against(t - WINDOW, t), against(t, end)];
    vsLastYear = { before: yearBefore, now: now ? against(n - WINDOW, n) : yearAfter };
    // What is left of the fall once last year's is taken out.
    seasonal = yearAgo <= -0.1 && relative(1 + yearBefore, 1 + yearAfter) > change / 3;
  }

  return {
    kind: "drop",
    daily: points,
    drop: {
      start,
      change,
      strength: z >= 5 && change <= -0.2 ? "clear" : "possible",
      gradual: jump < 0.5 * (before.clicks - after.clicks),
      before,
      after,
      now,
      fell: whatFell(before, after),
      updates: matching,
      yearAgo,
      vsLastYear,
      seasonal,
      nearby,
      fellFurther,
      shortHistory,
      impressionsUnreliable: before.from <= "2025-09-18" && after.to >= "2025-09-10",
    },
  };
}

/** A page or query that lost clicks, per 28 days (same shape as gsc/data.ts LosingRow). */
type Losing = { clicksBefore: number; clicksAfter: number; changePct: number | null; positionBefore: number | null; positionAfter: number | null };

/** What an imported report keeps: the analysis without the daily series, already in the report. */
export type StoredDrop =
  | (Omit<Drop, "updates"> & {
      kind: "drop";
      updates: { name: string; kind: string; start: string; end: string | null }[];
      /** Pages that lost clicks between the two windows. Null when not counted (the losing pages follow an update instead). */
      lostPages: number | null;
      /** Deep Reports only. */
      topLosingPages?: (Losing & { url: string })[];
      topLosingQueries?: (Losing & { query: string })[];
    })
  | { kind: "slow_decline"; change: number; peak: Level; now: Level }
  | { kind: "none" };

export function toStored(a: Analysis): StoredDrop | null {
  if (a.kind === "drop") {
    return {
      kind: "drop",
      ...a.drop,
      updates: a.drop.updates.map(({ name, kind, start, end }) => ({ name, kind, start, end })),
      lostPages: null,
    };
  }
  if (a.kind === "slow_decline") return { kind: a.kind, change: a.change, peak: a.peak, now: a.now };
  // Too short or too few clicks: nothing can be said, which isn't the same as "no drop".
  return a.kind === "no_drop" ? { kind: "none" } : null;
}

/** The clicks are still missing: the drop is recent, or the last 28 days are more than 10% below the level before it. */
export const stillDown = (d: Pick<Drop, "now">) => !d.now || d.now.change < -0.1;

const round = (x: number, digits = 0) => Math.round(x * 10 ** digits) / 10 ** digits;
const pct = (x: number) => round(x * 100);
const publicLevel = (l: Level) => ({
  from: l.from,
  to: l.to,
  clicksPerDay: round(l.clicks, 1),
  impressionsPerDay: round(l.impressions, 1),
  ctrPct: l.ctr == null ? null : round(l.ctr * 100, 2),
  position: l.position == null ? null : round(l.position, 1),
});

/** The figures as the API gives them and as the model reads them: percentages, rounded, plain names. */
export function publicDrop(d: StoredDrop) {
  if (d.kind === "none") return { kind: d.kind };
  if (d.kind === "slow_decline") {
    return { kind: d.kind, clicksChangePct: pct(d.change), before: publicLevel(d.peak), lastFourWeeks: publicLevel(d.now) };
  }
  return {
    kind: d.kind,
    start: d.start,
    startIsApproximate: d.gradual,
    strength: d.strength,
    clicksChangePct: pct(d.change),
    whatFell: d.fell === "visibility" ? "impressions" : d.fell === "ctr" ? "click_through_rate" : d.fell,
    before: publicLevel(d.before),
    after: publicLevel(d.after),
    lastFourWeeks: d.now ? publicLevel(d.now.level) : null,
    lastFourWeeksChangePct: d.now ? pct(d.now.change) : null,
    stillDown: stillDown(d),
    updatesAtThatTime: d.updates.map((u) => u.name),
    sameWeeksLastYearChangePct: d.yearAgo == null ? null : pct(d.yearAgo),
    vsSameWeeksLastYear: d.vsLastYear ? { beforeDropPct: pct(d.vsLastYear.before), nowPct: pct(d.vsLastYear.now) } : null,
    looksSeasonal: d.seasonal,
    nearbyUpdate: d.nearby ? { name: d.nearby.name, ...(d.nearby.days < 0 ? { endedDaysBefore: -d.nearby.days } : { startedDaysAfter: d.nearby.days }) } : null,
    keptFallingDuring: d.fellFurther,
    shortHistory: d.shortHistory,
    impressionsUnreliable: d.impressionsUnreliable,
    pagesThatLostClicks: d.lostPages,
  };
}
