// Small pieces shared by the sections of a finished Deep Report (and by the client-side page list).

const LEVEL_STYLES: Record<string, string> = {
  low: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  good: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  ok: "bg-stone-500/10 text-muted",
  moderate: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  weak: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  high: "bg-red-500/10 text-red-700 dark:text-red-300",
  spammy: "bg-red-500/10 text-red-700 dark:text-red-300",
  now: "bg-red-500/10 text-red-700 dark:text-red-300",
  next: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  later: "bg-stone-500/10 text-muted",
  unknown: "bg-stone-500/10 text-muted",
};

export function Badge({ value, label }: { value: string; label?: string }) {
  return (
    <span
      className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${label ? "" : "capitalize"} ${LEVEL_STYLES[value] ?? LEVEL_STYLES.unknown}`}
    >
      {label ?? value}
    </span>
  );
}

/** "/en/fenix/fenix-pro/": every page is on the report's own domain, so the path is what tells them apart. */
export function pagePath(url: string): string {
  try {
    const u = new URL(url);
    let path = u.pathname + u.search;
    try {
      path = decodeURI(path);
    } catch {}
    return path === "/" ? "/ (homepage)" : path;
  } catch {
    return url;
  }
}

export function PageLink({ url }: { url: string }) {
  return (
    <a
      href={url}
      rel="nofollow noopener"
      target="_blank"
      className="text-sm font-medium underline decoration-foreground/25 underline-offset-4 [overflow-wrap:anywhere] hover:decoration-foreground"
    >
      {pagePath(url)}
    </a>
  );
}

/** Clicks per 28 days before and after the update. The unit is spelled out once, in the list's heading. */
export function ClickDrop({ before, after }: { before: number; after: number }) {
  return (
    <span className="whitespace-nowrap text-xs font-medium tabular-nums text-red-700 dark:text-red-300">
      {before.toLocaleString("en-US")} → {after.toLocaleString("en-US")} clicks
    </span>
  );
}

export type ExamplePage = { url: string; quality?: string; loss?: { before: number; after: number } };

/** Example pages of an action or a signal, with what we know about each one. */
export function ExamplePages({ pages, lossNote }: { pages: ExamplePage[]; lossNote?: string }) {
  return (
    <>
      <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
        {pages.map((p) => (
          <li key={p.url} className="flex break-inside-avoid flex-col gap-1 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <PageLink url={p.url} />
            {(p.loss || p.quality) && (
              <span className="flex shrink-0 items-center gap-2">
                {p.loss && <ClickDrop {...p.loss} />}
                {p.quality && <Badge value={p.quality} />}
              </span>
            )}
          </li>
        ))}
      </ul>
      {lossNote && pages.some((p) => p.loss) && <p className="mt-2 text-xs text-muted">{lossNote}</p>}
    </>
  );
}
