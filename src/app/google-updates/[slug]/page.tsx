import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { CheckCta, H2, KIND_LABELS, P, StatusBadge } from "@/components/update-page-parts";
import { getRankingUpdates } from "@/lib/gsc/update-feed";
import {
  announcedDuration,
  descriptionFor,
  factsFor,
  findBySlug,
  fmtDay,
  fmtRange,
  gscWindows,
  hasPage,
  titleFor,
  updatePath,
  UPDATES_PATH,
} from "@/lib/gsc/update-pages";
import { overlapping, STATUS_DASHBOARD_URL, statusOf, type RankingUpdate } from "@/lib/gsc/updates";
import { site } from "@/lib/site";

const today = () => new Date().toISOString().slice(0, 10);

async function load(params: Promise<{ slug: string }>) {
  const { slug } = await params;
  const updates = await getRankingUpdates();
  return { u: findBySlug(updates, slug), updates };
}

export async function generateMetadata({ params }: PageProps<"/google-updates/[slug]">): Promise<Metadata> {
  const { u } = await load(params);
  if (!u) return { title: "Google update not found", robots: { index: false } };
  const title = titleFor(u);
  const description = descriptionFor(u, today());
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: updatePath(u) },
    openGraph: { title, description, type: "article", url: updatePath(u) },
  };
}

export default function UpdatePage({ params }: PageProps<"/google-updates/[slug]">) {
  return (
    <main className="flex-1">
      <Suspense fallback={<div className="mx-auto min-h-[60vh] w-full max-w-3xl px-4 py-16 sm:px-6" />}>
        <Content params={params} />
      </Suspense>
    </main>
  );
}

