import { clientIp } from "@/lib/check/guard";
import { canViewDeep } from "@/lib/deep/access";
import { getDeepReport, isDeepId } from "@/lib/deep/job";
import { buildQuote, checkSiteAccess } from "@/lib/deep/quote";
import { blockedByFirewall } from "@/lib/deep/status";

/**
 * "Test access again" on a report that failed behind a firewall: the free access test (no Claude call,
 * nothing charged). When the site lets us through, answers with a new quote for the same site, so the
 * buyer can run the Deep Report again in one click. Nothing restarts on its own: the failed report was
 * refunded, the new one is a new purchase.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/deep/[id]/retest">) {
  const { id } = await ctx.params;
  const report = isDeepId(id) ? await getDeepReport(id) : null;
  if (!report || !(await canViewDeep(id, report))) return Response.json({ error: "Not found" }, { status: 404 });
  if (report.status !== "failed" || !blockedByFirewall(report.error) || report.source === "api" || report.source === "monitoring") {
    return Response.json({ error: "This report can't be tested again." }, { status: 400 });
  }
  const url = new URL(report.inputUrl);
  const access = await checkSiteAccess(url, clientIp(request.headers));
  if (!access.ok) {
    return Response.json({ ok: false, error: access.error, tried: access.test?.tried ?? null, challenged: access.test?.challenged ?? null });
  }
  try {
    const quote = await buildQuote(url, access.site.sitemapUrlCount, report.tier !== "small", report.acquisition, id, report.fromTrafficDrop);
    return Response.json({ ok: true, tried: access.test?.tried ?? null, quote });
  } catch (err) {
    console.error("deep retest quote failed", err instanceof Error ? err.message : err);
    return Response.json({ ok: true, tried: access.test?.tried ?? null, error: "Payments are temporarily unavailable. Please try again later." });
  }
}
