import { track } from "@/lib/stats";

/**
 * Counts the exports opened on the traffic drop checker, for /admin. The page only sends how it went:
 * no site, date or figure, and nothing about the visitor is stored.
 */
const COUNTS = {
  offered: { dropExports: 1, dropOffered: 1 },
  other: { dropExports: 1 },
  failed: { dropExportsFailed: 1 },
} as const;

export async function POST(request: Request) {
  // Browsers say where a call comes from: other sites and most scripts aren't counted.
  if (request.headers.get("sec-fetch-site") !== "same-origin") return new Response(null, { status: 204 });
  const body = (await request.json().catch(() => null)) as { result?: unknown } | null;
  const result = body?.result;
  if (result === "offered" || result === "other" || result === "failed") await track(COUNTS[result]);
  return new Response(null, { status: 204 });
}
