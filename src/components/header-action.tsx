"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { hasSignedInHint } from "@/lib/account/hint";

const DEEP_REPORT = { href: "/#deep-report", label: "Deep Report" };
const SUBSCRIPTION = { href: "/monitoring/subscribe", label: "Subscription" };
const DEV_LINKS = [
  { href: "/docs/api", label: "API" },
  { href: "/docs/mcp", label: "MCP" },
];

const noSubscribe = () => () => {};
/** True once hydrated in a browser that has signed in (never on the server, so no mismatch). */
export function useSignedIn() {
  return useSyncExternalStore(noSubscribe, hasSignedInHint, () => false);
}

const CUSTOMER_PAGES = ["/dashboard", "/account", "/monitor"];

/** Only for people who have signed in on this device: a new visitor never sees an account link. */
function DashboardLink({ path }: { path: string }) {
  const signedIn = useSignedIn();
  if (!signedIn) return null;
  return (
    <Link
      href="/dashboard"
      aria-current={CUSTOMER_PAGES.some((p) => path === p || path.startsWith(`${p}/`)) ? "page" : undefined}
      className="text-sm font-medium text-muted hover:text-foreground aria-[current=page]:text-foreground"
    >
      Dashboard
    </Link>
  );
}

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
 * header free of other offers. A Dashboard link comes first, for returning customers only.
 */
export function HeaderAction() {
  const path = usePathname();
  const signedIn = useSignedIn();
  if (path === "/monitoring")
    return (
      <nav className="flex items-center">
        <DashboardLink path={path} />
      </nav>
    );
  return (
    <nav className={`flex items-center sm:gap-6 ${signedIn ? "gap-2 min-[400px]:gap-3" : "gap-3"}`}>
      <DashboardLink path={path} />
      {DEV_LINKS.map((l) => (
        <Link
          key={l.href}
          href={l.href}
          aria-current={path === l.href ? "page" : undefined}
          // On a phone, a signed-in visitor's header has no room for both: MCP stays in the footer.
          className={`text-sm font-medium text-muted hover:text-foreground aria-[current=page]:text-foreground ${signedIn && l.href === "/docs/mcp" ? "max-sm:hidden" : ""}`}
        >
          {l.label}
        </Link>
      ))}
      <HeaderLink {...(path === "/monitor" ? SUBSCRIPTION : DEEP_REPORT)} />
    </nav>
  );
}

/** Footer: "Sign in" for a customer on a new device, "Sign out" where they are signed in. */
export function FooterAccountLink() {
  const signedIn = useSignedIn();
  return signedIn ? (
    <a href="/api/account/logout" className="hover:text-foreground">
      Sign out
    </a>
  ) : (
    <Link href="/dashboard" className="hover:text-foreground">
      Sign in
    </Link>
  );
}
