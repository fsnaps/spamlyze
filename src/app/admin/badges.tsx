// Small labels shared by the admin lists (/admin and /admin/reports).

type Doc = { get(field: string): unknown };

export const AMBER = "bg-amber-500/15 text-amber-800 dark:text-amber-300";
const FAILED: Record<string, string> = { denied: "GSC refused", no_property: "GSC no property", error: "GSC error" };

export function Badge({ label, title, cls }: { label: string; title?: string; cls: string }) {
  return (
    <span title={title} className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${cls}`}>
      {label}
    </span>
  );
}

/** Green when Search Console was connected; amber when someone tried and gave up or it failed. */
export function GscBadge({ doc, connected }: { doc: Doc; connected: boolean }) {
  const failure = doc.get("gscFailure") as string | undefined;
  const [label, title, cls] = connected
    ? ["GSC", "Search Console connected", "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"]
    : failure && FAILED[failure]
      ? [FAILED[failure], "Tried to connect Search Console, it didn't go through", AMBER]
      : doc.get("gscStarts")
        ? ["GSC abandoned", "Clicked Connect Search Console, never came back from Google", AMBER]
        : [null, "", ""];
  if (!label) return null;
  return <Badge label={label} title={title} cls={cls} />;
}

const HIT: Record<string, [string, string]> = {
  yes: ["hit", "bg-red-500/10 text-red-700 dark:text-red-300"],
  no: ["not hit", "bg-stone-500/10 text-muted"],
  unsure: ["hit?", AMBER],
};

/** The visitor's answer to "Did your traffic drop after a spam update?" (latest one on a shared Quick Check). */
export function HitBadge({ doc }: { doc: Doc }) {
  const h = HIT[doc.get("hitAnswer") as string];
  if (!h) return null;
  return <Badge label={h[0]} title="Did your traffic drop after a spam update?" cls={h[1]} />;
}

/** Deep Reports bought from the traffic drop checker. */
export function DropBadge({ doc }: { doc: Doc }) {
  if (!doc.get("fromTrafficDrop")) return null;
  return <Badge label="traffic drop" title="Bought from the traffic drop checker page" cls={AMBER} />;
}
