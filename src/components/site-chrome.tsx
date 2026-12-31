import Link from "next/link";
import { Suspense } from "react";
import { CookieSettingsLink } from "./analytics";
import { FooterAccountLink, HeaderAction, HeaderLink } from "./header-action";
import { site } from "@/lib/site";
import { CHECKER_PATH, PENALTY_PATH, TRAFFIC_DROP_PATH } from "@/lib/spam-signals";

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
      <span
        aria-hidden="true"
        className="grid h-7 w-7 place-items-center rounded-lg bg-accent text-sm font-bold text-white"
      >
        S
      </span>
      {/* On the narrowest phones the header also holds API, MCP and the Deep Report button: the red S is enough. */}
      <span className="max-[359px]:sr-only">{site.name}</span>
    </Link>
  );
}

// A page whose <main> has data-wide (the Monitoring dashboard) gets a header and footer as wide as itself.
const WIDE = "xl:in-[body:has([data-wide])]:max-w-6xl 2xl:in-[body:has([data-wide])]:max-w-7xl";

export function Header() {
  return (
    <header className={`mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-4 py-5 sm:px-6 ${WIDE}`}>
      <Logo />
      {/* The address is only known at request time on some routes. */}
      <Suspense fallback={<HeaderLink href="/#deep-report" label="Deep Report" />}>
        <HeaderAction />
      </Suspense>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="mt-auto border-t border-line">
      <div className={`mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 py-8 text-sm text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6 ${WIDE}`}>
        <p>
          © 2026 {site.name}. Not affiliated with Google.
        </p>
        <nav className="flex flex-wrap gap-x-5 gap-y-2">
          <Link href={CHECKER_PATH} className="hover:text-foreground">
            Spam risk checker
          </Link>
          <Link href={PENALTY_PATH} className="hover:text-foreground">
            Google penalty checker
          </Link>
          <Link href={TRAFFIC_DROP_PATH} className="hover:text-foreground">
            Traffic drop checker
          </Link>
          <Link href="/google-updates" className="hover:text-foreground">
            Google updates
          </Link>
          <Link href="/privacy" className="hover:text-foreground">
            Privacy
          </Link>
          <Link href="/legal" className="hover:text-foreground">
            Legal notice
          </Link>
          <Link href="/docs/api" className="hover:text-foreground">
            API
          </Link>
          <Link href="/ai-agents" className="hover:text-foreground">
            With your AI agent
          </Link>
          <Link href="/docs/mcp" className="hover:text-foreground">
            MCP
          </Link>
          <Link href="/terms" className="hover:text-foreground">
            Terms
          </Link>
          <a href={`mailto:${site.contactEmail}`} className="hover:text-foreground">
            Contact
          </a>
          <CookieSettingsLink />
          <FooterAccountLink />
        </nav>
      </div>
    </footer>
  );
}
