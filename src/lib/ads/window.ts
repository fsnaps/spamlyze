import { statusOf, type RankingUpdate } from "@/lib/gsc/updates";

/** Same window as the home page banner: while an update rolls out, and 14 days after it ends. */
export const ADS_AFTER_DAYS = 14;

/**
 * The spam or core update that makes it worth running the Google Ads campaign today, or null.
 * People search for "hit by the spam update" while it rolls out and in the weeks after; the rest
 * of the time the clicks are too few and too expensive. Announced but not started doesn't count.
 */
export function adsWindowUpdate(updates: RankingUpdate[], today: string): RankingUpdate | null {
  const relevant = updates.filter((u) => u.kind === "spam" || u.kind === "core");
  const rolling = relevant.find((u) => statusOf(u) === "rolling");
  if (rolling) return rolling;
  const limit = new Date(Date.parse(`${today}T00:00:00Z`) - ADS_AFTER_DAYS * 86_400_000).toISOString().slice(0, 10);
  return relevant.filter((u) => statusOf(u) === "done" && u.end && u.end >= limit).sort((a, b) => b.end!.localeCompare(a.end!))[0] ?? null;
}

/** Key stored between sync runs, so each start and each end of a window sends one email. */
export const windowKey = (u: RankingUpdate | null) => (u ? (u.id ?? u.name) : null);

export type AdsAlert = { kind: "start"; update: RankingUpdate } | { kind: "pause"; update: RankingUpdate | null };

/**
 * What to email given the window stored on the last run (`undefined` = never computed: stay
 * quiet the first time) and the one now. A new update taking over an open window is a "start" too:
 * the email then says the campaign is useful for longer.
 */
export function adsAlertFor(prevKey: string | null | undefined, current: RankingUpdate | null, prevUpdate: RankingUpdate | null): AdsAlert | null {
  if (prevKey === undefined || windowKey(current) === prevKey) return null;
  return current ? { kind: "start", update: current } : { kind: "pause", update: prevUpdate };
}
