import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { parseAcquisition } from "@/lib/ads/source";
import { db } from "@/lib/firebase-admin";
import { track } from "@/lib/stats";
import { DROP_CHECKS, DROP_CHECK_DAYS, DROP_KINDS, type DropKind } from "@/lib/traffic-drop/log";

/**
 * Counts the checks made on the traffic drop checker, for /admin. The page only sends how it went (export or
 * Search Console, kind of result, whether the visit started with a Google Ads click): no site, date or figure,
 * and nothing about the visitor is stored. Each check is also kept as one line, the same words and the time,
 * for the "Latest traffic drop checks" list, then deleted after DROP_CHECK_DAYS (Firestore TTL on expiresAt).
 */
const COUNTS = {
  offered: { dropExports: 1, dropOffered: 1 },
  other: { dropExports: 1 },
  failed: { dropExportsFailed: 1 },
} as const;

export async function POST(request: Request) {
  // Browsers say where a call comes from: other sites and most scripts aren't counted.
  if (request.headers.get("sec-fetch-site") !== "same-origin") return new Response(null, { status: 204 });
  const body = (await request.json().catch(() => null)) as { result?: unknown; source?: unknown; via?: unknown; kind?: unknown } | null;
  const result = body?.result;
  if (result === "offered" || result === "other" || result === "failed") {
    const ads = !!parseAcquisition(body?.source);
    const via = body?.via === "gsc" ? "gsc" : "export";
    const kind = DROP_KINDS.includes(body?.kind as DropKind) ? (body?.kind as DropKind) : null;
    await Promise.all([
      track({ ...COUNTS[result], ...(ads && result !== "failed" && { adsDropExports: 1 }) }),
      db()
        .collection(DROP_CHECKS)
        .add({ createdAt: FieldValue.serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + DROP_CHECK_DAYS * 86_400_000), result, via, kind, ads })
        .catch((err) => console.error("drop check log failed", err instanceof Error ? err.message : err)),
    ]);
  }
  return new Response(null, { status: 204 });
}
