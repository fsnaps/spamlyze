import { apiError, authenticate } from "@/lib/api/http";
import { addMonitoredSite, listMonitoredSites } from "@/lib/api/monitoring";

/** GET /v1/monitoring/sites: the Monitoring subscription of the key's email and its sites. Included in the subscription. */
export async function GET(request: Request) {
  const ctx = await authenticate(request);
  if (ctx instanceof Response) return ctx;
  return listMonitoredSites(ctx);
}

/** POST /v1/monitoring/sites {"url": "example.com"}: adds a site to the plan (uses one of its places, can't be undone). */
export async function POST(request: Request) {
  const ctx = await authenticate(request);
  if (ctx instanceof Response) return ctx;
  const body = (await request.json().catch(() => null)) as { url?: unknown } | null;
  if (!body || typeof body !== "object") return apiError(400, "invalid_body", 'Send a JSON body: {"url": "example.com"}');
  return addMonitoredSite(ctx, body.url);
}
