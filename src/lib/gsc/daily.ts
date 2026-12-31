// No "server-only": the traffic drop checker runs this in the visitor's browser.

/** One day of the property: clicks, impressions and, since 2026-12, average position. */
export type DailyPoint = { d: string; c: number; i: number; p?: number };

const DAY = 86_400_000;
const day = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Search Console omits days with no impressions: put them back as zeros. */
export function fillGaps(points: DailyPoint[], until?: string): DailyPoint[] {
  if (!points.length) return points;
  const byDay = new Map(points.map((p) => [p.d, p]));
  const out: DailyPoint[] = [];
  const end = day(until && until > points[points.length - 1].d ? until : points[points.length - 1].d);
  for (let t = day(points[0].d); t <= end; t += DAY) out.push(byDay.get(iso(t)) ?? { d: iso(t), c: 0, i: 0 });
  return out;
}
