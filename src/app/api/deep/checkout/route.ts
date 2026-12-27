import { clientIp } from "@/lib/check/guard";
import { normalizeInputUrl, FetchBlockedError } from "@/lib/check/safe-fetch";
import { buildQuote, checkSiteAccess } from "@/lib/deep/quote";
import { parseAcquisition } from "@/lib/ads/source";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { url?: unknown; large?: unknown; source?: unknown } | null;
  const acquisition = parseAcquisition(body?.source);
  let url: URL;
  try {
    url = normalizeInputUrl(typeof body?.url === "string" ? body.url : "");
  } catch (err) {
    return Response.json({ error: err instanceof FetchBlockedError ? err.message : "That doesn't look like a valid website address." }, { status: 400 });
  }
  // Make sure we can reach the site and read its pages (free access test), and count its pages to
  // price it, before taking payment.
  const access = await checkSiteAccess(url, clientIp(request.headers));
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
    return Response.json(await buildQuote(url, access.site.sitemapUrlCount, body?.large === true, acquisition));
  } catch (err) {
    console.error("deep checkout failed", err instanceof Error ? err.message : err);
    return Response.json({ error: "Payments are temporarily unavailable. Please try again later." }, { status: 500 });
  }
}
