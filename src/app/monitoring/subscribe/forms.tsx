"use client";

import { useState } from "react";
import { NO_GUARANTEE_TEXT, type MonitoringPlan } from "@/lib/monitoring/plans";
import { adSource } from "@/lib/analytics";

const usd = (cents: number) => (cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`);

async function postForUrl(path: string, body?: unknown): Promise<string> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
  if (data.url) return data.url;
  throw new Error(data.error ?? "Something went wrong.");
}

/** Plan choice, the mandatory "no guarantee" box, then Stripe Checkout. */
export function SubscribeForm({
  plans,
  initialPlan,
  fromDeepId,
  percentOff,
  amountOffCents = 0,
}: {
  plans: MonitoringPlan[];
  /** Picked on the /monitoring page (?plan=). */
  initialPlan?: string;
  fromDeepId: string | null;
  percentOff: number;
  /** A free month earned with a referral: the price of the one-site plan off the first month. */
  amountOffCents?: number;
}) {
  const [plan, setPlan] = useState((plans.find((p) => p.id === initialPlan) ?? plans[0]).id);
  const [accepted, setAccepted] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function pay() {
    setPending(true);
    setError(null);
    try {
      window.location.href = await postForUrl("/api/monitoring/checkout", { plan, acceptedNoGuarantee: accepted, fromDeepId, source: adSource() });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error. Please try again.");
      setPending(false);
    }
  }
  const chosen = plans.find((p) => p.id === plan)!;
  const first = amountOffCents
    ? Math.max(0, chosen.priceCents - amountOffCents)
    : percentOff
      ? Math.round((chosen.priceCents * (100 - percentOff)) / 100)
      : null;
  return (
    <div className="mt-8">
      <fieldset className="grid gap-3 sm:grid-cols-3">
        <legend className="sr-only">Plan</legend>
        {plans.map((p) => (
          <label
            key={p.id}
            className={`cursor-pointer rounded-2xl border p-5 ${p.id === plan ? "border-accent bg-accent/5" : "border-line bg-surface"}`}
          >
            <input type="radio" name="plan" value={p.id} checked={p.id === plan} onChange={() => setPlan(p.id)} className="sr-only" />
            <span className="block font-semibold">{p.name}</span>
            <span className="mt-1 block text-2xl font-semibold">
              {usd(p.priceCents)} <span className="text-sm font-normal text-muted">/ month</span>
            </span>
            <span className="mt-2 block text-sm text-muted">
              {p.sites === 1 ? "1 site" : `${p.sites} sites`}, up to {p.pagesPerSite.toLocaleString("en-US")} pages each
            </span>
          </label>
        ))}
      </fieldset>
      {first !== null && (
        <p className="mt-4 text-sm">
          Your first month: <strong>{usd(first)}</strong> instead of {usd(chosen.priceCents)} ({amountOffCents ? "your referral reward" : `-${percentOff}%`}), then {usd(chosen.priceCents)} per month.
        </p>
      )}
      <button
        onClick={pay}
        disabled={pending || !accepted}
        className="mt-6 w-full rounded-full bg-accent px-5 py-3 font-medium text-white disabled:opacity-50 sm:w-auto"
      >
        {pending ? "Redirecting…" : `Subscribe · ${usd(first ?? chosen.priceCents)}`}
      </button>
      <label className="mt-3 flex max-w-xl items-start gap-2 text-xs text-muted">
        <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="mt-0.5" />
        <span>
          {NO_GUARANTEE_TEXT} (<a href="/terms#monitoring" className="underline">terms</a>)
        </span>
      </label>
      {error && <p className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
    </div>
  );
}

/** Opens Stripe's customer portal. */
export function ManageBillingButton() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function open() {
    setPending(true);
    setError(null);
    try {
      window.location.href = await postForUrl("/api/monitoring/portal");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error. Please try again.");
      setPending(false);
    }
  }
  return (
    <div>
      <button onClick={open} disabled={pending} className="rounded-full border border-line px-4 py-2 text-sm disabled:opacity-50">
        {pending ? "Opening…" : "Manage billing"}
      </button>
      {error && <p className="mt-2 text-xs text-red-700 dark:text-red-300">{error}</p>}
    </div>
  );
}
