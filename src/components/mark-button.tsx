import type { Mark } from "@/lib/monitoring/mark-types";

/** The round tick in front of an action or a page: empty, done (check) or not applicable (dash). */
export function MarkButton({ mark, label, onClick }: { mark?: Mark; label: string; onClick: () => void }) {
  const look =
    mark?.status === "done"
      ? "border-emerald-600 bg-emerald-600 text-white"
      : mark
        ? "border-muted bg-muted text-background"
        : "border-muted/60 text-transparent group-hover/tick:border-foreground group-hover/tick:text-muted";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={Boolean(mark)}
      aria-label={mark ? `Undo: ${label}` : `Mark as done: ${label}`}
      title={mark ? "Undo" : "Mark as done"}
      className="group/tick grid size-11 shrink-0 place-items-center"
    >
      <span className={`grid size-6 place-items-center rounded-full border-2 transition ${look}`}>
        <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d={mark?.status === "not_applicable" ? "M4 8h8" : "m3.5 8.5 3 3 6-7"} />
        </svg>
      </span>
    </button>
  );
}
