import { authenticate } from "@/lib/api/http";
import { getMonitoringHistory } from "@/lib/api/monitoring";

/** GET /v1/monitoring/sites/{site}/history?limit=20&since=2026-12-20T00:00:00Z: full analyses and action checks, newest first. */
export async function GET(request: Request, ctx: RouteContext<"/api/v1/monitoring/sites/[site]/history">) {
  const auth = await authenticate(request);
  if (auth instanceof Response) return auth;
  const { site } = await ctx.params;
  const q = new URL(request.url).searchParams;
  return getMonitoringHistory(auth, decodeURIComponent(site), { limit: q.get("limit") ?? undefined, since: q.get("since") ?? undefined });
}
