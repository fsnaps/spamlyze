import { runDueChecks, verifyMonitoringChecksCron } from "@/lib/monitoring/auto-checks";
import { settleReferrals } from "@/lib/referrals/program";

/**
 * Called by Cloud Scheduler (header x-spamlyze-cron, command shown on /admin/monitoring): checks the
 * actions customers ticked "Done" that are due (unless MONITORING_AUTO_CHECKS is off), and counts the
 * referrals old enough to earn a reward (unless REFERRALS_ENABLED is off).
 */
export async function POST(request: Request) {
  if (!verifyMonitoringChecksCron(request.headers.get("x-spamlyze-cron"))) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  const [referrals, checks] = await Promise.all([
    settleReferrals().catch((err) => {
      console.error("referrals failed", err instanceof Error ? err.message : err);
      return null;
    }),
    runDueChecks(),
  ]);
  return Response.json({ ...checks, referrals });
}
