import type { DailyPoint } from "@/lib/gsc/daily";

/** Made-up traffic for "See an example": a site that loses clicks during the September 2026 spam update. */
export function sampleDaily(): DailyPoint[] {
  const out: DailyPoint[] = [];
  const start = Date.parse("2025-10-01T00:00:00Z");
  const drop = Date.parse("2026-09-26T00:00:00Z");
  const end = Date.parse("2026-12-10T00:00:00Z");
  const week = [0.86, 1.08, 1.12, 1.1, 1.06, 0.96, 0.82];
  for (let t = start, k = 0; t <= end; t += 86_400_000, k++) {
    const wave = 1 + 0.05 * Math.sin(k / 3.1) + 0.04 * Math.sin(k / 11.7);
    const after = t >= drop;
    const impressions = (after ? 15_800 : 17_000 + k * 9) * week[new Date(t).getUTCDay()] * wave;
    const ctr = after ? 0.0215 : 0.0295;
    out.push({ d: new Date(t).toISOString().slice(0, 10), c: Math.round(impressions * ctr), i: Math.round(impressions), p: (after ? 17.6 : 11.8) + 0.4 * Math.sin(k / 5) });
  }
  return out;
}
