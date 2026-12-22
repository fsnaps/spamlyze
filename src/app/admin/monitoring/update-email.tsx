"use client";

import { useState } from "react";
import type { UpdateFacts } from "@/lib/monitoring/update-types";
import { previewUpdateAction, sendUpdateAction } from "./actions";

/** The drafted update: edit it, preview it, then send it. Editing again asks for a new preview. */
export function UpdateEmail({ siteId, to, subject: draftSubject, body: draftBody, facts }: { siteId: string; to: string; subject: string; body: string; facts: UpdateFacts }) {
  const [subject, setSubject] = useState(draftSubject);
  const [body, setBody] = useState(draftBody);
  const [html, setHtml] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run<T extends { error?: string }>(action: () => Promise<T>, done?: (result: T) => void) {
    setBusy(true);
    setError(null);
    const result = await action().catch(() => ({ error: "Network error." }) as T);
    if (result.error) setError(result.error);
    else done?.(result);
    setBusy(false);
  }
  const input = { siteId, subject, body, facts };
  const field = "mt-1 w-full rounded border border-line bg-background px-3 py-2 text-base sm:text-sm";

  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-accent underline">Draft ready: read it before sending</summary>
      <label className="mt-3 block">
        Subject
        <input
          value={subject}
          maxLength={200}
          disabled={busy}
          onChange={(e) => {
            setSubject(e.target.value);
            setHtml(null);
          }}
          className={field}
        />
      </label>
      <label className="mt-3 block">
        Text
        <textarea
          value={body}
          rows={16}
          maxLength={10_000}
          disabled={busy}
          onChange={(e) => {
            setBody(e.target.value);
            setHtml(null);
          }}
          className={field}
        />
      </label>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => run(() => previewUpdateAction(input), (r) => setHtml(r.html ?? null))} className="rounded border border-line px-3 py-1 disabled:opacity-50">
          Preview
        </button>
        {html && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (confirm(`Send this email to ${to}?`)) run(() => sendUpdateAction(input));
            }}
            className="rounded bg-accent px-3 py-1 font-medium text-white disabled:opacity-50"
          >
            Send to {to}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
      {html && <iframe title="Email preview" sandbox="" srcDoc={html} className="mt-3 h-[32rem] w-full rounded sm:h-[40rem] border border-line bg-white" />}
    </details>
  );
}
