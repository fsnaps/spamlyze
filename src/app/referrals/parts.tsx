"use client";

import { useActionState, useEffect, useState } from "react";
import { REFERRAL_COOKIE } from "@/lib/referrals/config";
import { applyRewardAction, stopEmailsAction, type RewardState } from "./actions";

/** A referrer who tried a referral link: without this, its discount would hide the promo code field of their own rewards. */
export function ClearReferral() {
  useEffect(() => {
    document.cookie = `${REFERRAL_COOKIE}=; Max-Age=0; path=/`;
  }, []);
  return null;
}

function useCopy(value: string) {
  const [copied, setCopied] = useState(false);
  return [
    copied,
    () =>
      void navigator.clipboard.writeText(value).then(
        () => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        },
        () => {},
      ),
  ] as const;
}

export function CopyLink({ link }: { link: string }) {
  const [copied, copy] = useCopy(link);
  return (
    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
      <input
        readOnly
        value={link.replace(/^https:\/\//, "")}
        aria-label="Your referral link"
        onFocus={(e) => e.currentTarget.select()}
        className="h-12 min-w-0 shrink-0 rounded-xl sm:flex-1 sm:shrink border border-line bg-background px-4 text-base font-medium outline-none focus:border-accent focus:ring-2 focus:ring-accent/30"
      />
      <button type="button" onClick={copy} className="h-12 shrink-0 rounded-xl bg-accent px-6 font-semibold text-white transition hover:bg-accent-strong sm:min-w-36">
        <span aria-live="polite">{copied ? "Copied" : "Copy link"}</span>
      </button>
    </div>
  );
}

export type Use = { where: "invoice" | "deep" | "monitoring"; label: string };

/** One click to use a reward: nothing to type. The first way is the main one. */
export function UseReward({ tier, uses }: { tier: number; uses: Use[] }) {
  const [state, action, pending] = useActionState<RewardState, FormData>(applyRewardAction, { error: null });
  return (
    <form action={action}>
      <input type="hidden" name="tier" value={tier} />
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {uses.map((u, i) => (
          <button
            key={u.where}
            name="where"
            value={u.where}
            disabled={pending}
            className={`min-h-11 rounded-xl px-5 text-sm font-semibold transition disabled:opacity-60 ${
              i === 0 ? "bg-accent text-white hover:bg-accent-strong" : "border border-line bg-surface hover:border-accent"
            }`}
          >
            {u.label}
          </button>
        ))}
      </div>
      {state.error && (
        <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
          {state.error}
        </p>
      )}
    </form>
  );
}

/** Opened from "Stop referral emails": a click here, so an email scanner that opens links can't do it. */
export function StopEmails({ stopped }: { stopped: boolean }) {
  const [state, action, pending] = useActionState(stopEmailsAction, { stopped });
  return (
    <form action={action} className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-4 text-sm sm:px-5">
      <p role="status">{state.stopped ? "Done: no more referral emails, except to deliver a reward you earned." : "Stop receiving referral emails? You still get the rewards you earn."}</p>
      {!state.stopped && (
        <button disabled={pending} className="rounded-lg border border-line px-3 py-1.5 font-semibold hover:border-accent disabled:opacity-60">
          {pending ? "One moment…" : "Stop referral emails"}
        </button>
      )}
    </form>
  );
}
