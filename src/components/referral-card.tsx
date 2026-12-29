"use client";

import { useActionState } from "react";
import { sendMyLinkAction, type SendLinkState } from "@/app/referrals/actions";

/** At the end of a bought Deep Report. The link goes to the buyer's inbox: whoever they shared the report with can't take it. */
export function ReferralCard({ id, masked, percentOff }: { id: string; masked: string; percentOff: number }) {
  const [state, action, pending] = useActionState<SendLinkState, FormData>(sendMyLinkAction, { status: "idle" });
  return (
    <section className="mt-12 rounded-2xl border border-line bg-surface p-5 sm:flex sm:items-center sm:justify-between sm:gap-8 sm:p-6 print:hidden" aria-labelledby="refer">
      <div>
        <h2 id="refer" className="text-lg font-semibold tracking-tight">
          Give {percentOff}% off, get a month of Monitoring
        </h2>
        <p className="mt-1 max-w-xl text-sm leading-relaxed text-muted">
          Know someone whose site could be at risk? They get {percentOff}% off their first purchase, and your first friend earns you a month of Monitoring.
        </p>
      </div>
      {state.status === "sent" ? (
        <p role="status" className="mt-4 shrink-0 text-sm font-medium sm:mt-0 sm:max-w-48">
          Check your inbox: your link is on its way to {masked}.
        </p>
      ) : (
        <form action={action} className="mt-4 shrink-0 sm:mt-0">
          <input type="hidden" name="id" value={id} />
          <button disabled={pending} className="h-11 w-full rounded-xl border border-line px-5 text-sm font-semibold hover:border-accent disabled:opacity-60">
            {pending ? "Sending…" : "Email me my link"}
          </button>
          {state.status === "error" && (
            <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
              It didn&apos;t go out. Please try again later.
            </p>
          )}
        </form>
      )}
    </section>
  );
}
