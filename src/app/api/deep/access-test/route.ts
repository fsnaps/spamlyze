import { clientIp } from "@/lib/check/guard";
import { FetchBlockedError, normalizeInputUrl } from "@/lib/check/safe-fetch";
import { checkSiteAccess } from "@/lib/deep/quote";

/**
 * The free access test before payment: up to ~100 pages at the crawl's pace, no Claude call. The
 * checkout form calls it alongside /api/deep/checkout, so the buyer reads the price while it runs; the
 * Pay button only waits for it if clicked before it ends. Only a firewall challenge blocks the payment:
 * anything else (site down, robots.txt) is already refused by the checkout itself.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { url?: unknown } | null;
  let url: URL;
  try {
    url = normalizeInputUrl(typeof body?.url === "string" ? body.url : "");
  } catch (err) {
    return Response.json({ ok: false, error: err instanceof FetchBlockedError ? err.message : "Invalid address." }, { status: 400 });
  }
  // The checkout, called alongside, already lists sites it can't reach: only the test's own finding is recorded here.
  const access = await checkSiteAccess(url, clientIp(request.headers), { recordOthers: false });
  if (!access.ok && access.reason === "challenge") {
    return Response.json({ ok: false, blocked: "challenge", error: `${access.error} You were not charged.` });
  }
  return Response.json({ ok: true, tried: access.ok ? (access.test?.tried ?? null) : null });
}
