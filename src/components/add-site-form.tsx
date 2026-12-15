"use client";

import { useActionState, useState } from "react";
import { addSiteAction } from "@/app/monitor/actions";

/** The address of a site to follow. On success the server sends the customer to that site. */
export function AddSiteForm({ maxPages }: { maxPages: number }) {
  const [error, submit, pending] = useActionState(addSiteAction, null);
  // Controlled, so that the address stays there to be corrected after an error.
  const [address, setAddress] = useState("");
  return (
    <form action={submit} className="mt-5 max-w-xl rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <label htmlFor="site-address" className="text-sm font-semibold">
        Website address
      </label>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <input
          id="site-address"
          name="url"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          type="text"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          maxLength={2048}
          placeholder="example.com"
          aria-describedby={error ? "site-address-error" : "site-address-help"}
          aria-invalid={error ? true : undefined}
          className="h-11 w-full min-w-0 sm:flex-1 rounded-xl border border-line bg-background px-3.5 text-base"
        />
        <button type="submit" disabled={pending} className="h-11 shrink-0 rounded-xl bg-accent px-5 text-sm font-semibold text-white disabled:opacity-60">
          {pending ? "Checking the site…" : "Add this site"}
        </button>
      </div>
      {error && (
        <p id="site-address-error" role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
      <p id="site-address-help" className="mt-3 text-sm text-muted">
        We start with a Deep Report of up to {maxPages.toLocaleString("en-US")} pages, included in your subscription. Check the address: you
        can&apos;t swap a site for another one here afterwards.
      </p>
    </form>
  );
}
