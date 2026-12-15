"use client";

export function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="rounded-lg border border-line px-3 py-1.5 text-sm font-medium hover:border-accent print:hidden"
    >
      <span className="max-sm:sr-only">Save as </span>PDF
    </button>
  );
}
