import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { CheckCta, KIND_LABELS, P, StatusBadge } from "@/components/update-page-parts";
import { getRankingUpdates } from "@/lib/gsc/update-feed";
import { factsFor, fmtDay, hasPage, updatePath, UPDATES_PATH } from "@/lib/gsc/update-pages";
import { STATUS_DASHBOARD_URL, statusOf } from "@/lib/gsc/updates";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  title: { absolute: "Google spam update tracker: every spam and core update, live" },
  description:
    "Is a Google spam update rolling out right now? Live status, dates and rollout length of every Google spam and core update, and a free check to see if your site is at risk.",
  alternates: { canonical: UPDATES_PATH },
};

export default function UpdatesPage() {
  return (
    <main className="flex-1">
      <div className="mx-auto w-full max-w-3xl px-4 pb-20 pt-8 sm:px-6 sm:pt-12">
        <h1 className="text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">Google spam update tracker</h1>
        <P>
          Every Google spam and core update, with its dates and live status, taken from Google&apos;s own{" "}
          <a href={STATUS_DASHBOARD_URL} rel="noopener" target="_blank" className="underline underline-offset-4 hover:text-foreground">
            Search Status Dashboard
          </a>{" "}
          and checked every few hours. Open an update to see what it targets and the exact dates to compare in Search
          Console.
        </P>
        <Suspense fallback={<div className="mt-10 min-h-[40vh]" />}>
          <List />
        </Suspense>
        <CheckCta
          title="Check your site against the next spam update"
          body="Spamlyze looks for the patterns Google's spam policies target (scaled content, thin and doorway pages, site reputation abuse, expired domains, link schemes) and lines up your Search Console clicks with every update above."
        />
      </div>
    </main>
  );
}

async function List() {
  await connection();
  const today = new Date().toISOString().slice(0, 10);
  const updates = (await getRankingUpdates()).filter(hasPage);
  const live = updates.filter((u) => statusOf(u) === "rolling");
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "Google spam and core updates",
    itemListElement: updates.map((u, i) => ({ "@type": "ListItem", position: i + 1, name: u.name, url: `${site.url}${updatePath(u)}` })),
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <div className="mt-8 rounded-2xl border border-line bg-surface p-5">
        <p className="text-sm text-muted">Right now</p>
        <p className="mt-1 text-lg font-semibold">
          {live.length ? (
            live.map((u, i) => (
              <span key={u.name}>
                {i > 0 && " and "}
                <Link href={updatePath(u)} className="underline decoration-accent underline-offset-4">
                  the {u.name}
                </Link>
              </span>
            ))
          ) : (
            "No Google ranking update is rolling out."
          )}
          {live.length > 0 && (live.length > 1 ? " are rolling out." : ` is rolling out (day ${factsFor(live[0], today).days}).`)}
        </p>
      </div>
      <ul className="mt-8 divide-y divide-line rounded-2xl border border-line">
        {updates.map((u) => (
          <li key={u.name}>
            <Link href={updatePath(u)} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-4 hover:bg-surface">
              <span>
                <span className="font-medium">{u.name}</span>
                <span className="block text-sm text-muted">
                  {KIND_LABELS[u.kind]} ·{" "}
                  {statusOf(u) === "announced"
                    ? `announced ${fmtDay(u.start)}`
                    : u.end
                      ? `${fmtDay(u.start)} to ${fmtDay(u.end)}`
                      : `since ${fmtDay(u.start)}`}
                </span>
              </span>
              <StatusBadge u={u} />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
