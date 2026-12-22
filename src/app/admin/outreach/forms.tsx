"use client";

import { Spinning } from "../submit-button";
import { useActionState } from "react";
import { addDomainsAction, markContactedAction, sendOneOffAction, type OutreachActionState } from "./actions";

function DomainsForm({ action: serverAction, title, help, button }: { action: typeof addDomainsAction; title: string; help: string; button: string }) {
  const [state, action, pending] = useActionState<OutreachActionState, FormData>(serverAction, { message: null });
  return (
    <form action={action} className="rounded-2xl border border-line bg-surface p-4 text-sm">
      <p className="font-medium">{title}</p>
      <p className="mt-1 text-xs text-muted">{help}</p>
      <textarea name="domains" rows={5} placeholder={"example.com\nanother-site.com"} className="mt-3 w-full rounded border border-line bg-transparent px-2 py-1 font-mono text-base sm:text-xs" />
      <button disabled={pending} className="mt-2 rounded border border-line px-3 py-1.5 disabled:cursor-wait disabled:opacity-50 sm:py-1">
        {pending ? <Spinning>Saving…</Spinning> : button}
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
      help="One per line. Each is checked (domain age, pages, affiliate links, published email) before anything is sent. A domain already in the queue is never added twice."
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

/** One email written by hand, sent from the outreach mailbox with the template's sender and address line. */
export function OneOffForm({ from, postalLine, initial }: { from: string; postalLine: string; initial: { to: string; subject: string; body: string } }) {
  const [state, action, pending] = useActionState<OutreachActionState, FormData>(sendOneOffAction, { message: null });
  const field = "mt-1 w-full rounded border border-line bg-transparent px-2 py-1.5 text-base sm:py-1 sm:text-xs";
  return (
    <form
      action={action}
      onSubmit={(e) => {
        const to = new FormData(e.currentTarget).get("to");
        if (!window.confirm(`Send this email to ${to} now?`)) e.preventDefault();
      }}
      className="rounded-2xl border border-line bg-surface p-4 text-sm"
    >
      <p className="font-medium">Send a one-off email</p>
      <p className="mt-1 text-xs text-muted">
        For a follow-up or a reply. Sent from {from}, like the outreach emails. If the text has no address line, “{postalLine}” is added at the end. The same address and subject are never sent twice, and the domain is never cold-emailed afterwards.
      </p>
      <label className="mt-3 block text-xs text-muted">
        To
        <input name="to" type="email" required defaultValue={initial.to} className={`${field} font-mono`} />
      </label>
      <label className="mt-2 block text-xs text-muted">
        Subject
        <input name="subject" required defaultValue={initial.subject} className={field} />
      </label>
      <label className="mt-2 block text-xs text-muted">
        Text (plain text, sign it yourself)
        <textarea name="body" required rows={12} defaultValue={initial.body} className={`${field} font-mono leading-relaxed`} />
      </label>
      <button disabled={pending} className="mt-2 rounded-full border border-line px-4 py-1.5 font-semibold hover:border-foreground/40 disabled:cursor-wait disabled:opacity-60">
        {pending ? <Spinning>Sending…</Spinning> : "Send"}
      </button>
      {state.message && <p className="mt-2 text-xs text-muted">{state.message}</p>}
    </form>
  );
}
