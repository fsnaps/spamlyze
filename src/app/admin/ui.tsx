// Layout pieces shared by the /admin pages: page frame, stat tiles and loading skeletons.
import type { ReactNode } from "react";

/** Page frame: tighter on a phone, a title, and an optional line of links on the right. */
export function AdminPage({ title, wide, aside, children }: { title: string; wide?: boolean; aside?: ReactNode; children: ReactNode }) {
  return (
    <main className={`mx-auto w-full ${wide ? "max-w-6xl" : "max-w-5xl"} flex-1 px-4 pt-6 pb-12 sm:px-6 sm:pt-8`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
        {aside}
      </div>
      {children}
    </main>
  );
}

export function Tile({ label, value, hint, warn, href }: { label: string; value: string; hint?: string; warn?: boolean; href?: string }) {
  const className = `min-w-0 rounded-2xl border bg-surface p-3.5 sm:p-5 ${warn ? "border-amber-500/60" : "border-line"}`;
  const body = (
    <>
      <p className="text-xs text-muted sm:text-sm">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums sm:text-3xl">{value}</p>
      {hint && <p className="mt-1 text-xs break-words text-muted">{hint}</p>}
    </>
  );
  // A plain <a>: admin pages are dynamic, and the whole tile is the link.
  return href ? (
    <a href={href} className={`${className} block hover:border-foreground/30`}>
      {body}
    </a>
  ) : (
    <div className={className}>{body}</div>
  );
}

/** Grid for tiles: two per row on a phone, four on a large screen. */
export const TILE_GRID = "mt-6 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4";

function Bar({ className }: { className: string }) {
  return <span aria-hidden className={`block animate-pulse rounded bg-foreground/10 ${className}`} />;
}

/**
 * Grey placeholder shaped like the page that is loading (tiles, then a list), instead of a
 * bare "Loading…" line: the page doesn't jump when the data arrives.
 */
export function AdminSkeleton({ tiles = 0, rows = 6, note = true }: { tiles?: number; rows?: number; note?: boolean }) {
  return (
    <div role="status" aria-live="polite" className="mt-3">
      <span className="sr-only">Loading…</span>
      {note && <Bar className="h-4 w-2/3 max-w-md" />}
      {tiles > 0 && (
        <div className={TILE_GRID}>
          {Array.from({ length: tiles }, (_, i) => (
            <div key={i} className="rounded-2xl border border-line bg-surface p-3.5 sm:p-5">
              <Bar className="h-3 w-20" />
              <Bar className="mt-3 h-7 w-14" />
              <Bar className="mt-3 h-3 w-full max-w-40" />
            </div>
          ))}
        </div>
      )}
      {rows > 0 && (
        <div className="mt-8 divide-y divide-line rounded-2xl border border-line bg-surface">
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="flex items-center justify-between gap-4 px-4 py-3">
              <div className="min-w-0 flex-1">
                <Bar className={`h-4 ${["w-40", "w-56", "w-32", "w-48"][i % 4]} max-w-full`} />
                <Bar className="mt-2 h-3 w-24" />
              </div>
              <Bar className="h-4 w-12 shrink-0" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Text inputs at 16px on a phone, so iOS doesn't zoom in when one gets focus. */
export const INPUT = "rounded border border-line bg-transparent px-2 py-1.5 text-base sm:py-1 sm:text-sm";
