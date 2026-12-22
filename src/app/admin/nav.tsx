"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";

type Item = { href: string; label: string };

/** Scrolls only the pill row (never the page) so the current section is visible on a phone. */
function centerInRow(el: HTMLAnchorElement | null) {
  const row = el?.parentElement;
  if (!el || !row || row.scrollWidth <= row.clientWidth) return;
  row.scrollLeft = el.offsetLeft - row.offsetLeft - (row.clientWidth - el.offsetWidth) / 2;
}

/**
 * Admin sections as one row of pills. On a phone the row scrolls sideways instead of wrapping
 * over four lines; the current section is highlighted and scrolled into view.
 */
export function AdminNav({ items }: { items: Item[] }) {
  const path = usePathname();
  const isCurrent = (href: string) => (href === "/admin" ? path === "/admin" : path.startsWith(href));
  return (
    <nav aria-label="Admin" className="mx-auto w-full max-w-6xl px-4 sm:px-6">
      <div className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1 text-sm [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden">
        {items.map((i) => {
          const current = isCurrent(i.href);
          return (
            <Link
              key={i.href}
              href={i.href}
              aria-current={current ? "page" : undefined}
              ref={current ? centerInRow : undefined}
              className={`inline-flex shrink-0 snap-start items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 ${
                current ? "border-accent bg-accent/10 font-medium text-foreground" : "border-line text-muted hover:border-foreground/40 hover:text-foreground"
              }`}
            >
              {i.label}
              <PendingDot />
            </Link>
          );
        })}
        <a href="/api/admin/logout" className="shrink-0 whitespace-nowrap px-2 py-1.5 text-muted underline sm:ml-auto">
          Sign out
        </a>
      </div>
    </nav>
  );
}

/**
 * Inside a Link: a small spinner while the page it opens is loading (shown only when the page
 * wasn't prefetched yet).
 */
export function PendingDot() {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden
      className={`h-2.5 w-2.5 shrink-0 rounded-full border-2 border-current border-t-transparent transition-opacity ${pending ? "animate-spin opacity-70" : "hidden"}`}
    />
  );
}
