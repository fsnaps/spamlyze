"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

// The loop of /ai-agents: its steps light up 1, 2, 3, 4 in turn, starting at step 1 once the list is in view.
export function AgentLoop({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLOListElement>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setPlaying(true);
          io.disconnect();
        }
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <ol ref={ref} data-playing={playing || undefined} className={className}>
      {children}
    </ol>
  );
}
