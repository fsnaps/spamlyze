import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { accountsForEmail } from "@/lib/account/access";
import { accountEmail } from "@/lib/account/session";
import { listApiKeys } from "@/lib/api/keys";
import { monitoringEnabled } from "@/lib/monitoring/config";
import { isLive, subscriptionsFor } from "@/lib/monitoring/store";

// One door for returning customers, linked from the header (when this browser has signed in) and the footer.
// It sends a Monitoring subscriber to /monitor and an API customer to /account, and asks when they have both.
// No account is needed for a Quick Check or a Deep Report, so nothing here pushes anyone to create one.

export const metadata: Metadata = { title: "Dashboard", robots: { index: false, follow: false } };

export default function DashboardPage() {
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-12 sm:px-6">
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Dashboard />
      </Suspense>
    </main>
  );
}

/** Has used the API: a key, a balance or a purchase. Signing in alone leaves an empty account behind. */
async function usesApi(email: string): Promise<boolean> {
  for (const a of await accountsForEmail(email)) {
    if (a.balanceCents > 0 || a.stripeCustomerId) return true;
    if ((await listApiKeys(a.id)).length) return true;
  }
  return false;
}

async function Dashboard() {
  await connection();
  const email = await accountEmail();
  if (!email) {
    return (
      <div className="mx-auto max-w-md text-center">
        <h1 className="text-3xl font-semibold tracking-tight">Sign in</h1>
        <p className="mt-3 text-muted">
          For Monitoring subscribers and API customers. You don’t need an account for a Quick Check or a Deep Report.
        </p>
        <a href="/api/account/login?next=/dashboard" className="mt-6 inline-block rounded-full bg-accent px-5 py-2.5 font-medium text-white">
          Sign in with Google
        </a>
        <p className="mt-3 text-xs text-muted">We only read your email address.</p>
      </div>
    );
  }

  const [monitoring, api] = await Promise.all([
    monitoringEnabled() ? subscriptionsFor(email).then((subs) => subs.some((s) => isLive(s.status))) : false,
    usesApi(email),
  ]);
  if (monitoring && !api) redirect("/monitor");
  if (!monitoring) redirect("/account");

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-3xl font-semibold tracking-tight">Your dashboard</h1>
      <p className="mt-3 text-muted">Signed in as {email}</p>
      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        <Door href="/monitor" title="Monitoring" text="Your sites, their action plans and the pages to review." />
        <Door href="/account" title="API account" text="Your balance, API keys and webhook." />
      </div>
      <p className="mt-8 text-sm text-muted">
        <a href="/api/account/logout" className="underline underline-offset-4 hover:text-foreground">
          Sign out
        </a>
      </p>
    </div>
  );
}

function Door({ href, title, text }: { href: string; title: string; text: string }) {
  return (
    <Link href={href} className="block rounded-2xl border border-line bg-surface p-5 hover:border-accent">
      <span className="font-semibold">{title} →</span>
      <span className="mt-1 block text-sm text-muted">{text}</span>
    </Link>
  );
}
