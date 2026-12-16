import { db } from "@/lib/firebase-admin";
import type { Analysis } from "@/lib/check/analyze";

/** How far back a Quick Check still counts as "the one this buyer ran before paying". */
const LOOKBACK_MS = 30 * 24 * 3600 * 1000;

export type PriorQuickCheck = {
  id: string;
  createdAt: Date;
  pagesAnalyzed: number;
  analysis: Analysis;
};

/**
 * The latest Quick Check of the same domain run before this Deep Report, within 30 days.
 * Lets the report say which Quick Check warnings held up on the whole site and which didn't,
 * so a warning that disappears reads as a finding, not as something missing.
 */
export async function priorQuickCheck(domain: string, before: Date): Promise<PriorQuickCheck | null> {
  const snap = await db()
    .collection("checks")
    .where("domain", "==", domain)
    .select("createdAt", "pagesAnalyzed", "analysis")
    .get();
  let best: PriorQuickCheck | null = null;
  for (const doc of snap.docs) {
    const createdAt = doc.get("createdAt")?.toDate?.() as Date | undefined;
    const analysis = doc.get("analysis") as Analysis | null;
    if (!createdAt || !analysis?.signals?.length) continue;
    if (createdAt > before || before.getTime() - createdAt.getTime() > LOOKBACK_MS) continue;
    if (!best || createdAt > best.createdAt) {
      best = { id: doc.id, createdAt, pagesAnalyzed: (doc.get("pagesAnalyzed") as number) ?? 0, analysis };
    }
  }
  return best;
}

const RANK: Record<string, number> = { unknown: -1, low: 0, moderate: 1, high: 2 };

export type SignalChange = {
  id: string;
  quick: { level: string; score: number };
  deep: { level: string; score: number };
  /** cleared: flagged in the Quick Check, low here. confirmed: flagged in both. raised: not flagged before, flagged now. */
  kind: "cleared" | "confirmed" | "raised" | "same";
};

const flaggedLevel = (level: string) => level === "moderate" || level === "high";

export type ComparableSignal = { id: string; level: string; score: number };

export function compareSignals(quick: Analysis, deep: { signals: ComparableSignal[] }): SignalChange[] {
  return deep.signals
    .map((d): SignalChange | null => {
      const q = quick.signals.find((s) => s.id === d.id);
      if (!q || q.level === "unknown" || d.level === "unknown") return null;
      const kind: SignalChange["kind"] =
        flaggedLevel(q.level) && !flaggedLevel(d.level)
          ? "cleared"
          : flaggedLevel(q.level) && flaggedLevel(d.level)
            ? "confirmed"
            : !flaggedLevel(q.level) && flaggedLevel(d.level)
              ? "raised"
              : "same";
      return { id: d.id, quick: { level: q.level, score: q.score }, deep: { level: d.level, score: d.score }, kind };
    })
    .filter((c): c is SignalChange => c !== null)
    .sort((x, y) => RANK[y.quick.level] - RANK[x.quick.level] || y.quick.score - x.quick.score);
}
