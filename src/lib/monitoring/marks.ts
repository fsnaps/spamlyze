import "server-only";
import { createHash } from "node:crypto";
import { FieldValue, type Timestamp } from "firebase-admin/firestore";
import { db } from "@/lib/firebase-admin";
import { actionId } from "@/lib/deep/actions";
import { getDeepReport } from "@/lib/deep/job";
import { pageKey } from "@/lib/gsc/data";
import { deepIdOf, sitesCol, type MonitoredSite } from "./store";
import { MAX_REASON, type MarkInput, type MarkKind, type Marks, type MarkStatus } from "./mark-types";

// What the owner says about an action ("done", "not applicable") or a page to review.
//   monitoredSites/{site}/marks/{kind_hash(ref)}
// An action is identified by its stable id, a page by its address: marks outlive the report they
// were made on, so the next analysis of the site finds them.

export type MarkDoc = {
  kind: MarkKind;
  /** Action id, or page key (host and path, no www). */
  ref: string;
  status: MarkStatus;
  reason: string | null;
  /** Action title or page address when it was marked, readable without the report. */
  label: string;
  deepId: string;
  markedAt: Timestamp;
};

const marksCol = (siteId: string) => sitesCol().doc(siteId).collection("marks");
const refOf = (kind: MarkKind, ref: string) => (kind === "page" ? pageKey(ref) : ref);
const docId = (kind: MarkKind, ref: string) => `${kind}_${createHash("sha256").update(refOf(kind, ref)).digest("hex").slice(0, 32)}`;

/** The marks of a site, for the actions and pages of the report on screen (keyed by action id and page address). */
export async function marksFor(siteId: string, actionIds: string[], urls: string[]): Promise<{ actions: Marks; pages: Marks }> {
  const byRef = new Map(
    (await marksCol(siteId).get()).docs.map((d) => {
      const m = d.data() as MarkDoc;
      return [`${m.kind}:${m.ref}`, { status: m.status, reason: m.reason }];
    }),
  );
  const pick = (kind: MarkKind, refs: string[]): Marks =>
    Object.fromEntries(
      refs.flatMap((ref) => {
        const mark = byRef.get(`${kind}:${refOf(kind, ref)}`);
        return mark ? [[ref, mark]] : [];
      }),
    );
  return { actions: pick("action", actionIds), pages: pick("page", urls) };
}

/** Every mark of a site, latest first, whichever report it was made on (admin). */
export async function allMarks(siteId: string): Promise<MarkDoc[]> {
  const snap = await marksCol(siteId).get();
  return snap.docs.map((d) => d.data() as MarkDoc).sort((a, b) => (b.markedAt?.toMillis() ?? 0) - (a.markedAt?.toMillis() ?? 0));
}

export class UnknownMarkTarget extends Error {}

/** Records or clears (status null) a mark. The action or page must be in the site's current report. */
export async function setMark(site: MonitoredSite & { id: string }, { kind, ref, status, reason }: MarkInput): Promise<void> {
  const doc = marksCol(site.id).doc(docId(kind, ref));
  if (status === null) {
    await doc.delete();
    return;
  }
  const deepId = deepIdOf(site);
  if (!deepId) throw new UnknownMarkTarget();
  let label: string | undefined;
  if (kind === "action") {
    const actions = (await getDeepReport(deepId))?.analysis?.actions ?? [];
    label = actions.find((a, i) => actionId(a, i) === ref)?.title;
  } else {
    const page = await db().collection("deepReports").doc(deepId).collection("pages").where("url", "==", ref).limit(1).select("url").get();
    label = page.docs[0]?.get("url");
  }
  if (!label) throw new UnknownMarkTarget();
  await doc.set({
    kind,
    ref: refOf(kind, ref),
    status,
    reason: status === "not_applicable" ? reason?.trim().slice(0, MAX_REASON) || null : null,
    label,
    deepId,
    markedAt: FieldValue.serverTimestamp(),
  });
}
