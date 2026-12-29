import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { confirmDays, friendPercentOff, referralsEnabled, secondPercentOff, thirdPercentOff } from "@/lib/referrals/config";
import { eligibleSource, ensureReferrer, friendsOf, pendingInvoice, referralLink, referrerByEmail, renewingSubscription, type Referrer, type Reward, type Tier } from "@/lib/referrals/program";
import { codeState } from "@/lib/referrals/stripe";
import { knownEmails } from "@/lib/referrals/visitor";
import { ClearReferral, CopyLink, StopEmails, UseReward, type Use } from "./parts";

// Where a customer shares their link and follows their rewards. Opens from the private link of our
// emails (Deep Report buyers have no account), or with the Google sign-in of Monitoring and the API.
// It never says who the friends are.

export const metadata: Metadata = { title: "Refer a friend", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function ReferralsPage({ searchParams }: PageProps<"/referrals">) {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6 sm:py-14">
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Referrals searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const day = (t: { toDate(): Date }) => t.toDate().toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" });

/** The referrer behind this browser: known already, or a customer who opens the page for the first time. */
async function currentReferrer(emails: string[]): Promise<Referrer | null> {
  for (const e of emails) {
    const r = await referrerByEmail(e);
    if (r) return r;
  }
  for (const e of emails) {
    const source = await eligibleSource(e);
    if (source) return ensureReferrer(e, source);
  }
  return null;
}

async function Referrals({ searchParams }: { searchParams: PageProps<"/referrals">["searchParams"] }) {
  await connection();
  if (!referralsEnabled()) notFound();
  const params = await searchParams;
  const emails = await knownEmails();
  const r = await currentReferrer(emails);
  if (!r) return <Door email={emails[0]} badLink={params.error === "link"} />;

  const codes = Object.values(r.rewards ?? {}).flatMap((x) => (x.code ? [x.code] : []));
  const [friends, sub, ...states] = await Promise.all([
    friendsOf(r.email),
    renewingSubscription([r.email, ...emails]),
    // When Stripe can't tell, the reward shows as usable: the button checks again.
    ...codes.map((c) => codeState(c).catch(() => null)),
  ]);
  const usage: Usage = { used: new Set(codes.filter((_, i) => states[i]?.used)), subscriber: Boolean(sub), pending: pendingInvoice(r) };
  const pending = friends.filter((f) => f.status === "pending");
  const percentOff = r.friendPercentOff ?? friendPercentOff();
  const link = referralLink(r.code);
  const left = 3 - r.confirmed;

  return (
    <>
      <ClearReferral />
      <p className="text-sm text-muted">Refer a friend · {r.email}</p>
      <h1 className="mt-2 text-balance text-3xl font-semibold tracking-tight sm:text-4xl">Give {percentOff}% off, get a month of Monitoring</h1>
      <p className="mt-3 max-w-2xl text-pretty leading-relaxed text-muted">
        Share your link with someone whose site could be at risk. They get {percentOff}% off their first Deep Report or first month of
        Monitoring, and you unlock a reward with each of your first three friends.
      </p>

      {params.stop !== undefined && <StopEmails stopped={Boolean(r.optedOut)} />}

      <section className="mt-8 rounded-2xl border border-line bg-surface p-5 sm:p-6" aria-labelledby="share">
        <h2 id="share" className="font-semibold">
          Your link
        </h2>
        <CopyLink link={link} />
        <p className="mt-3 text-sm text-muted">The discount applies by itself. When you share it, say that you get a reward too.</p>
      </section>

      <section className="mt-10" aria-labelledby="rewards">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="rewards" className="text-2xl font-semibold tracking-tight">
            Your rewards
          </h2>
          <p className="text-sm text-muted" data-testid="progress">
            {left > 0 ? `${r.confirmed} of 3 friends` : `${r.confirmed} friends, all rewards unlocked`}
          </p>
        </div>
        <ol className="mt-5">
          <Step n={1} r={r} usage={usage} title="1 month of Monitoring" text="For one site. Already subscribed? It comes off your next invoice." />
          <Step n={2} r={r} usage={usage} title={`${secondPercentOff()}% off your next purchase`} text="A Deep Report, or a month of Monitoring: new, or the one you have." />
          <Step n={3} r={r} usage={usage} title={`${thirdPercentOff()}% off another purchase`} text="A Deep Report, or a month of Monitoring: new, or the one you have." />
          <li className="grid grid-cols-[2.25rem_1fr] gap-x-4">
            <Dot done={left <= 0}>+</Dot>
            <div className="pt-1.5">
              <p className="font-semibold">Partner program</p>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                {left <= 0
                  ? "You're on the list. We'll write to you when it opens."
                  : "After three friends, you're first in line for our partner program: a share of the sales you bring. Opening later."}
              </p>
            </div>
          </li>
        </ol>
      </section>

      <section className="mt-10" aria-labelledby="friends">
        <h2 id="friends" className="text-2xl font-semibold tracking-tight">
          Your friends
        </h2>
        {friends.length === 0 ? (
          <p className="mt-3 text-muted">Nobody has bought through your link yet. It will show here when someone does.</p>
        ) : (
          <>
            {pending.length > 0 && (
              <p className="mt-2 text-sm text-muted">
                A purchase counts after {confirmDays("deep")} days for a Deep Report and {confirmDays("monitoring")} for Monitoring, if it isn&apos;t refunded.
              </p>
            )}
            <ul className="mt-4 divide-y divide-line rounded-2xl border border-line bg-surface">
              {friends.map((f, i) => (
                <li key={i} className="flex items-center justify-between gap-3 px-4 py-3 text-sm sm:px-5">
                  <span>
                    <span className="font-medium">{f.kind === "deep" ? "Deep Report" : "Monitoring"}</span>
                    <span className="text-muted"> · {day(f.createdAt)}</span>
                  </span>
                  <Status status={f.status} />
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <p className="mt-10 border-t border-line pt-5 text-sm leading-relaxed text-muted">
        For new customers only: your own purchases don&apos;t count.{" "}
        <a href="/terms#referrals" className="underline underline-offset-4 hover:text-foreground">
          Program terms
        </a>
      </p>
    </>
  );
}

function Status({ status }: { status: "pending" | "confirmed" | "rejected" }) {
  const [label, look] = {
    pending: ["Being confirmed", "bg-amber-500/10 text-amber-800 dark:text-amber-300"],
    confirmed: ["Counted", "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"],
    rejected: ["Not counted", "bg-foreground/5 text-muted"],
  }[status];
  return <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${look}`}>{label}</span>;
}

function Dot({ done, children }: { done: boolean; children: ReactNode }) {
  return (
    <span
      aria-hidden
      className={`grid size-9 place-items-center rounded-full border-2 text-sm font-semibold ${
        done ? "border-accent bg-accent text-white" : "border-line bg-surface text-muted"
      }`}
    >
      {children}
    </span>
  );
}

function Step({ n, r, usage, title, text }: { n: Tier; r: Referrer; usage: Usage; title: string; text: string }) {
  const done = r.confirmed >= n;
  const reward = r.rewards?.[n];
  return (
    <li className="grid grid-cols-[2.25rem_1fr] gap-x-4">
      <div className="flex flex-col items-center">
        <Dot done={done}>
          {done ? (
            <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
              <path d="m3.5 8.5 3 3 6-7" />
            </svg>
          ) : (
            n
          )}
        </Dot>
        <span aria-hidden className={`w-0.5 flex-1 ${r.confirmed > n ? "bg-accent" : "bg-line"}`} />
      </div>
      <div className="pb-8 pt-1.5">
        <p className="text-sm text-muted">{n === 1 ? "First friend" : n === 2 ? "Second friend" : "Third friend"}</p>
        <p className="font-semibold">
          {title}
          {done && <span className="sr-only"> (unlocked)</span>}
        </p>
        {reward ? <Unlocked tier={n} reward={reward} usage={usage} /> : <p className="mt-1 text-sm leading-relaxed text-muted">{done ? "Unlocked. Your reward is on its way by email." : text}</p>}
      </div>
    </li>
  );
}

type Usage = { used: Set<string>; subscriber: boolean; pending: { toDate(): Date } | null };

function Unlocked({ tier, reward, usage }: { tier: Tier; reward: Reward; usage: Usage }) {
  const note = "mt-1 text-sm text-muted";
  if (reward.invoiceAt) {
    const due = reward.invoiceAt.toMillis() > new Date().getTime();
    return (
      <p className={note}>
        {due ? "Applied: it comes off" : "Used: taken off"} your Monitoring invoice of {day(reward.invoiceAt)}.
      </p>
    );
  }
  if (usage.used.has(reward.code!)) return <p className={note}>Used. Enjoy!</p>;
  if (reward.expiresAt!.toMillis() < new Date().getTime()) return <p className={note}>Expired on {day(reward.expiresAt!)}.</p>;
  // Two rewards on one invoice would waste the second: it waits for the next one.
  const onInvoice: Use[] = usage.subscriber && !usage.pending ? [{ where: "invoice", label: "Apply to my next invoice" }] : [];
  const uses: Use[] =
    reward.kind === "month"
      ? usage.subscriber
        ? onInvoice
        : [{ where: "monitoring", label: "Start my free month" }]
      : [
          ...onInvoice,
          { where: "deep", label: "Use on a Deep Report" },
          ...(usage.subscriber ? [] : [{ where: "monitoring", label: "Use on Monitoring" } as const]),
        ];
  return (
    <div className="mt-3 rounded-xl border border-accent/40 bg-accent/5 p-4">
      {uses.length > 0 && <UseReward tier={tier} uses={uses} />}
      <p className={`text-sm text-muted ${uses.length ? "mt-3" : ""}`}>
        {usage.subscriber && usage.pending && `Another reward comes off your invoice of ${day(usage.pending)}. You can apply this one to the next invoice after that date. `}
        One use, until {day(reward.expiresAt!)}.
        {onInvoice.length > 0 && " On an invoice, it's lost if you cancel before it's due."}
        {reward.kind === "month" && !usage.subscriber && " Needs a card. Renews at the regular price after the free month, unless you cancel before."}
      </p>
      <p className="mt-1 text-xs text-muted">
        Buying on another device? Type <code className="font-semibold text-foreground">{reward.code}</code> at checkout.
      </p>
    </div>
  );
}

function Door({ email, badLink }: { email?: string; badLink: boolean }) {
  return (
    <div className="mx-auto max-w-md py-8 text-center">
      <h1 className="text-3xl font-semibold tracking-tight">Refer a friend</h1>
      {email ? (
        <p className="mt-3 text-muted">
          The program is for customers, and we found no purchase for {email}. If you paid with another address, use the link in our emails to that address.
        </p>
      ) : (
        <>
          <p className="mt-3 text-muted">
            {badLink
              ? "This link doesn't work anymore. Check that you opened it in full, or sign in below."
              : "For customers. Bought a Deep Report? Open the link in our email. You can also sign in with the address you paid with."}
          </p>
          <a href="/api/account/login?next=/referrals" className="mt-6 inline-block rounded-full bg-accent px-5 py-2.5 font-medium text-white">
            Sign in with Google
          </a>
          <p className="mt-3 text-xs text-muted">We only read your email address.</p>
        </>
      )}
    </div>
  );
}
