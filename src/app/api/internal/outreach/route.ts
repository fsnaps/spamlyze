import { connection } from "next/server";
import { inspectCandidates, sendNext, verifyOutreachCron } from "@/lib/outreach/queue";

/**
 * Called by Cloud Scheduler (header x-spamlyze-cron, shown on /admin/outreach):
 * ?step=inspect hourly (checks queued domains), ?step=send once a day on weekdays (sends one email).
 */
export async function POST(request: Request) {
  await connection();
  if (!verifyOutreachCron(request.headers.get("x-spamlyze-cron"))) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  const step = new URL(request.url).searchParams.get("step");
  if (step === "inspect") return Response.json(await inspectCandidates());
  if (step === "send") return Response.json(await sendNext());
  return Response.json({ error: "Unknown step" }, { status: 400 });
}
