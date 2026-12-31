import { fillGaps, type DailyPoint } from "@/lib/gsc/daily";
import { isSearchUpdate, statusOf, STATUS_DASHBOARD_URL, type RankingUpdate } from "@/lib/gsc/updates";

const fmtDay = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Daily clicks as a line, with spam updates shaded red and core updates grey (hatched while rolling out). */
export function TrafficChart({ daily: raw, updates, dropStart, animate }: { daily: DailyPoint[]; updates: RankingUpdate[]; dropStart?: string; /** Draws the line on arrival. */ animate?: boolean }) {
  const daily = fillGaps(raw);
  if (daily.length < 2) return null;
  const anyRolling = updates.some((u) => isSearchUpdate(u) && statusOf(u) === "rolling");
  return (
    <figure className="mt-6 break-inside-avoid rounded-2xl border border-line bg-surface p-4">
      {/* Two drawings rather than one scaled down: on a phone the labels would be unreadable. */}
      <ChartDrawing daily={daily} updates={updates} dropStart={dropStart} animate={animate} width={320} height={240} className="sm:hidden" />
      <ChartDrawing daily={daily} updates={updates} dropStart={dropStart} animate={animate} width={800} height={236} className="hidden sm:block" />
      <figcaption className="mt-2 flex flex-wrap gap-4 text-xs text-muted">
        <span>Daily clicks</span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-sm bg-red-500/30" /> Spam update
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-sm bg-stone-500/30" /> Core update
        </span>
        {anyRolling && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-3 w-3 rounded-sm bg-[repeating-linear-gradient(45deg,rgb(245_158_11/0.45)_0_2px,transparent_2px_5px)]" /> Still
            rolling out
          </span>
        )}
        {dropStart && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-3 w-0 border-l-2 border-dashed border-accent" /> Drop starts
          </span>
        )}
        <span>
          Dates from{" "}
          <a href={STATUS_DASHBOARD_URL} target="_blank" rel="noopener" className="underline">
            Google&apos;s Search Status Dashboard
          </a>
        </span>
      </figcaption>
    </figure>
  );
}

function ChartDrawing({
  daily,
  updates,
  dropStart,
  animate,
  width: W,
  height: H,
  className,
}: {
  daily: DailyPoint[];
  updates: RankingUpdate[];
  /** Dashed line where the traffic drop checker places the start of the drop. */
  dropStart?: string;
  animate?: boolean;
  width: number;
  height: number;
  className: string;
}) {
  const pad = { l: W < 500 ? 30 : 44, r: 8, t: 26, b: 24 };
  const hatch = `rolling-hatch-${W}`;
  const lastDay = daily[daily.length - 1].d;
  const t0 = Date.parse(`${daily[0].d}T00:00:00Z`);
  const t1 = Date.parse(`${lastDay}T00:00:00Z`);
  const max = Math.max(1, ...daily.map((p) => p.c));
  const xt = (t: number) => pad.l + ((t - t0) / (t1 - t0)) * (W - pad.l - pad.r);
  const x = (d: string) => xt(Date.parse(`${d}T00:00:00Z`));
  const y = (v: number) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
  const path = daily.map((p, i) => `${i ? "L" : "M"}${x(p.d).toFixed(1)},${y(p.c).toFixed(1)}`).join("");
  const placed = updates
    .filter(isSearchUpdate)
    .map((u) => {
      const rolling = statusOf(u) === "rolling";
      const s = Math.max(Date.parse(`${u.start}T00:00:00Z`), t0);
      const e = Math.min(Date.parse(`${u.end ?? lastDay}T00:00:00Z`), t1);
      return e >= s ? { ...u, rolling, x1: xt(s), x2: xt(e) } : null;
    })
    .filter((b) => b !== null)
    .sort((a, b) => a.x1 - b.x1);
  // Short label over each band, skipped when it would collide with the previous label.
  // The last one is kept inside the drawing.
  const bands = placed.reduce<((typeof placed)[number] & { labelX: number; showLabel: boolean })[]>((acc, b) => {
    const prev = acc.findLast((a) => a.showLabel);
    const labelX = Math.min(b.x1 + 1, W - pad.r - 26);
    return [...acc, { ...b, labelX, showLabel: !prev || labelX - prev.labelX >= 32 }];
  }, []);
  // Month names need about 30 units each: skip some where the chart is narrow.
  const allMonths = daily.filter((p) => p.d.endsWith("-01"));
  const every = Math.max(1, Math.ceil((allMonths.length * 30) / (W - pad.l - pad.r)));
  const months = allMonths.filter((_, i) => i % every === 0);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={`h-auto w-full ${className}`} role="img" aria-label="Daily clicks from Google Search, with Google's spam and core updates">
      <defs>
        <pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="6" className="stroke-amber-500/40" strokeWidth={3} />
        </pattern>
      </defs>
      {bands.map((b) => (
        <g key={b.name}>
          <rect
            x={b.x1}
            y={pad.t}
            width={Math.max(2, b.x2 - b.x1)}
            height={H - pad.t - pad.b}
            className={b.kind === "spam" ? "fill-red-500/15" : "fill-stone-500/15"}
          >
            <title>{`${b.name} (${fmtDay(b.start)} – ${b.end ? fmtDay(b.end) : "rolling out"})`}</title>
          </rect>
          {b.rolling && (
            <rect x={b.x1} y={pad.t} width={Math.max(2, b.x2 - b.x1)} height={H - pad.t - pad.b} fill={`url(#${hatch})`}>
              <title>{`${b.name}: still rolling out`}</title>
            </rect>
          )}
          {b.showLabel && (
            <text
              x={b.labelX}
              y={pad.t - 8}
              className={`text-[10px] font-semibold ${b.kind === "spam" ? "fill-red-600 dark:fill-red-400" : "fill-stone-500"}`}
            >
              {b.kind === "spam" ? "Spam" : "Core"}
            </text>
          )}
        </g>
      ))}
      {(max >= 2 ? [0, Math.round(max / 2), max] : [0, max]).map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="stroke-line" strokeWidth={1} />
          <text x={pad.l - 6} y={y(v) + 4} textAnchor="end" className="fill-current text-[11px] opacity-60">
            {v}
          </text>
        </g>
      ))}
      {months.map((m) => (
        <text key={m.d} x={x(m.d)} y={H - 6} textAnchor="middle" className="fill-current text-[11px] opacity-60">
          {new Date(`${m.d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })}
        </text>
      ))}
      <path d={path} fill="none" pathLength={animate ? 1 : undefined} className={`stroke-foreground ${animate ? "sl-trace" : ""}`} strokeWidth={1.5} strokeLinejoin="round" />
      {dropStart && (
        <line x1={x(dropStart)} x2={x(dropStart)} y1={pad.t} y2={H - pad.b} className={`stroke-accent ${animate ? "sl-late" : ""}`} strokeWidth={2} strokeDasharray="5 4" />
      )}
    </svg>
  );
}
