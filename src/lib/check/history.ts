import "server-only";
import { db } from "@/lib/firebase-admin";

// The free Quick Check runs once per site per year: a domain checked before gets its earlier result back,
// with a banner on top saying so and pointing to the next step (Deep Report, or Monitoring once the
// site has a Deep Report). Only checks run from the site count: API checks are paid by integrators.
// A check blocked by robots.txt doesn't count either, so the owner can run it again after a fix.

/** How long a free Quick Check of a domain blocks a new one (decided by fs: one year). */
export const REPEAT_WINDOW_MS = 365 * 86_400_000;

/** Id of the latest Quick Check of this domain run from the site in the last year, or null. */
export async function priorSiteCheck(domain: string, now = Date.now()): Promise<string | null> {
  const snap = await db()
    .collection("checks")
    .where("domain", "==", domain)
    .select("createdAt", "source", "robotsBlocked")
    .get();
  let best: { id: string; at: number } | null = null;
  for (const doc of snap.docs) {
    if (doc.get("source") === "api" || doc.get("robotsBlocked") === true) continue;
    const at = (doc.get("createdAt") as FirebaseFirestore.Timestamp | undefined)?.toMillis?.() ?? 0;
    if (now - at > REPEAT_WINDOW_MS) continue;
    if (!best || at > best.at) best = { id: doc.id, at };
  }
  return best?.id ?? null;
}

/** True when the domain has a Deep Report that was paid for (or is part of a Monitoring plan). */
export async function hasDeepReport(domain: string): Promise<boolean> {
  const snap = await db()
    .collection("deepReports")
    .where("domain", "==", domain)
    .select("status", "paidAt", "test", "source")
    .get();
  return snap.docs.some(
    (d) =>
      d.get("test") !== true &&
      d.get("status") !== "awaiting_payment" &&
      d.get("status") !== "failed" &&
      (d.get("paidAt") || d.get("source") === "monitoring"),
  );
}
