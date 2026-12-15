import { accountEmail } from "@/lib/account/session";
import { createPortalSession, monitoringEnabled, MonitoringError } from "@/lib/monitoring/billing";

/** POST: opens Stripe's customer portal (card, invoices, plan, cancellation) for the signed-in customer. */
export async function POST() {
  if (!monitoringEnabled()) return Response.json({ error: "Not found." }, { status: 404 });
  const email = await accountEmail();
  if (!email) return Response.json({ error: "Please sign in first." }, { status: 401 });
  try {
    return Response.json({ url: await createPortalSession(email) });
  } catch (err) {
    if (err instanceof MonitoringError) return Response.json({ error: err.message }, { status: err.status });
    console.error("monitoring portal failed", err instanceof Error ? err.message : err);
    return Response.json({ error: "Billing is temporarily unavailable. Please try again later." }, { status: 500 });
  }
}
