import Link from "next/link";
import { offerEnds, usd, type MonitoringUpsell } from "@/lib/monitoring/upsell";

/**
 * Under the action plan of a finished Deep Report: follow the plan with Monitoring, first month off
 * while the buyer can still use the offer. Never printed.
 * Public copy rule: never state how often sites are re-checked, and never promise a result.
 */
export function MonitoringUpsellCard({ upsell, domain }: { upsell: MonitoringUpsell; domain: string }) {
  if (upsell.subscribed) {
    return (
      <section className="mt-8 rounded-2xl border border-line bg-surface p-5 sm:p-6 print:hidden">
        <p className="font-semibold">{domain} is in your Monitoring</p>
        <p className="mt-1 text-sm text-muted">Tick off this plan and follow the next analyses from your dashboard.</p>
        <Link
          href="/monitor"
          className="mt-4 inline-block rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-white"
        >
          Open your dashboard
        </Link>
      </section>
    );
  }
  const { plan, percentOff, firstMonthCents, offerUntil } = upsell;
  return (
    <section
      id="monitoring"
      className="mt-8 scroll-mt-16 rounded-2xl border-2 border-accent bg-surface p-5 sm:p-8 print:hidden"
    >
      <p className="text-xs font-semibold uppercase tracking-wide text-accent">
        {percentOff ? `Monitoring · First month ${percentOff}% off` : "Monitoring"}
      </p>
      <h2 className="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">Don&apos;t let this plan gather dust</h2>
      <p className="mt-2 max-w-2xl leading-relaxed text-muted">
        Monitoring keeps {domain} under watch, starting from this report. Tick each action off as you fix it: Spamlyze
        re-checks what you mark as done and runs new analyses of your site, including when Google rolls out an update.
      </p>
      <ul className="mt-5 grid gap-2 text-sm sm:grid-cols-3">
        {[
          "This action plan in a dashboard you tick off",
          "Your fixes re-checked on your pages",
          "New analyses, with the history of your site",
        ].map((perk) => (
          <li key={perk} className="flex gap-2">
            <span aria-hidden className="text-accent">
              ✓
            </span>
            {perk}
          </li>
        ))}
      </ul>
      <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          {percentOff ? (
            <p className="text-lg">
              <span className="font-semibold">{usd(firstMonthCents)}</span> for your first month{" "}
              <span className="text-muted line-through">{usd(plan.priceCents)}</span>
              <span className="block text-sm text-muted">
                then {usd(plan.priceCents)}/month · {plan.name} · Cancel anytime
                {offerUntil && <span className="whitespace-nowrap"> · Offer ends {offerEnds(offerUntil)}</span>}
              </span>
            </p>
          ) : (
            <p className="text-lg">
              <span className="font-semibold">{usd(plan.priceCents)}</span>
              <span className="text-muted">/month</span>
              <span className="block text-sm text-muted">{plan.name} · Cancel anytime</span>
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-3">
          <Link
            href={upsell.subscribePath}
            className="rounded-full bg-accent px-5 py-3 font-medium text-white transition hover:opacity-90"
          >
            {percentOff ? `Start Monitoring for ${usd(firstMonthCents)}` : "Start Monitoring"}
          </Link>
          <Link href={upsell.learnPath} className="font-medium underline decoration-accent underline-offset-4">
            How it works
          </Link>
        </div>
      </div>
    </section>
  );
}
