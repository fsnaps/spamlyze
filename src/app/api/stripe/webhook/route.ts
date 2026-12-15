import type Stripe from "stripe";
import { confirmPayment } from "@/lib/deep/job";
import { fulfillCreditPurchase } from "@/lib/api/purchase";
import { fulfillTopUpIntent } from "@/lib/api/topup";
import { stripe } from "@/lib/stripe";
import { handleMonitoringEvent } from "@/lib/monitoring/billing";

// Backup for the success redirect: starts the report, or credits an API account, even if the
// buyer closes the tab.
export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return new Response("Webhook not configured", { status: 503 });
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(await request.text(), request.headers.get("stripe-signature") ?? "", secret);
  } catch {
    return new Response("Bad signature", { status: 400 });
  }
  // Monitoring subscriptions (checkout, subscription changes, failed renewals).
  if (await handleMonitoringEvent(event)) return new Response("ok");
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    const session = event.data.object;
    if (session.metadata?.kind === "api_credits") {
      await fulfillCreditPurchase(session);
    } else if (session.metadata?.deepId) {
      await confirmPayment(session.metadata.deepId, session.id);
    }
  }
  if (event.type === "payment_intent.succeeded") await fulfillTopUpIntent(event.data.object);
  return new Response("ok");
}
