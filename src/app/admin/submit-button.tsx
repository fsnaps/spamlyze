"use client";

import { useFormStatus } from "react-dom";

/** Submit button that shows it is working while its server action runs (checks can take 40 s). */
export function SubmitButton({ children, pendingLabel, className, confirm }: { children: React.ReactNode; pendingLabel: string; className?: string; confirm?: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      disabled={pending}
      aria-busy={pending}
      onClick={confirm ? (e) => { if (!window.confirm(confirm)) e.preventDefault(); } : undefined}
      className={`${className ?? ""} disabled:cursor-wait disabled:opacity-60`}>
      {pending ? <Spinning>{pendingLabel}</Spinning> : children}
    </button>
  );
}

/** A small spinner in front of a label, for buttons and links while something runs. */
export function Spinning({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
      {children}
    </span>
  );
}
