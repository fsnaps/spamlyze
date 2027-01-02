import "server-only";
import type { Timestamp } from "firebase-admin/firestore";
import { db } from "@/lib/firebase-admin";
import { AD_SOURCE } from "@/lib/ads/source";

export type DayRefunds = { count: number; cents: number; adsCents: number; dropCents: number; adsDropCents: number };

/**
 * Deep Reports refunded on Stripe, by UTC day of the refund, for the admin revenue (net of refunds).
 * Read from the reports themselves, so refunds made before this existed count too: those have no
 * refundedAt / refundedCents, so their price and the day they failed stand in. API reports are left
 * out: their refund puts credits back on a balance, the money was counted when the credits were bought.
 */
export async function refundsByDay(lastDays: number): Promise<Map<string, DayRefunds>> {
  // The same UTC days as the daily stats, today included.
  const sinceDay = new Date(Date.now() - (lastDays - 1) * 86_400_000).toISOString().slice(0, 10);
  const snap = await db()
    .collection("deepReports")
    .where("refunded", "==", true)
    .select("refundedAt", "refundedCents", "priceCents", "finishedAt", "paidAt", "createdAt", "accountId", "test", "acquisition", "fromTrafficDrop")
    .get();
  const days = new Map<string, DayRefunds>();
  for (const d of snap.docs) {
    if (d.get("accountId") || d.get("test")) continue;
    const at = (d.get("refundedAt") ?? d.get("finishedAt") ?? d.get("paidAt") ?? d.get("createdAt")) as Timestamp | undefined;
    if (!at?.toDate) continue;
    const day = at.toDate().toISOString().slice(0, 10);
    if (day < sinceDay) continue;
    const cents = (d.get("refundedCents") ?? d.get("priceCents") ?? 0) as number;
    const r = days.get(day) ?? { count: 0, cents: 0, adsCents: 0, dropCents: 0, adsDropCents: 0 };
    r.count++;
    r.cents += cents;
    if (d.get("acquisition") === AD_SOURCE) r.adsCents += cents;
    if (d.get("fromTrafficDrop")) r.dropCents += cents;
    if (d.get("fromTrafficDrop") && d.get("acquisition") === AD_SOURCE) r.adsDropCents += cents;
    days.set(day, r);
  }
  return days;
}

export function totalRefunds(days: Map<string, DayRefunds>): DayRefunds {
  const t = { count: 0, cents: 0, adsCents: 0, dropCents: 0, adsDropCents: 0 };
  for (const r of days.values()) {
    t.count += r.count;
    t.cents += r.cents;
    t.adsCents += r.adsCents;
    t.dropCents += r.dropCents;
    t.adsDropCents += r.adsDropCents;
  }
  return t;
}
