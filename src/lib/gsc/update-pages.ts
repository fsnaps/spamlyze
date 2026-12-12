/**
 * Public SEO pages, one per Google spam or core update (/google-updates/{slug}), built from the
 * synced ranking updates. Everything here is pure so the wording and dates can be tested.
 */
import { statusOf, type RankingUpdate, type UpdateStatus } from "./updates";

export const UPDATES_PATH = "/google-updates";

const DAY = 86_400_000;
const t = (d: string) => Date.parse(`${d}T00:00:00Z`);
const addDays = (d: string, n: number) => new Date(t(d) + n * DAY).toISOString().slice(0, 10);

/** "December 2026 spam update" → "december-2026-spam-update". */
export const slugFor = (u: Pick<RankingUpdate, "name">) =>
  u.name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** Only web search spam and core updates get a page: Discover and the rest don't move web clicks. */
export const hasPage = (u: RankingUpdate) => u.kind === "spam" || u.kind === "core";

export const updatePath = (u: RankingUpdate) => `${UPDATES_PATH}/${slugFor(u)}`;

export const findBySlug = (updates: RankingUpdate[], slug: string) =>
  updates.find((u) => hasPage(u) && slugFor(u) === slug) ?? null;

export const fmtDay = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const fmtShort = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Days counted inclusively: Dec 8 → Dec 8 is day 1. */
export const daysBetween = (from: string, to: string) => Math.round((t(to) - t(from)) / DAY) + 1;

/** "up to 2 weeks" in Google's first message, if any. */
export function announcedDuration(u: RankingUpdate): string | null {
  for (const e of u.log ?? []) {
    const m = e.text.match(/(?:may|could|will|expected to|should) take (up to [^.,;]+|about [^.,;]+|[0-9]+ [^.,;]+)/i);
    if (m) return m[1].replace(/\s+to (complete|finish|roll out).*$/i, "").trim();
  }
  return null;
}

export type UpdateFacts = {
  status: UpdateStatus;
  /** Day N of the rollout today (rolling), or total rollout days (done). */
  days: number | null;
  /** Short headline answer: "Rolling out since Dec 8 (day 5)". */
  statusLine: string;
};

export function factsFor(u: RankingUpdate, today: string): UpdateFacts {
  const status = statusOf(u);
  if (status === "announced") {
    return { status, days: null, statusLine: "Announced by Google, not rolling out yet" };
  }
  if (status === "rolling") {
    const days = Math.max(1, daysBetween(u.start, today));
    return { status, days, statusLine: `Rolling out since ${fmtShort(u.start)} (day ${days})` };
  }
  const days = daysBetween(u.start, u.end!);
  return {
    status,
    days,
    statusLine: `Completed: ${fmtShort(u.start)} to ${fmtShort(u.end!)} (${days} day${days > 1 ? "s" : ""})`,
  };
}

/**
 * The Search Console comparison that tells whether the update hit a site: 28 days before the
 * rollout against 28 days after it ended, rollout days left out. Same windows as the Deep Report.
 * GSC data lags about 3 days, so `readyOn` is when the "after" window is complete.
 */
export function gscWindows(u: RankingUpdate) {
  if (statusOf(u) !== "done" || !u.end) return null;
  const before = { from: addDays(u.start, -28), to: addDays(u.start, -1) };
  const after = { from: addDays(u.end, 1), to: addDays(u.end, 28) };
  return { before, after, readyOn: addDays(after.to, 3), earlyOn: addDays(u.end, 14 + 3) };
}

export const fmtRange = (r: { from: string; to: string }) => `${fmtShort(r.from)} – ${fmtDay(r.to)}`;

/** Page title, aimed at "<name>" plus "dates", "what changed" and "am I hit" searches. */
export function titleFor(u: RankingUpdate) {
  const s = statusOf(u);
  if (s === "announced") return `${u.name}: announced, what to expect, how to prepare`;
  if (s === "rolling") return `${u.name}: live status, what changed, are you hit?`;
  return `${u.name}: dates, what changed, are you hit?`;
}

export function descriptionFor(u: RankingUpdate, today: string) {
  const f = factsFor(u, today);
  const what =
    u.kind === "spam"
      ? "which spam policies it enforces"
      : "what a core update reassesses";
  if (f.status === "announced") {
    return `Google has announced the ${u.name}. What we know, ${what}, and how to check your site before it rolls out.`;
  }
  if (f.status === "rolling") {
    return `The ${u.name} has been rolling out since ${fmtDay(u.start)}. Live status, ${what}, and how to tell if your site is hit.`;
  }
  return `The ${u.name} ran from ${fmtDay(u.start)} to ${fmtDay(u.end!)}. Dates, ${what}, and how to tell if it hit your site.`;
}
