"use client";

import { Spinning } from "../submit-button";
import { useState } from "react";
import { checkTickedAction } from "./actions";

/** Checks every action the customer ticked "Done", one after the other. */
export function CheckButton({ siteId, refs }: { siteId: string; refs: string[] }) {
  const [current, setCurrent] = useState<number | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  async function run() {
    setErrors([]);
    for (const [i, ref] of refs.entries()) {
      setCurrent(i + 1);
      const error = await checkTickedAction(siteId, ref).catch(() => "Network error.");
      if (error) setErrors((all) => [...new Set([...all, error])]);
    }
    setCurrent(null);
  }

  return (
    <div>
      <button type="button" onClick={run} disabled={current !== null} className="rounded border border-line px-3 py-1.5 text-sm disabled:cursor-wait disabled:opacity-50 sm:py-1">
        {current !== null ? <Spinning>{`Checking ${current} of ${refs.length}…`}</Spinning> : "Check ticked actions"}
      </button>
      {errors.map((e) => (
        <p key={e} role="alert" className="mt-1 text-xs text-red-700 dark:text-red-300">
          {e}
        </p>
      ))}
    </div>
  );
}
