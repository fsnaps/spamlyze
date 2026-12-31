"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/** Just paid, with Search Console already connected on the traffic drop checker: adds the traffic without asking again. */
export function DeepGscCarry({ id }: { id: string }) {
  const router = useRouter();
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    void fetch("/api/gsc/carry", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) })
      .then(async (res) => (res.ok ? ((await res.json()) as { result: string }).result : "error"))
      .catch(() => "error")
      .then((result) => router.replace(`/deep/${id}?gsc=${result}`));
  }, [id, router]);
  return (
    <section id="search-console" role="status" className="sl-fade-up rounded-2xl border-2 border-accent bg-surface p-6 sm:p-8">
      <p className="text-xs font-semibold uppercase tracking-wide text-accent">Payment confirmed</p>
      <h2 className="mt-2 flex items-center gap-3 text-xl font-semibold tracking-tight">
        <span aria-hidden className="size-5 shrink-0 animate-spin rounded-full border-2 border-line border-t-accent motion-reduce:animate-none" />
        Adding your Search Console data
      </h2>
      <p className="mt-2 leading-relaxed text-muted">
        Thanks for your order! We&apos;re using the connection you made on the traffic drop checker, so there&apos;s nothing to do. It takes
        up to a minute, then your report starts by itself and we give the access back to Google.
      </p>
    </section>
  );
}
