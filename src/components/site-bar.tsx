"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

export type SiteBarItem = {
  id: string;
  domain: string;
  paused: boolean;
  /** Risk score, or a short state when there is none. */
  value: string;
  valueClass: string;
};

const toTop = () =>
  window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });

function UpArrow({ className }: { className: string }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" />
    </svg>
  );
}

/**
 * Phones and tablets: the sites stay within thumb's reach at the bottom of the screen. Tapping the
 * one already open goes back to the top. With a single site, only a "back to top" button, once scrolled.
 */
export function SiteBar({ sites, currentId, canAdd, adding }: { sites: SiteBarItem[]; currentId?: string; canAdd: boolean; adding: boolean }) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 600);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  if (sites.length + Number(canAdd) < 2) {
    if (!scrolled) return null;
    return (
      <button
        type="button"
        onClick={toTop}
        aria-label="Back to top"
        className="fixed bottom-4 right-4 z-10 grid size-11 place-items-center rounded-full border border-line bg-surface shadow-lg lg:hidden print:hidden"
      >
        <UpArrow className="size-4" />
      </button>
    );
  }

  return (
    <nav
      aria-label="Your sites"
      data-site-bar
      className="fixed inset-x-0 bottom-0 z-10 flex overflow-x-auto border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden"
    >
      {sites.map((s) => {
        const selected = s.id === currentId;
        const cls = "flex h-14 min-w-24 flex-1 flex-col items-center justify-center border-t-2 px-2 text-xs";
        const body = (
          <>
            <span className="max-w-full truncate font-medium">{s.domain}</span>
            <span className="mt-0.5 flex items-center gap-1">
              <span className={s.valueClass}>{s.value}</span>
              {selected && scrolled && <UpArrow className="size-3" />}
            </span>
          </>
        );
        return s.paused ? (
          <span key={s.id} className={`${cls} border-transparent text-muted`}>
            {body}
          </span>
        ) : (
          <Link
            key={s.id}
            href={`/monitor?site=${s.id}`}
            aria-current={selected ? "page" : undefined}
            onClick={(e) => {
              if (!selected || e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              toTop();
            }}
            className={`${cls} ${selected ? "border-foreground bg-foreground/[0.04]" : "border-transparent text-muted"}`}
          >
            {body}
          </Link>
        );
      })}
      {canAdd && (
        <Link
          href="/monitor?add=1"
          aria-current={adding ? "page" : undefined}
          className={`flex h-14 min-w-24 flex-1 flex-col items-center justify-center border-t-2 px-2 text-xs font-medium ${adding ? "border-foreground bg-foreground/[0.04]" : "border-transparent text-muted"}`}
        >
          <span aria-hidden className="text-base leading-5">
            +
          </span>
          Add a site
        </Link>
      )}
    </nav>
  );
}
