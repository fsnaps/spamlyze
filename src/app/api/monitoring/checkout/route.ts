import { cookies } from "next/headers";
import { accountEmail } from "@/lib/account/session";
import { createMonitoringCheckout, monitoringEnabled, MonitoringError } from "@/lib/monitoring/billing";
import { BOUGHT_COOKIE, REFERRAL_COOKIE } from "@/lib/referrals/config";
import { visitorReward } from "@/lib/referrals/visitor";

/** POST {plan, acceptedNoGuarantee, fromDeepId?}: Stripe Checkout for a Monitoring plan (signed-in customers). */
export async function POST(request: Request) {
  if (!monitoringEnabled()) return Response.json({ error: "Not found." }, { status: 404 });
  const email = await accountEmail();
  if (!email) return Response.json({ error: "Please sign in first." }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { plan?: unknown; acceptedNoGuarantee?: unknown; fromDeepId?: unknown; source?: unknown } | null;
  const jar = await cookies();
  try {
    const url = await createMonitoringCheckout({
      email,
      planId: body?.plan,
      acceptedNoGuarantee: body?.acceptedNoGuarantee,
      fromDeepId: body?.fromDeepId,
      source: body?.source,
      reward: await visitorReward("monitoring"),
      referralCode: jar.has(BOUGHT_COOKIE) ? undefined : jar.get(REFERRAL_COOKIE)?.value,
    });
    return Response.json({ url });
  } catch (err) {
    if (err instanceof MonitoringError) return Response.json({ error: err.message }, { status: err.status });
    console.error("monitoring checkout failed", err instanceof Error ? err.message : err);
    return Response.json({ error: "Payments are temporarily unavailable. Please try again later." }, { status: 500 });
  }
}
