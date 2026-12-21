import { runDueChecks, verifyMonitoringChecksCron } from "@/lib/monitoring/auto-checks";

/**
 * Called by Cloud Scheduler (header x-spamlyze-cron, command shown on /admin/monitoring): checks the
 * actions customers ticked "Done" that are due. Does nothing while MONITORING_AUTO_CHECKS isn't "true".
 */
export async function POST(request: Request) {
  if (!verifyMonitoringChecksCron(request.headers.get("x-spamlyze-cron"))) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  return Response.json(await runDueChecks());
}
