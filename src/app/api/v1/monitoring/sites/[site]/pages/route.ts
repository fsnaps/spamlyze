import { apiError, authenticate } from "@/lib/api/http";
import { markPage } from "@/lib/api/monitoring";

/** POST /v1/monitoring/sites/{site}/pages {"url": "https://example.com/page", "status": "done" | "not_applicable" | "todo", "reason": "..."} */
export async function POST(request: Request, ctx: RouteContext<"/api/v1/monitoring/sites/[site]/pages">) {
  const auth = await authenticate(request);
  if (auth instanceof Response) return auth;
  const { site } = await ctx.params;
  const body = (await request.json().catch(() => null)) as { url?: unknown; status?: unknown; reason?: unknown } | null;
  if (!body || typeof body !== "object") return apiError(400, "invalid_body", 'Send a JSON body: {"url": "https://example.com/page", "status": "not_applicable"}');
  return markPage(auth, decodeURIComponent(site), body);
}
