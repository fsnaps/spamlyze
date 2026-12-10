"use client";

import { useActionState } from "react";
import { addDomainsAction, markContactedAction, type OutreachActionState } from "./actions";

function DomainsForm({ action: serverAction, title, help, button }: { action: typeof addDomainsAction; title: string; help: string; button: string }) {
  const [state, action, pending] = useActionState<OutreachActionState, FormData>(serverAction, { message: null });
  return (
    <form action={action} className="rounded-2xl border border-line bg-surface p-4 text-sm">
      <p className="font-medium">{title}</p>
      <p className="mt-1 text-xs text-muted">{help}</p>
      <textarea name="domains" rows={5} placeholder={"example.com\nanother-site.com"} className="mt-3 w-full rounded border border-line bg-transparent px-2 py-1 font-mono text-xs" />
      <button disabled={pending} className="mt-2 rounded border border-line px-3 py-1 disabled:opacity-50">
        {pending ? "Saving…" : button}
      </button>
      {state.message && <p className="mt-2 text-xs text-muted">{state.message}</p>}
    </form>
  );
}

export function AddDomainsForm() {
  return (
    <DomainsForm
      action={addDomainsAction}
      title="Add domains by hand (optional)"
      help="Domains are found automatically. Add your own here, one per line: each is checked (domain age, pages, affiliate links, published email) before anything is sent. A domain already in the queue is never added twice."
      button="Add to the queue"
    />
  );
}

export function ContactedForm() {
  return (
    <DomainsForm
      action={markContactedAction}
      title="Already contacted"
      help="Domains you emailed outside this queue: they will never be emailed."
      button="Mark as contacted"
    />
  );
}
