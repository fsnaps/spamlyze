"use client";

import { useEffect, useState } from "react";

/** Opens or closes every <details> inside the section `target`. */
export function ExpandAll({ target }: { target: string }) {
  const [open, setOpen] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        document.querySelectorAll<HTMLDetailsElement>(`#${target} details`).forEach((d) => (d.open = !open));
        setOpen(!open);
      }}
      className="shrink-0 rounded-full border border-line px-3.5 py-1.5 text-sm font-medium transition hover:border-foreground/40 print:hidden"
    >
      {open ? "Collapse all" : "Expand all"}
    </button>
  );
}

/** A printed or PDF report shows everything: opens the closed cards while printing, then puts them back. */
export function OpenDetailsOnPrint() {
  useEffect(() => {
    let closed: HTMLDetailsElement[] = [];
    const before = () => {
      closed = [...document.querySelectorAll<HTMLDetailsElement>("main details:not([open])")];
      closed.forEach((d) => (d.open = true));
    };
    const after = () => {
      closed.forEach((d) => (d.open = false));
      closed = [];
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
  return null;
}