async function Content({ params }: { params: Promise<{ slug: string }> }) {
  await connection();
  const { u, updates } = await load(params);
  if (!u) notFound();
  const now = today();
  const f = factsFor(u, now);
  const spam = u.kind === "spam";
  const windows = gscWindows(u);
  const duration = announcedDuration(u);
  const near = overlapping(u, updates, 7, now)
    .map((name) => updates.find((o) => o.name === name)!)
    .filter(Boolean);
  const others = updates.filter((o) => hasPage(o) && o.name !== u.name).slice(0, 8);
  const log = u.log ?? [];
  const modified = log.at(-1)?.when.slice(0, 10) ?? u.end ?? u.start;

  const faq = faqFor(u, f.status, windows, now);
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "Article",
      headline: titleFor(u),
      description: descriptionFor(u, now),
      datePublished: u.start,
      dateModified: modified,
      mainEntityOfPage: `${site.url}${updatePath(u)}`,
      author: { "@type": "Organization", name: site.name, url: site.url },
      publisher: { "@type": "Organization", name: site.name, url: site.url },
      about: { "@type": "Event", name: u.name, startDate: u.start, ...(u.end ? { endDate: u.end } : {}) },
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: site.name, item: site.url },
        { "@type": "ListItem", position: 2, name: "Google updates", item: `${site.url}${UPDATES_PATH}` },
        { "@type": "ListItem", position: 3, name: u.name, item: `${site.url}${updatePath(u)}` },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
    },
  ];

  return (
    <article className="mx-auto w-full max-w-3xl px-4 pb-20 pt-8 sm:px-6 sm:pt-12">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <nav className="text-sm text-muted">
        <Link href={UPDATES_PATH} className="hover:text-foreground">
          Google updates
        </Link>{" "}
        / {KIND_LABELS[u.kind]}s
      </nav>

      <h1 className="mt-4 text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">{u.name}</h1>
      <p className="mt-4 text-lg leading-relaxed text-muted">{lede(u, f.status, f.days, duration)}</p>

      <dl className="mt-8 grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-3">
        <Fact label="Status">
          <StatusBadge u={u} />
        </Fact>
        <Fact label={f.status === "announced" ? "Announced" : "Started"}>{fmtDay(u.start)}</Fact>
        <Fact label={f.status === "done" ? "Completed" : f.status === "rolling" ? "Rollout" : "Rollout"}>
          {f.status === "done"
            ? `${fmtDay(u.end!)} (${f.days} day${f.days! > 1 ? "s" : ""})`
            : f.status === "rolling"
              ? `Day ${f.days}${duration ? ` (Google: ${duration})` : ""}`
              : "Not started"}
        </Fact>
      </dl>
      <p className="mt-3 text-sm text-muted">
        Source:{" "}
        <a href={STATUS_DASHBOARD_URL} rel="noopener" target="_blank" className="underline underline-offset-4 hover:text-foreground">
          Google Search Status Dashboard
        </a>
        , checked every few hours. This page updates on its own when Google posts a change.
      </p>

      {f.status !== "announced" && (
        <a
          href="#check"
          className="mt-8 inline-flex rounded-lg bg-accent px-5 py-3 font-semibold text-white hover:opacity-90"
        >
          {spam ? "Check your site for spam signals, free" : "Check your site, free"}
        </a>
      )}

      <H2>What Google said</H2>
      {log.length ? (
        <ol className="mt-4 space-y-3 border-l-2 border-line pl-5">
          {log.map((e) => (
            <li key={e.when}>
              <p className="text-sm font-medium">{fmtDay(e.when.slice(0, 10))}</p>
              <p className="mt-0.5 leading-7 text-muted">&ldquo;{e.text}&rdquo;</p>
            </li>
          ))}
        </ol>
      ) : (
        <P>
          Google listed the {u.name} on its Search Status Dashboard
          {f.status === "done" ? `, from ${fmtDay(u.start)} to ${fmtDay(u.end!)}` : ` on ${fmtDay(u.start)}`}. As usual,
          it gave no list of the sites or queries affected.
        </P>
      )}

      <H2>What {spam ? "a spam update" : "a core update"} changes</H2>
      {spam ? <SpamExplainer /> : <CoreExplainer />}

      {near.length > 0 && (
        <>
          <H2>Other updates at the same time</H2>
          <P>
            {near.length === 1 ? "Another update" : "Other updates"} rolled out within a week of this one, so a traffic
            change in this period can&apos;t be pinned on the {u.name} alone:
          </P>
          <ul className="mt-3 list-disc space-y-1 pl-6 text-muted">
            {near.map((o) => (
              <li key={o.name}>
                <Link href={updatePath(o)} className="text-foreground underline decoration-accent underline-offset-4">
                  {o.name}
                </Link>{" "}
                ({fmtDay(o.start)}
                {o.end ? ` to ${fmtDay(o.end)}` : statusOf(o) === "rolling" ? ", still rolling out" : ", announced"})
              </li>
            ))}
          </ul>
        </>
      )}

      <H2 id="hit">Was your site hit?</H2>
      {windows ? (
        <>
          <P>
            Open the Performance report in Google Search Console and compare these two periods. They leave out the
            rollout itself, when rankings move around before they settle:
          </P>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-line bg-surface p-4">
              <dt className="text-sm text-muted">Before (28 days)</dt>
              <dd className="mt-1 font-semibold">{fmtRange(windows.before)}</dd>
            </div>
            <div className="rounded-xl border border-line bg-surface p-4">
              <dt className="text-sm text-muted">After (28 days)</dt>
              <dd className="mt-1 font-semibold">{fmtRange(windows.after)}</dd>
            </div>
          </dl>
          {now < windows.readyOn && (
            <P>
              Search Console data lags about 3 days, so the &ldquo;after&rdquo; period is complete on{" "}
              {fmtDay(windows.readyOn)}.{" "}
              {now >= windows.earlyOn ? "You can already compare the days available so far." : ""}
            </P>
          )}
          <P>
            A drop in clicks across most of the site, starting during the rollout and not recovering after, points to
            the update. A drop on a few pages only usually means those pages lost a ranking for other reasons.
            {spam
              ? " Spam updates are not reported as manual actions: the Manual actions report stays empty even if you were hit."
              : ""}
          </P>
        </>
      ) : f.status === "rolling" ? (
        <P>
          It&apos;s too early to judge from traffic: rankings move up and down during a rollout. Wait until Google marks
          the update as complete, then compare the 28 days before {fmtDay(u.start)} with the 28 days after the end
          date. This page will show the exact dates to compare once it ends. In the meantime, you can check whether
          your pages show the patterns {spam ? "spam updates" : "updates"} target.
        </P>
      ) : (
        <P>
          Nothing has changed yet: Google hasn&apos;t started the rollout. This is the time to check your site, while
          fixes can still count before the update lands.
        </P>
      )}

      <CheckCta
        title={
          f.status === "announced"
            ? `Check your site before the ${u.name}`
            : f.status === "rolling"
              ? `Is your site exposed to the ${u.name}?`
              : `Did the ${u.name} hit your site?`
        }
        body={
          spam
            ? "Spamlyze looks for the patterns Google's spam policies target: scaled and AI-generated pages, thin and doorway pages, site reputation abuse, expired domain abuse and link schemes. Connect Search Console to see your clicks around every update."
            : "Spamlyze checks your pages for the quality and spam patterns that updates act on, and lines up your Search Console clicks with every Google update."
        }
      />

      <H2>Questions</H2>
      <dl className="mt-6 space-y-6">
        {faq.map(([q, a]) => (
          <div key={q}>
            <dt className="font-semibold">{q}</dt>
            <dd className="mt-2 leading-7 text-muted">{a}</dd>
          </div>
        ))}
      </dl>

      {others.length > 0 && (
        <>
          <H2>Other Google updates</H2>
          <ul className="mt-4 divide-y divide-line rounded-2xl border border-line">
            {others.map((o) => (
              <li key={o.name} className="flex items-center justify-between gap-3 px-4 py-3">
                <Link href={updatePath(o)} className="font-medium hover:text-accent">
                  {o.name}
                </Link>
                <StatusBadge u={o} />
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm">
            <Link href={UPDATES_PATH} className="text-muted underline underline-offset-4 hover:text-foreground">
              All Google spam and core updates
            </Link>
          </p>
        </>
      )}
    </article>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="bg-surface p-4">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="mt-1 font-semibold">{children}</dd>
    </div>
  );
}

function lede(u: RankingUpdate, status: string, days: number | null, duration: string | null) {
  const kind = u.kind === "spam" ? "spam update" : "core update";
  if (status === "announced") {
    return `Google has announced the ${u.name} but hasn't started rolling it out. Here is what a ${kind} does and how to check your site before it lands.`;
  }
  if (status === "rolling") {
    return `Google started rolling out the ${u.name} on ${fmtDay(u.start)}. Today is day ${days} of the rollout${
      duration ? ` (Google said it may take ${duration})` : ""
    }. Here is what it targets and how to tell if your site is affected.`;
  }
  return `The ${u.name} rolled out from ${fmtDay(u.start)} to ${fmtDay(u.end!)}, over ${days} day${
    days! > 1 ? "s" : ""
  }. Here is what it targeted and how to tell if it hit your site.`;
}

function SpamExplainer() {
  return (
    <>
      <P>
        A spam update improves Google&apos;s automated spam detection (SpamBrain). Sites that break Google&apos;s spam
        policies can lose rankings for some pages or for the whole site, and links that pass ranking signals in
        breach of the policies get ignored. The policies most often behind a drop are:
      </P>
      <ul className="mt-4 space-y-2 text-muted">
        <li>
          <strong className="text-foreground">Scaled content abuse:</strong> many pages made mainly to rank, with
          little value of their own, whether written by AI, by people or stitched from other sources.
        </li>
        <li>
          <strong className="text-foreground">Thin and doorway pages:</strong> near-duplicate pages built for keyword
          or city variants that funnel visitors to the same place.
        </li>
        <li>
          <strong className="text-foreground">Site reputation abuse:</strong> third-party content (coupons, casinos,
          loans, &ldquo;best of&rdquo; lists) hosted to ride on the domain&apos;s authority.
        </li>
        <li>
          <strong className="text-foreground">Expired domain abuse:</strong> a bought domain reused for content that
          has nothing to do with its past.
        </li>
        <li>
          <strong className="text-foreground">Link spam:</strong> paid, exchanged or automated links meant to pass
          ranking signals.
        </li>
      </ul>
      <P>
        A spam update doesn&apos;t send a notice. If it hit you, nothing shows in the Manual actions report: the only
        sign is a traffic drop that lines up with the rollout dates.
      </P>
    </>
  );
}

function CoreExplainer() {
  return (
    <>
      <P>
        A core update changes how Google&apos;s main ranking systems judge relevance and quality across the web. It
        isn&apos;t aimed at one type of site and isn&apos;t a penalty: pages can move down because others are now judged
        more useful. There is usually no single thing to fix.
      </P>
      <P>
        Core updates often land close to spam updates, and the two get confused. If the pages that lost traffic are
        thin, mass-produced or hosted for third parties, the cause may be a spam policy rather than the core update.
        Looking at which pages dropped, and what they have in common, is the fastest way to tell.
      </P>
    </>
  );
}

function faqFor(
  u: RankingUpdate,
  status: string,
  windows: ReturnType<typeof gscWindows>,
  now: string,
): [string, string][] {
  const spam = u.kind === "spam";
  const when: [string, string] =
    status === "announced"
      ? [`When does the ${u.name} start?`, `Google announced it on ${fmtDay(u.start)} but hasn't started the rollout yet. This page changes as soon as Google marks it as released.`]
      : status === "rolling"
        ? [
            `Is the ${u.name} still rolling out?`,
            `Yes. It started on ${fmtDay(u.start)} and Google hasn't marked it complete yet (checked ${fmtDay(now)}).`,
          ]
        : [
            `When did the ${u.name} start and end?`,
            `It started on ${fmtDay(u.start)} and Google marked it complete on ${fmtDay(u.end!)}.`,
          ];
  const hit: [string, string] = windows
    ? [
        `How do I know if the ${u.name} hit my site?`,
        `In Search Console, compare clicks from ${fmtRange(windows.before)} with ${fmtRange(windows.after)}. A sitewide drop that starts during the rollout and stays points to the update.${
          spam ? " Spam updates don't show up as manual actions." : ""
        }`,
      ]
    : [
        `How do I know if the ${u.name} will hit my site?`,
        `Nobody outside Google can say for sure. You can check whether your pages show the patterns ${
          spam ? "Google's spam policies" : "updates"
        } target, such as scaled or thin content, doorway pages and hosted third-party content, and fix the worst first.`,
      ];
  const recover: [string, string] = spam
    ? [
        "Can a site recover from a spam update?",
        "It can, but nobody can promise it. The first step is to fix or remove the pages that break the spam policies. Google says it can take months for its systems to see the changes. Rankings that came from spammy links don't come back, since those links are now ignored.",
      ]
    : [
        "Can a site recover from a core update?",
        "It can, but nobody can promise it, and it is usually slow. Google suggests improving the pages that lost traffic rather than quick fixes. Bigger changes often show only after a later core update.",
      ];
  return [when, hit, recover];
}
