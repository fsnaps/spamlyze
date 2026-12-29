import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { AdminPage, AdminSkeleton, Tile, TILE_GRID } from "../ui";
import { referralsEnabled } from "@/lib/referrals/config";
import { inviteHtml, inviteSubject } from "@/lib/referrals/emails";
import { pastBuyers, referralsCol, referrersCol, sampleReferrer, type Referral, type Referrer, type Reward } from "@/lib/referrals/program";
import { InviteForm, SettleForm } from "./forms";

export const metadata: Metadata = { title: "Admin · Referrals", robots: { index: false, follow: false } };

const day = (t?: { toDate(): Date }) => (t ? t.toDate().toISOString().slice(0, 10) : "–");
const LIST = "mt-4 divide-y divide-line rounded-2xl border border-line bg-surface text-sm";
const LOOK = {
  pending: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
  confirmed: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  rejected: "bg-foreground/5 text-muted",
};
const rewardLabel = (r: Reward) => `${r.kind === "month" ? "free month" : `-${r.percentOff}%`}${r.invoiceAt ? ` on invoice of ${day(r.invoiceAt)}` : ` ${r.code}`}${r.emailedAt ? "" : " (email not sent yet)"}`;

export default function AdminReferralsPage() {
  return (
    <AdminPage title="Referrals">
      <Suspense fallback={<AdminSkeleton tiles={4} rows={6} />}>
        <Lists />
      </Suspense>
    </AdminPage>
  );
}

async function Lists() {
  await connection();
  const [referrers, referrals, past] = await Promise.all([
    referrersCol().orderBy("createdAt", "desc").limit(500).get(),
    referralsCol().orderBy("createdAt", "desc").limit(200).get(),
    pastBuyers(),
  ]);
  const people = referrers.docs.map((d) => ({ id: d.id, ...(d.data() as Referrer) }));
  const emailOf = new Map(people.map((p) => [p.id, p.email]));
  const purchases = referrals.docs.map((d) => ({ id: d.id, ...(d.data() as Referral) }));
  const counted = purchases.filter((p) => p.status === "confirmed");
  // The most useful first: who actually brings friends.
  const active = [...people].sort((a, b) => b.confirmed - a.confirmed).slice(0, 100);
  return (
    <>
      {!referralsEnabled() && <p className="mt-3 rounded-xl bg-amber-500/10 px-4 py-3 text-sm">The program is off (REFERRALS_ENABLED): links, discounts and rewards are paused.</p>}
      <div className={TILE_GRID}>
        <Tile label="Customers with a link" value={String(people.length)} />
        <Tile label="Friends counted" value={String(counted.length)} hint={`${purchases.filter((p) => p.status === "pending").length} being confirmed`} />
        <Tile label="Sales from friends" value={`$${(counted.reduce((s, p) => s + p.amountCents, 0) / 100).toFixed(2)}`} hint="First payment, counted friends" />
        <Tile label="Partner program list" value={String(people.filter((p) => p.confirmed >= 3).length)} hint="3 friends or more" />
      </div>

      <section className="mt-10">
        <h2 className="text-xl font-semibold">Email to past Deep Report buyers</h2>
        <p className="mt-1 text-sm text-muted">
          {past.length ? `${past.length} buyer${past.length === 1 ? " hasn't" : "s haven't"} heard of the program yet. Each gets it once, with their own link.` : "Every buyer has been told about the program."}
        </p>
        <details className="mt-3 rounded-2xl border border-line bg-surface p-4 text-sm">
          <summary className="cursor-pointer font-medium">Preview: “{inviteSubject(sampleReferrer())}”</summary>
          <iframe title="Email preview" srcDoc={inviteHtml(sampleReferrer())} sandbox="" className="mt-3 h-[42rem] w-full rounded-xl border border-line bg-white" />
        </details>
        <InviteForm count={past.length} />
      </section>

      <section className="mt-10">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold">Purchases by friends</h2>
            <p className="mt-1 text-sm text-muted">Checked on their own by the monitoring-checks job, once old enough and not refunded.</p>
          </div>
          <SettleForm />
        </div>
        <ul className={LIST}>
          {!purchases.length && <li className="px-4 py-3 text-muted">None yet.</li>}
          {purchases.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2.5">
              <span className="min-w-0 break-all">
                <span className="font-medium">{p.buyerEmail}</span>
                <span className="text-muted"> from {emailOf.get(p.referrerKey) ?? p.code}</span>
              </span>
              <span className="text-xs text-muted sm:text-sm">
                {p.kind === "deep" ? "Deep Report" : "Monitoring"} · ${(p.amountCents / 100).toFixed(2)} · {day(p.createdAt)}
                {p.confirmAt ? ` · checked on ${day(p.confirmAt)}` : ""}
                <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${LOOK[p.status]}`}>{p.reason ?? p.status}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-10">
        <h2 className="text-xl font-semibold">Referrers</h2>
        <ul className={LIST}>
          {!active.length && <li className="px-4 py-3 text-muted">None yet.</li>}
          {active.map((p) => (
            <li key={p.id} className="px-4 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
                <span className="min-w-0 break-all font-medium">{p.email}</span>
                <span className="text-xs text-muted sm:text-sm">
                  /r/{p.code} · {p.source} · {p.confirmed} friend{p.confirmed === 1 ? "" : "s"}
                  {p.optedOut ? " · no emails" : ""}
                </span>
              </div>
              {p.rewards && <p className="mt-0.5 text-xs break-all text-muted">{Object.values(p.rewards).map(rewardLabel).join(" · ")}</p>}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
