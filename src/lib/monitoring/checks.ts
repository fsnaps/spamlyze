import "server-only";
import { createHash } from "node:crypto";
import { FieldValue, type Timestamp } from "firebase-admin/firestore";
import { fetchPage, mapLimit, robotsFilter, type PageData } from "@/lib/check/crawl";
import { db } from "@/lib/firebase-admin";
import { actionId } from "@/lib/deep/actions";
import { judgeFixes, type PageNow } from "@/lib/deep/analyze";
import { contentPrint } from "@/lib/deep/print";
import { getDeepReport } from "@/lib/deep/job";
import { reviewOf, type ReviewedPage } from "@/lib/deep/review";
import type { DeepPage } from "@/lib/deep/types";
import { pageKey } from "@/lib/gsc/data";
import { logCheck } from "./history";
import { allMarks, type MarkDoc } from "./marks";
import { recordSpend } from "./spend";
import { sitesCol, type MonitoredSite } from "./store";

// Checks an action the customer ticked "Done": loads its pages again and compares them with the report
// the action was ticked on. Claude only reads the pages that changed, and never the same version twice.
//   monitoredSites/{site}/checks/{hash(action id)}   the latest check of each action

/** Pages of one action loaded again, the ones that lose the most clicks first. Keeps a check under a minute or so. */
const MAX_PAGES = 60;
const CONCURRENCY = 6;
const TIMEOUT_MS = 10_000;
const JUDGE_BATCH = 20;

/** unchanged: same page as in the report. unreachable: we couldn't load it this time. */
export type PageResult = "fixed" | "not_fixed" | "unclear" | "unchanged" | "unreachable";
export type CheckedPage = { url: string; result: PageResult; note: string; print: string | null };
/** manual: the action has no page to load again (a sitemap, for example), so someone has to look. */
export type CheckStatus = "confirmed" | "partial" | "not_detected" | "unreachable" | "manual";

export type ActionCheck = {
  /** Action id, and the report it was ticked on. */
  ref: string;
  deepId: string;
  label: string;
  status: CheckStatus;
  pages: CheckedPage[];
  /** The last version read of each page, kept when a page doesn't load so that it isn't judged twice. */
  read: CheckedPage[];
  /** Pages of the action, more than `pages` when there are too many to load them all. */
  totalPages: number;
  /** Pages Claude read this time, and the tokens it took. */
  pagesJudged: number;
  usage: { input: number; output: number };
  /** When the fix was first confirmed since the action was ticked. Null or absent (older checks) when it isn't known. */
  confirmedAt?: Timestamp | null;
  checkedAt: Timestamp;
};

export class CheckError extends Error {}

const checksCol = (siteId: string) => sitesCol().doc(siteId).collection("checks");
const checkDoc = (siteId: string, ref: string) => checksCol(siteId).doc(createHash("sha256").update(ref).digest("hex").slice(0, 32));

/** The latest check of each ticked action, by action id. A check made before the action was ticked again is left out. */
export async function checksFor(siteId: string, marks: MarkDoc[]): Promise<Map<string, ActionCheck>> {
  const byRef = new Map((await checksCol(siteId).get()).docs.map((d) => [d.get("ref") as string, d.data() as ActionCheck]));
  return new Map(
    marks.flatMap((m) => {
      const check = m.kind === "action" && m.status === "done" ? byRef.get(m.ref) : undefined;
      const current = check && check.deepId === m.deepId && check.checkedAt.toMillis() >= m.markedAt.toMillis();
      return current ? [[m.ref, check] as const] : [];
    }),
  );
}

/** The page as it is now, or why we couldn't tell. */
async function pageNow(before: PageData, origin: string): Promise<{ now: PageNow } | { now: null; error: string }> {
  const { page, error } = await fetchPage(before.url, origin, TIMEOUT_MS);
  if (page) return { now: pageKey(page.url) === pageKey(before.url) ? page : { redirectedTo: page.url } };
  if (error === "http_404" || error === "http_410") return { now: { removed: true } };
  return { now: null, error };
}

const statusOf = (pages: CheckedPage[]): CheckStatus => {
  const count = (r: PageResult) => pages.filter((p) => p.result === r).length;
  if (!pages.length) return "manual";
  if (count("unreachable") === pages.length) return "unreachable";
  if (count("fixed") === pages.length) return "confirmed";
  return count("fixed") ? "partial" : "not_detected";
};

