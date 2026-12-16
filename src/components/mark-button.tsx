import type { Mark, MarkStatus } from "@/lib/monitoring/mark-types";

const CHECK = "m3.5 8.5 3 3 6-7";
const MINUS = "M4.5 8h7";

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

/** The round tick in front of an action: empty, done (check) or not applicable (minus), as in MarkChoice. */
export function MarkButton({ mark, label, onClick }: { mark?: Mark; label: string; onClick: () => void }) {
  const look =
    mark?.status === "done"
      ? "border-emerald-600 bg-emerald-600 text-white"
      : mark
        ? "border-transparent bg-muted/60 text-background"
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
        <Icon d={mark?.status === "not_applicable" ? MINUS : CHECK} />
      </span>
    </button>
  );
}

const CHOICES: { status: MarkStatus | null; text: string; dot: string; icon?: string }[] = [
  { status: null, text: "Not done", dot: "border-2 border-muted/70" },
  { status: "done", text: "Done", dot: "bg-emerald-600 text-white", icon: CHECK },
  { status: "not_applicable", text: "Doesn't apply", dot: "bg-muted/60 text-background", icon: MINUS },
];

/**
 * The owner's answer, as three choices: not done, done, doesn't apply. The current one is outlined.
 * Choices on purpose, never badges: badges are what Spamlyze says about the page.
 */
export function MarkChoice({ mark, label, onPick }: { mark?: Mark; label: string; onPick: (status: MarkStatus | null) => void }) {
  const current = mark?.status ?? null;
  return (
    <div role="radiogroup" aria-label={`Your answer: ${label}`} className="flex flex-wrap gap-2 print:hidden">
      {CHOICES.map((c) => {
        const on = current === c.status;
        return (
          <button
            key={c.text}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => !on && onPick(c.status)}
            className={`inline-flex items-center gap-2 rounded-full border py-1 pl-1.5 pr-3.5 text-sm font-medium transition ${
              on ? "border-foreground bg-background" : "border-transparent bg-foreground/[0.05] text-muted hover:bg-foreground/[0.09] hover:text-foreground"
            }`}
          >
            <span aria-hidden className={`grid size-5 shrink-0 place-items-center rounded-full ${c.dot}`}>
              {c.icon && <Icon d={c.icon} />}
            </span>
            {c.text}
          </button>
        );
      })}
    </div>
  );
}
