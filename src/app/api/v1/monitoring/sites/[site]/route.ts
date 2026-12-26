import { authenticate } from "@/lib/api/http";
import { getActionPlan } from "@/lib/api/monitoring";

/** GET /v1/monitoring/sites/{id or domain}?action={actionId}&pages=all: the site's action plan, marks and verifications. */
export async function GET(request: Request, ctx: RouteContext<"/api/v1/monitoring/sites/[site]">) {
  const auth = await authenticate(request);
  if (auth instanceof Response) return auth;
  const { site } = await ctx.params;
  const q = new URL(request.url).searchParams;
  return getActionPlan(auth, decodeURIComponent(site), { actionId: q.get("action") ?? undefined, allPages: q.get("pages") === "all" });
}
