import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { accountEmail } from "@/lib/account/session";
import { fulfillFromRedirect, monitoringEnabled, offerFromDeep } from "@/lib/monitoring/billing";
import { getMonitoringPlan, monitoringPlans } from "@/lib/monitoring/plans";
import { isLive, sitesFor, subscriptionsFor } from "@/lib/monitoring/store";
import { ManageBillingButton, SubscribeForm } from "./forms";
import { visitorDiscount, visitorReward } from "@/lib/referrals/visitor";
import { PurchaseTracker } from "@/components/purchase-tracker";

// Subscribe to Monitoring, and manage billing once subscribed. Hidden (404) until
// MONITORING_ENABLED is "true". The dashboard is /monitor.
// Public copy rule: no re-check frequency and no guarantee anywhere on this page.

export const metadata: Metadata = { title: "Monitoring", robots: { index: false, follow: false } };

export default function SubscribePage({ searchParams }: PageProps<"/monitoring/subscribe">) {
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-12 sm:px-6">
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Subscribe searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Subscribe({ searchParams }: { searchParams: PageProps<"/monitoring/subscribe">["searchParams"] }) {
  await connection();
  if (!monitoringEnabled()) notFound();
  const params = await searchParams;
  const deepParam = typeof params.deep === "string" ? params.deep : null;
  const planParam = typeof params.plan === "string" ? params.plan : null;
  const email = await accountEmail();
  if (!email) {
    const query = new URLSearchParams();
    if (deepParam) query.set("deep", deepParam);
    if (planParam) query.set("plan", planParam);
    const next = `/monitoring/subscribe${query.size ? `?${query}` : ""}`;
    return (
      <div className="mx-auto max-w-md text-center">
        <h1 className="text-3xl font-semibold tracking-tight">Monitoring</h1>
        <p className="mt-3 text-muted">Sign in to subscribe. Your sites and their follow-up will be on this account.</p>
        <a href={`/api/account/login?next=${encodeURIComponent(next)}`} className="mt-6 inline-block rounded-full bg-accent px-5 py-2.5 font-medium text-white">
          Sign in with Google
        </a>
        <p className="mt-3 text-xs text-muted">We only read your email address.</p>
      </div>
    );
  }

  // Backup for the Stripe webhook: the buyer just came back from Checkout.
  if (typeof params.session === "string") await fulfillFromRedirect(email, params.session);
  const live = (await subscriptionsFor(email)).find((s) => isLive(s.status));
  if (live) {
    const plan = monitoringPlans().find((p) => p.id === live.plan);
    const sites = await sitesFor(live.id);
    return (
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Your Monitoring subscription</h1>
        {typeof params.session === "string" && (
          <>
            <p className="mt-3 text-green-700 dark:text-green-300">Thank you, your subscription is active.</p>
            {/* Full monthly price as the value, even with a first month offer: it's what the subscription is worth. */}
            {plan && (
              <PurchaseTracker
                id={params.session}
                value={plan.priceCents / 100}
                item={{ id: `monitoring_${plan.id}`, name: `Monitoring ${plan.name}` }}
              />
            )}
          </>
        )}
        <p className="mt-3 text-muted">
          {plan?.name ?? live.plan} · {email}
          {live.status === "past_due" && " · your last payment failed, please update your card"}
          {live.cancelAtPeriodEnd && live.currentPeriodEnd && ` · ends on ${live.currentPeriodEnd.toDate().toISOString().slice(0, 10)}`}
        </p>
        <Link href="/monitor" className="mt-6 inline-block rounded-full bg-accent px-5 py-2.5 font-medium text-white">
          Open your dashboard
        </Link>
        <h2 className="mt-8 font-semibold">Sites</h2>
        {sites.length ? (
          <ul className="mt-2 list-disc pl-5 text-sm">
            {sites.map((s) => (
              <li key={s.id}>
                {s.domain}
                {s.status === "paused" && <span className="text-muted"> (paused)</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted">No site yet. Add your first one from your dashboard.</p>
        )}
        <div className="mt-8">
          <ManageBillingButton />
        </div>
      </div>
    );
  }

  const offer = deepParam ? await offerFromDeep(deepParam) : null;
  const reward = offer ? null : await visitorReward("monitoring");
  const referral = offer || reward ? null : await visitorDiscount(null, email);
  return (
    <div>
      <h1 className="text-3xl font-semibold tracking-tight">Monitoring</h1>
      <p className="mt-3 max-w-2xl text-muted">
        {offer
          ? `Keep ${offer.domain} under watch, starting from the Deep Report you just bought. `
          : "We start with a Deep Report of your site. "}
        Spamlyze then re-checks the actions you mark as done and runs new analyses of your site, including when Google
        rolls out an update. Cancel anytime.{" "}
        <Link href="/monitoring" className="font-medium text-foreground underline underline-offset-4">
          How it works
        </Link>
      </p>
      {typeof params.canceled === "string" && <p className="mt-3 text-sm text-muted">Payment canceled. You can try again below.</p>}
      <SubscribeForm plans={monitoringPlans()} initialPlan={planParam ?? undefined} fromDeepId={offer?.deepId ?? null} percentOff={offer?.percentOff ?? reward?.percentOff ?? referral?.percentOff ?? 0}
        amountOffCents={reward && reward.percentOff === null ? getMonitoringPlan("solo")!.priceCents : 0} />
    </div>
  );
}
