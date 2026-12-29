/**
 * Publishing pace from the sitemap's <lastmod> dates: mass publishing (hundreds of pages on the same
 * template in a few weeks) is what Google's scaled content abuse policy targets. <lastmod> is the
 * last change, not the publication date, and many CMSs stamp every URL with the same date when they
 * rebuild the sitemap: that case is flagged (sameDate) and tells us nothing.
 */

const DAY = 86_400_000;
const MIN_DATED = 20;
const BURST_DAYS = 30;

export type PublishingPace = {
  /** Sitemap URLs with a usable <lastmod>, out of those counted. */
  dated: number;
  counted: number;
  /** Most URLs share one date: the CMS rewrites <lastmod> on every rebuild, the dates mean nothing. */
  sameDate: boolean;
  /** URLs per month over the last 24 months, oldest first (YYYY-MM). */
  monthly: { month: string; pages: number }[];
  /** The 30 days with the most dated URLs. */
  burst: {
    from: string;
    to: string;
    pages: number;
    /** Share of all dated URLs. */
    share: number;
    /** Average dated URLs per 30 days over the year before the burst. */
    usualPer30Days: number;
    sections: { section: string; pages: number }[];
    examplePaths: string[];
  } | null;
  /** Dated URLs in the last 90 days. */
  last90Days: number;
};

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const round = (n: number, d = 0) => Math.round(n * 10 ** d) / 10 ** d;

function sectionOf(url: string): string {
  try {
    return "/" + (new URL(url).pathname.split("/").filter(Boolean)[0] ?? "");
  } catch {
    return "/";
  }
}

export function publishingPace(lastmods: Map<string, string> | undefined, counted: number, now = Date.now()): PublishingPace | null {
  if (!lastmods?.size) return null;
  const items: { url: string; t: number }[] = [];
  for (const [url, raw] of lastmods) {
    const t = Date.parse(raw);
    if (Number.isNaN(t) || t < Date.parse("2000-01-01") || t > now + DAY) continue;
    items.push({ url, t });
  }
  if (items.length < MIN_DATED) return null;
  items.sort((a, b) => a.t - b.t);

  const byDay = new Map<string, number>();
  for (const it of items) byDay.set(iso(it.t), (byDay.get(iso(it.t)) ?? 0) + 1);
  const topDay = Math.max(...byDay.values());
  const sameDate = topDay / items.length >= 0.8;

  const monthly: PublishingPace["monthly"] = [];
  const start = new Date(now);
  for (let i = 23; i >= 0; i--) {
    const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - i, 1));
    monthly.push({ month: d.toISOString().slice(0, 7), pages: 0 });
  }
  const monthIndex = new Map(monthly.map((m, i) => [m.month, i]));
  for (const it of items) {
    const i = monthIndex.get(new Date(it.t).toISOString().slice(0, 7));
    if (i !== undefined) monthly[i].pages++;
  }

  // Sliding 30-day window with the most URLs.
  let best = { from: 0, to: 0, n: 0 };
  for (let i = 0, j = 0; j < items.length; j++) {
    while (items[j].t - items[i].t >= BURST_DAYS * DAY) i++;
    if (j - i + 1 > best.n) best = { from: i, to: j, n: j - i + 1 };
  }
  let burst: PublishingPace["burst"] = null;
  if (!sameDate && best.n >= MIN_DATED) {
    const inBurst = items.slice(best.from, best.to + 1);
    const burstStart = inBurst[0].t;
    const yearBefore = items.filter((it) => it.t < burstStart && it.t >= burstStart - 365 * DAY).length;
    const sections = new Map<string, number>();
    for (const it of inBurst) sections.set(sectionOf(it.url), (sections.get(sectionOf(it.url)) ?? 0) + 1);
    const step = Math.max(1, Math.floor(inBurst.length / 8));
    burst = {
      from: iso(burstStart),
      to: iso(inBurst[inBurst.length - 1].t),
      pages: best.n,
      share: round(best.n / items.length, 3),
      usualPer30Days: round((yearBefore / 365) * BURST_DAYS, 1),
      sections: [...sections.entries()]
        .map(([section, pages]) => ({ section, pages }))
        .sort((a, b) => b.pages - a.pages)
        .slice(0, 5),
      examplePaths: inBurst
        .filter((_, k) => k % step === 0)
        .slice(0, 8)
        .map((it) => {
          try {
            return new URL(it.url).pathname;
          } catch {
            return it.url;
          }
        }),
    };
  }

  return {
    dated: items.length,
    counted,
    sameDate,
    monthly,
    burst,
    last90Days: items.filter((it) => it.t >= now - 90 * DAY).length,
  };
}

/** A burst worth showing: many pages, well above the site's usual pace. */
export const isMassPublishing = (b: PublishingPace["burst"]): boolean =>
  Boolean(b && b.pages >= 50 && b.pages >= Math.max(3 * b.usualPer30Days, 1) && b.share >= 0.2);
