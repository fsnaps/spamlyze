import { getDeepReport, isDeepId, startWithoutGsc } from "@/lib/deep/job";
import { publicStatus } from "@/lib/deep/status";

/** "Start without Search Console": a paid site report waiting for it starts now. */
export async function POST(_request: Request, ctx: RouteContext<"/api/deep/[id]/start">) {
  const { id } = await ctx.params;
  if (!isDeepId(id)) return Response.json({ error: "Not found" }, { status: 404 });
  await startWithoutGsc(id);
  const report = await getDeepReport(id);
  if (!report) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(publicStatus(report));
}
