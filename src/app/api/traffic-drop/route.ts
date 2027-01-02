import { parseAcquisition } from "@/lib/ads/source";
import { track } from "@/lib/stats";

/**
 * Counts the exports opened on the traffic drop checker, for /admin. The page only sends how it went:
 * no site, date or figure, and nothing about the visitor is stored. "source" only says the visit started
 * with a Google Ads click (lib/ads/source.ts).
 */
const COUNTS = {
  offered: { dropExports: 1, dropOffered: 1 },
  other: { dropExports: 1 },
  failed: { dropExportsFailed: 1 },
} as const;

export async function POST(request: Request) {
  // Browsers say where a call comes from: other sites and most scripts aren't counted.
  if (request.headers.get("sec-fetch-site") !== "same-origin") return new Response(null, { status: 204 });
  const body = (await request.json().catch(() => null)) as { result?: unknown; source?: unknown } | null;
  const result = body?.result;
  if (result === "offered" || result === "other" || result === "failed") {
    const fromAds = result !== "failed" && parseAcquisition(body?.source);
    await track({ ...COUNTS[result], ...(fromAds && { adsDropExports: 1 }) });
  }
  return new Response(null, { status: 204 });
}
