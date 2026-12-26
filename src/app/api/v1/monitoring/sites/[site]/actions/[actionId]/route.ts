import { apiError, authenticate } from "@/lib/api/http";
import { markAction } from "@/lib/api/monitoring";

/** POST /v1/monitoring/sites/{site}/actions/{actionId} {"status": "done" | "not_applicable" | "todo", "reason": "..."} */
export async function POST(request: Request, ctx: RouteContext<"/api/v1/monitoring/sites/[site]/actions/[actionId]">) {
  const auth = await authenticate(request);
  if (auth instanceof Response) return auth;
  const { site, actionId } = await ctx.params;
  const body = (await request.json().catch(() => null)) as { status?: unknown; reason?: unknown } | null;
  if (!body || typeof body !== "object") return apiError(400, "invalid_body", 'Send a JSON body: {"status": "done"}');
  return markAction(auth, decodeURIComponent(site), decodeURIComponent(actionId), body);
}
