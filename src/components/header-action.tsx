"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const DEEP_REPORT = { href: "/#deep-report", label: "Deep Report" };
const SUBSCRIPTION = { href: "/monitoring/subscribe", label: "Subscription" };
const DEV_LINKS = [
  { href: "/docs/api", label: "API" },
  { href: "/docs/mcp", label: "MCP" },
];

export function HeaderLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="whitespace-nowrap rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-white hover:bg-accent-strong"
    >
      {label}
    </Link>
  );
}

/**
 * The header's links: API and MCP as plain text, then the one button, our Deep Report, except on the dashboard,
 * where a subscriber needs their subscription instead. The Monitoring page sells the subscription and keeps the
 * header free of other offers.
 */
export function HeaderAction() {
  const path = usePathname();
  if (path === "/monitoring") return null;
  return (
    <nav className="flex items-center gap-3 sm:gap-6">
      {DEV_LINKS.map((l) => (
        <Link
          key={l.href}
          href={l.href}
          aria-current={path === l.href ? "page" : undefined}
          className="text-sm font-medium text-muted hover:text-foreground aria-[current=page]:text-foreground"
        >
          {l.label}
        </Link>
      ))}
      <HeaderLink {...(path === "/monitor" ? SUBSCRIPTION : DEEP_REPORT)} />
    </nav>
  );
}
