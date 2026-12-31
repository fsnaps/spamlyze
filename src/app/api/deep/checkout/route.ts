import { clientIp } from "@/lib/check/guard";
import { normalizeInputUrl, FetchBlockedError } from "@/lib/check/safe-fetch";
import { buildQuote, checkSiteAccess } from "@/lib/deep/quote";
import { parseAcquisition } from "@/lib/ads/source";
import { cookies } from "next/headers";
import { CARRY_COOKIE, carryMark, readCarry } from "@/lib/gsc/carry";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { url?: unknown; large?: unknown; source?: unknown; trafficDrop?: unknown } | null;
  const acquisition = parseAcquisition(body?.source);
  let url: URL;
  try {
    url = normalizeInputUrl(typeof body?.url === "string" ? body.url : "");
  } catch (err) {
    return Response.json({ error: err instanceof FetchBlockedError ? err.message : "That doesn't look like a valid website address." }, { status: 400 });
  }
  // Make sure we can reach the site, and count its pages to price it, before taking payment. The full
  // access test (up to ~100 pages) runs alongside, from /api/deep/access-test, so the price shows at once.
  const access = await checkSiteAccess(url, clientIp(request.headers), { full: false });
  if (!access.ok) {
    return Response.json(
      {
        error: access.reason === "challenge" ? `${access.error} You were not charged.` : access.error,
        ...(access.reason === "challenge" && { blocked: "challenge", domain: url.hostname }),
      },
      { status: 400 },
    );
  }
  try {
    // Search Console connected on the traffic drop checker: the report will use it without asking again.
    const token = body?.trafficDrop === true ? readCarry((await cookies()).get(CARRY_COOKIE)?.value) : null;
    return Response.json(
      await buildQuote(url, access.site.sitemapUrlCount, body?.large === true, acquisition, undefined, body?.trafficDrop === true, token ? carryMark(token) : undefined),
    );
  } catch (err) {
    console.error("deep checkout failed", err instanceof Error ? err.message : err);
    return Response.json({ error: "Payments are temporarily unavailable. Please try again later." }, { status: 500 });
  }
}