/** Checks one ticked action and stores the result. Throws CheckError with a reason to show. */
export async function checkAction(siteId: string, ref: string): Promise<ActionCheck> {
  const site = /^[A-Za-z0-9]{10,40}$/.test(siteId) ? ((await sitesCol().doc(siteId).get()).data() as MonitoredSite | undefined) : undefined;
  if (!site) throw new CheckError("Unknown site.");
  if (site.status !== "active") throw new CheckError("This site is paused.");
  const marks = await allMarks(siteId);
  const mark = marks.find((m) => m.kind === "action" && m.ref === ref && m.status === "done");
  if (!mark) throw new CheckError("The customer no longer says this action is done.");
  // The report they worked from is the "before", even when a follow-up has replaced it since.
  const report = await getDeepReport(mark.deepId);
  const action = report?.analysis?.actions.find((a, i) => actionId(a, i) === ref);
  if (!report || !action) throw new CheckError("The report this action comes from is gone.");

  const pagesCol = db().collection("deepReports").doc(mark.deepId).collection("pages");
  const light = await pagesCol.orderBy("index").select("url", "wordCount", "verdict", "actionId").get();
  const docIds = new Map(light.docs.map((d) => [d.get("url") as string, d.id]));
  // Pages the customer set aside as "doesn't apply" aren't part of what they say they fixed.
  const setAside = new Set(marks.filter((m) => m.kind === "page" && m.status === "not_applicable").map((m) => m.ref));
  const targets = (reviewOf(report, light.docs.map((d) => d.data() as ReviewedPage)).byAction().groups.get(ref) ?? []).filter(
    (p) => !setAside.has(pageKey(p.url)),
  );
  const urls = targets.slice(0, MAX_PAGES).map((p) => p.url);
  const before = urls.length ? (await db().getAll(...urls.map((u) => pagesCol.doc(docIds.get(u)!)))).map((d) => d.data() as DeepPage) : [];

  const last = (await checkDoc(siteId, ref).get()).data() as ActionCheck | undefined;
  const read = new Map((last?.deepId === mark.deepId ? last.read : []).map((p) => [p.url, p]));

  const origin = report.origin ?? new URL(report.inputUrl).origin;
  const allowed = before.length ? await robotsFilter(origin) : () => true;
  const toJudge: { index: number; now: PageNow }[] = [];
  const pages: CheckedPage[] = await mapLimit(
    before.map((page, index) => ({ page, index })),
    CONCURRENCY,
    async ({ page, index }) => {
      const base = { url: page.url, print: null };
      if (!allowed(page.url)) return { ...base, result: "unreachable", note: "robots.txt blocks our crawler." };
      const found = await pageNow(page, origin);
      if (!found.now) return { ...base, result: "unreachable", note: `We couldn't load it (${found.error}).` };
      const print = contentPrint(found.now);
      if (print === contentPrint(page)) return { ...base, print, result: "unchanged", note: "Nothing changed on this page." };
      const known = read.get(page.url);
      if (known?.print === print) return known;
      toJudge.push({ index, now: found.now });
      return { ...base, print, result: "unclear", note: "" };
    },
  );

  const batches = Array.from({ length: Math.ceil(toJudge.length / JUDGE_BATCH) }, (_, i) => toJudge.slice(i * JUDGE_BATCH, (i + 1) * JUDGE_BATCH));
  const results = await Promise.all(
    batches.map((b) => judgeFixes(action, b.map(({ index, now }) => ({ before: before[index], problem: before[index].verdict?.note ?? "", now })))),
  );
  const usage = { input: 0, output: 0 };
  results.forEach((res, bi) => {
    usage.input += res.usage.input;
    usage.output += res.usage.output;
    res.verdicts.forEach((v, i) => Object.assign(pages[batches[bi][i].index], v));
  });

  for (const p of pages) if (p.print) read.set(p.url, p);
  const status = statusOf(pages);
  // Checked again since (admin button): the fix keeps the date it was first confirmed.
  const known = last?.status === "confirmed" && last.deepId === mark.deepId && last.checkedAt.toMillis() >= mark.markedAt.toMillis();
  const check: Omit<ActionCheck, "checkedAt" | "confirmedAt"> = {
    ref,
    deepId: mark.deepId,
    label: action.title,
    status,
    pages,
    read: [...read.values()],
    totalPages: targets.length,
    pagesJudged: toJudge.length,
    usage,
  };
  await checkDoc(siteId, ref).set({
    ...check,
    confirmedAt: status !== "confirmed" ? null : known ? (last.confirmedAt ?? last.checkedAt) : FieldValue.serverTimestamp(),
    checkedAt: FieldValue.serverTimestamp(),
  });
  if (toJudge.length) await recordSpend(siteId, usage);
  // The check above only keeps the latest result of each action; the customer's history keeps them all.
  await logCheck(siteId, check);
  return (await checkDoc(siteId, ref).get()).data() as ActionCheck;
}
