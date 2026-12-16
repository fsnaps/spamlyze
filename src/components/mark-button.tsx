import type { Mark, MarkStatus } from "@/lib/monitoring/mark-types";

const CHECK = "m3.5 8.5 3 3 6-7";
const CROSS = "m4.5 4.5 7 7m0-7-7 7";
const UNDO = "M5.5 3.5 2.5 6.5l3 3M2.5 6.5h7a3.5 3.5 0 0 1 0 7H7";

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

/** The round tick in front of an action: empty, done (check) or not applicable (cross). */
export function MarkButton({ mark, label, onClick }: { mark?: Mark; label: string; onClick: () => void }) {
  const look =
    mark?.status === "done"
      ? "border-emerald-600 bg-emerald-600 text-white"
      : mark
        ? "border-foreground bg-foreground text-background"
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
        <Icon d={mark?.status === "not_applicable" ? CROSS : CHECK} />
      </span>
    </button>
  );
}

type Choice = { status: MarkStatus; text: string; icon: string; on: string; onText?: string; onIcon?: string };
const CHOICES: Choice[] = [
  // Once ticked, "Done" turns into a plain "Undone" button with an undo arrow: the tick in front of the
  // action already shows it's done.
  { status: "done", text: "Done", icon: CHECK, on: "border-line bg-surface text-muted hover:border-foreground/50 hover:text-foreground", onText: "Undone", onIcon: UNDO },
  { status: "not_applicable", text: "Doesn't apply", icon: CROSS, on: "border-foreground bg-foreground text-background" },
];

/**
 * The owner's answer: two buttons of equal weight, pressed again to undo ("Doesn't apply" fills, "Done" turns into "Undone").
 * Buttons on purpose, never badges: badges are what Spamlyze says about the page.
 */
export function MarkChoice({ mark, label, onPick }: { mark?: Mark; label: string; onPick: (status: MarkStatus | null) => void }) {
  return (
    <div role="group" aria-label={`Your answer: ${label}`} className="flex flex-wrap gap-2 print:hidden">
      {CHOICES.map((c) => {
        const on = mark?.status === c.status;
        return (
          <button
            key={c.status}
            type="button"
            aria-pressed={on}
            title={on ? "Undo" : undefined}
            onClick={() => onPick(on ? null : c.status)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition ${
              on ? c.on : "border-line bg-background text-foreground hover:border-foreground/50"
            }`}
          >
            <Icon d={on ? (c.onIcon ?? c.icon) : c.icon} />
            {on ? (c.onText ?? c.text) : c.text}
          </button>
        );
      })}
    </div>
  );
}
