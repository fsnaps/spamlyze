"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { inspectRoundAction } from "./actions";

/** Checks every waiting candidate: calls the server in rounds of about 40 s until none are left. */
export function CheckAllButton({ className }: { className?: string }) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  async function run() {
    setRunning(true);
    let checked = 0;
    let ready = 0;
    try {
      for (;;) {
        setStatus(checked ? `${checked} checked, ${ready} ready…` : "Checking…");
        const r = await inspectRoundAction();
        checked += r.inspected;
        ready += r.ready;
        setStatus(`${checked} checked, ${ready} ready, ${r.remaining} left…`);
        router.refresh();
        // Stop when done, or if a round made no progress (avoids looping forever).
        if (!r.remaining || !r.inspected) break;
      }
      setStatus(`Done: ${checked} checked, ${ready} ready.`);
    } catch (err) {
      setStatus(`Stopped after ${checked} checked: ${err instanceof Error ? err.message : "error"}. Click again to continue.`);
    } finally {
      setRunning(false);
      router.refresh();
    }
  }

  return (
    <span className="inline-flex items-center gap-3">
      <button type="button" onClick={run} disabled={running} aria-busy={running} className={`${className ?? ""} disabled:cursor-wait disabled:opacity-60`}>
        {running ? (
          <span className="inline-flex items-center gap-2">
            <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
            Checking all…
          </span>
        ) : (
          "Check all candidates"
        )}
      </button>
      {status && <span className="text-xs text-muted">{status}</span>}
    </span>
  );
}
