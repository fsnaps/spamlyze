"use client";

import { useState, useTransition } from "react";
import { saveMemoryNoteAction } from "./actions";

/** Our team's note about a site (theme, the owner's choices), sent to Claude with each new analysis. */
export function MemoryNote({ siteId, note, max }: { siteId: string; note: string; max: number }) {
  const [text, setText] = useState(note);
  const [saved, setSaved] = useState(note);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="mt-1">
      <textarea
        value={text}
        maxLength={max}
        rows={3}
        onChange={(e) => setText(e.target.value)}
        placeholder="Recipe blog in French; the owner keeps short category pages on purpose…"
        className="w-full rounded border border-line bg-background p-2 text-sm"
      />
      <button
        disabled={pending || text === saved}
        onClick={() =>
          start(async () => {
            const err = await saveMemoryNoteAction(siteId, text);
            setError(err);
            if (!err) setSaved(text);
          })
        }
        className="rounded border border-line px-3 py-1 text-sm disabled:opacity-50"
      >
        {pending ? "Saving…" : text === saved ? "Saved" : "Save note"}
      </button>
      {error && <span className="ml-2 text-xs text-red-700 dark:text-red-300">{error}</span>}
    </div>
  );
}
