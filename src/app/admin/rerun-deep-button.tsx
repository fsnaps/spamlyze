"use client";

import { useActionState } from "react";
import { rerunDeepAction, type RerunState } from "./actions";
import { Spinning } from "./submit-button";

/** Runs a Deep Report again, without emailing the buyer. Checks first that the site lets us crawl it. */
export function RerunDeepButton({ id }: { id: string }) {
  const [state, action, pending] = useActionState<RerunState, FormData>(rerunDeepAction, { error: null });
  return (
    <form action={action} className="inline">
      <input type="hidden" name="id" value={id} />
      <button
        disabled={pending || state.done}
        title="Run this report again (no email to the buyer)"
        className="shrink-0 rounded border border-line px-2.5 py-1 text-xs disabled:cursor-wait disabled:opacity-50 sm:px-2 sm:py-0.5"
      >
        {pending ? <Spinning>Checking…</Spinning> : state.done ? "Restarted" : "Rerun"}
      </button>
      {state.error && <span className="ml-2 text-xs text-red-700 dark:text-red-300">{state.error}</span>}
    </form>
  );
}
