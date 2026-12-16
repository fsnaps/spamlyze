"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const DEEP_REPORT = { href: "/#deep-report", label: "Deep Report" };
const SUBSCRIPTION = { href: "/monitoring/subscribe", label: "Subscription" };

export function HeaderLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="rounded-lg border border-line px-3 py-1.5 text-sm font-medium hover:border-accent">
      {label}
    </Link>
  );
}

/**
 * The header's button: our Deep Report, except on the dashboard, where a subscriber needs their subscription
 * instead, and on the Monitoring page, which sells the subscription and keeps the header free of other offers.
 */
export function HeaderAction() {
  const path = usePathname();
  if (path === "/monitoring") return null;
  return <HeaderLink {...(path === "/monitor" ? SUBSCRIPTION : DEEP_REPORT)} />;
}
