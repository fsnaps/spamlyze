"use client";

import { Spinning } from "../submit-button";
import { useActionState } from "react";
import { followUpAction, type FollowUpState } from "./actions";

export function FollowUpButton({ siteId, domain, maxPages }: { siteId: string; domain: string; maxPages: number }) {
  const [state, action, pending] = useActionState<FollowUpState, FormData>(followUpAction, { error: null });
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!confirm(`Analyze ${domain} again (up to ${maxPages} pages)? This uses real Claude credits.`)) e.preventDefault();
      }}
    >
      <input type="hidden" name="siteId" value={siteId} />
      <button disabled={pending} className="rounded border border-line px-3 py-1.5 text-sm disabled:cursor-wait disabled:opacity-50 sm:py-1">
        {pending ? <Spinning>Checking…</Spinning> : "Follow-up Deep Report"}
      </button>
      {state.error && <p className="mt-1 text-xs text-red-700 dark:text-red-300">{state.error}</p>}
      {state.deepId && (
        <a href={`/deep/${state.deepId}`} className="ml-2 text-sm text-accent underline">
          Started: open it
        </a>
      )}
    </form>
  );
}
