"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const left = (until: number) => Math.max(0, Math.ceil((until - Date.now()) / 1000));

function format(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * The way out of the "connect Search Console before we start" step: start now without it, or let the
 * countdown run out. Either way the report then runs on public pages, and Search Console can still be added.
 */
export function DeepStartWithoutGsc({ id, until }: { id: string; until: number }) {
  const router = useRouter();
  const [seconds, setSeconds] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const fired = useRef(false);

  useEffect(() => {
    const tick = () => {
      const s = left(until);
      setSeconds(s);
      if (s === 0 && !fired.current) {
        fired.current = true;
        // The step endpoint applies the deadline and starts the report.
        void fetch(`/api/deep/${id}/step`, { method: "POST" }).finally(() => router.refresh());
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [id, until, router]);

  async function start() {
    setPending(true);
    try {
      await fetch(`/api/deep/${id}/start`, { method: "POST" });
    } catch {}
    router.refresh();
  }

  return (
    <div className="mt-5 border-t border-line pt-5 text-sm text-muted">
      <p>
        No access to Search Console?{" "}
        <button
          type="button"
          onClick={start}
          disabled={pending}
          className="font-semibold text-foreground underline underline-offset-4 disabled:opacity-60"
        >
          {pending ? "Starting…" : "Start without it"}
        </button>
        . You can still connect it while the report runs, or once it&apos;s done.
      </p>
      <p className="mt-1" aria-live="off">
        {seconds === null
          ? "If you do nothing, your report starts on its own in a few minutes."
          : seconds > 0
            ? `If you do nothing, your report starts on its own in ${format(seconds)}.`
            : "Starting your report…"}
      </p>
    </div>
  );
}
