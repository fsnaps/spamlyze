"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

/**
 * A plan card on /monitoring. Arriving from a Deep Report (?deep={id}) the link carries the report
 * along, so the subscribe page can apply its first month offer. The page itself stays static.
 */
export function PlanLink({ plan, className, children }: { plan: string; className: string; children: ReactNode }) {
  const deep = useSearchParams().get("deep");
  const query = new URLSearchParams({ plan });
  if (deep && /^[A-Za-z0-9_-]{6,40}$/.test(deep)) query.set("deep", deep);
  return (
    <Link href={`/monitoring/subscribe?${query}`} className={className}>
      {children}
    </Link>
  );
}
