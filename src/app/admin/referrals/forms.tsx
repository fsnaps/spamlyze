"use client";

import { useActionState } from "react";
import { inviteAction, settleAction, type InviteState } from "./actions";

const button = "rounded border border-line px-3 py-1.5 disabled:cursor-wait disabled:opacity-50 sm:py-1";
const Message = ({ state }: { state: InviteState }) =>
  state.message && (
    <p role="status" className={`mt-2 text-xs ${state.error ? "text-red-700 dark:text-red-300" : "text-emerald-700 dark:text-emerald-300"}`}>
      {state.message}
    </p>
  );

export function InviteForm({ count }: { count: number }) {
  const [state, action, pending] = useActionState<InviteState, FormData>(inviteAction, { message: null });
  return (
    <form action={action} className="mt-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button name="do" value="test" disabled={pending} className={button}>
          Send me a test
        </button>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="confirm" /> I checked the email
        </label>
        <button name="do" value="send" disabled={pending || !count} className={button}>
          {pending ? "Sending…" : `Send to ${count} past buyer${count === 1 ? "" : "s"}`}
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}

export function SettleForm() {
  const [state, action, pending] = useActionState<InviteState>(settleAction, { message: null });
  return (
    <form action={action} className="text-sm">
      <button disabled={pending} className={button}>
        {pending ? "Checking…" : "Check now"}
      </button>
      <Message state={state} />
    </form>
  );
}
