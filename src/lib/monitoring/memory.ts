import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { db } from "@/lib/firebase-admin";
import { checksFor } from "./checks";
import { allMarks } from "./marks";
import { sitesCol, type MonitoredSite } from "./store";

// What we know about a followed site, sent to Claude with each new analysis of it so that it doesn't
// start from scratch: what the owner told us (actions done or that don't apply, and why), how our checks
// went, the score over time, and a note from our team (theme, the owner's choices). Built from what is
// already stored: no extra Claude call. No model is trained on it.
//   monitoredSites/{site}.memoryNote   the team's note, edited on /admin/monitoring

export const MAX_MEMORY_NOTE = 2000;
const MAX_ITEMS = 40;
const MAX_SCORES = 12;

export type SiteMemory = {
  /** Our team's note about the site. */
  about: string | null;
  /** Actions the owner says are done, and what our last check of each found. */
  ownerSaysDone: { id: string; title: string; lastCheck: string | null }[];
  /** Actions and pages the owner says don't apply to their site, with their reason. */
  ownerSaysDoesNotApply: { actions: { id: string; title: string; reason: string | null }[]; pages: { page: string; reason: string | null }[] };
  /** Earlier finished analyses, oldest first. */
  scoreHistory: { date: string; score: number }[];
};

/** The memory of a site, or null when there is nothing to remember yet. */
export async function siteMemory(siteId: string): Promise<SiteMemory | null> {
  const snap = await sitesCol().doc(siteId).get();
  const site = snap.data() as (MonitoredSite & { memoryNote?: string | null }) | undefined;
  if (!site) return null;
  const [marks, reports] = await Promise.all([
    allMarks(siteId),
    db().collection("deepReports").where("siteId", "==", siteId).select("status", "finishedAt", "analysis.riskScore").get(),
  ]);
  const checks = await checksFor(siteId, marks);
  const start = site.startDeepId ? await db().collection("deepReports").doc(site.startDeepId).get() : null;
  const scores = [...(start?.exists ? [start] : []), ...reports.docs]
    .filter((d) => d.get("status") === "done" && typeof d.get("analysis.riskScore") === "number" && d.get("finishedAt"))
    .map((d) => ({ at: d.get("finishedAt").toMillis() as number, score: d.get("analysis.riskScore") as number }))
    .sort((a, b) => a.at - b.at)
    .slice(-MAX_SCORES)
    .map(({ at, score }) => ({ date: new Date(at).toISOString().slice(0, 10), score }));
  const actions = marks.filter((m) => m.kind === "action");
  const memory: SiteMemory = {
    about: site.memoryNote?.trim() || null,
    ownerSaysDone: actions
      .filter((m) => m.status === "done")
      .slice(0, MAX_ITEMS)
      .map((m) => ({ id: m.ref, title: m.label, lastCheck: checks.get(m.ref)?.status ?? null })),
    ownerSaysDoesNotApply: {
      actions: actions.filter((m) => m.status === "not_applicable").slice(0, MAX_ITEMS).map((m) => ({ id: m.ref, title: m.label, reason: m.reason })),
      pages: marks
        .filter((m) => m.kind === "page" && m.status === "not_applicable")
        .slice(0, MAX_ITEMS)
        .map((m) => ({ page: m.ref, reason: m.reason })),
    },
    scoreHistory: scores,
  };
  const empty =
    !memory.about && !memory.ownerSaysDone.length && !memory.ownerSaysDoesNotApply.actions.length && !memory.ownerSaysDoesNotApply.pages.length && scores.length < 2;
  return empty ? null : memory;
}

/** The owner's reason for each page they set aside, by page key (host and path, no www). */
export const ownerPageNotes = (memory: SiteMemory | null) =>
  new Map((memory?.ownerSaysDoesNotApply.pages ?? []).map((p) => [p.page, p.reason ?? "The owner says this page is fine as it is."]));

export async function setMemoryNote(siteId: string, note: string) {
  const text = note.trim().slice(0, MAX_MEMORY_NOTE);
  await sitesCol().doc(siteId).update({ memoryNote: text || FieldValue.delete() });
}
