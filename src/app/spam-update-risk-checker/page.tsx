import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { DeepPriceText } from "@/components/deep-price";
import { QuickCheckForm } from "@/components/quick-check-form";
import { deepReportEnabled } from "@/lib/deep/config";
import { UPDATES_PATH } from "@/lib/gsc/update-pages";
import { site } from "@/lib/site";
import { CHECKER_PATH, PENALTY_PATH, SPAM_SIGNALS } from "@/lib/spam-signals";

export const metadata: Metadata = {
  title: { absolute: "Free Google spam update risk checker · Spamlyze" },
  description:
    "Is your site at risk from the next Google spam update? Free checker: we scan a sample of your pages for scaled content, thin and doorway pages, site reputation abuse and link schemes, and compare your Search Console traffic before and after every spam and core update.",
  alternates: { canonical: CHECKER_PATH },
};

const HOW = [
  {
    title: "We read your sitemap and sample 15 pages",
    body: "Your homepage and public pages spread across your sitemap's sections, so a blog, a shop and a directory all get looked at, not just your latest posts.",
  },
  {
    title: "We measure the patterns spam systems act on",
    body: "Pages under 300 words, pages whose text is more than 80% the same as another page, duplicate titles, families of URLs built on one slug pattern, outbound links that look paid or exchanged, and third-party sections like coupons or casinos.",
  },
  {
    title: "An AI reviewer reads the pages",
    body: "Numbers miss intent. The sampled pages are read against Google's spam policies, and every signal gets a level with example pages.",
  },
  {
    title: "You get a risk score and the 3 things to fix first",
    body: "An estimated score out of 100, extrapolated from the sample, with the 3 issues ranked by impact and example pages for each.",
  },
];

/** Illustration only: a fictional site, laid out like the table on a real result page. */
const EXAMPLE_UPDATES = [
  { name: "November 2026 core update", before: 405, after: 398, change: "-2%", verdict: "No clear impact", cls: "bg-stone-500/10 text-muted" },
  { name: "September 2026 spam update", before: 611, after: 402, change: "-34%", verdict: "Likely hit", cls: "bg-red-500/10 text-red-700 dark:text-red-300" },
  { name: "August 2026 spam update", before: 597, after: 618, change: "+4%", verdict: "No clear impact", cls: "bg-stone-500/10 text-muted" },
  { name: "May 2026 core update", before: 520, after: 589, change: "+13%", verdict: "Gained", cls: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
];

const FAQ: [string, string][] = [
  [
    "Is there an official Google spam update checker?",
    "No. Google doesn't score sites for spam risk. It publishes its spam policies and announces spam updates, and Search Console only tells you about manual actions, not about algorithmic demotions. A checker like Spamlyze looks for the patterns those policies describe, so you can fix them before or after an update.",
  ],
  [
    "Is the spam update risk checker free?",
    "Yes. The Quick Check is free with no sign-up: enter your URL and get the result in about 30 seconds. It runs once per site per year; after that, you get your earlier result back.",
  ],
  [
    "How accurate is the risk score?",
    "It's an estimate from 15 pages. On a small site that's most of it; on a site with thousands of pages it can miss a problem that lives in a section we didn't sample. Use it as a first read. The Deep Report reviews up to 2,500 pages one by one.",
  ],
  [
    "Does it compare my traffic before and after each Google update?",
    "Yes. Connect Search Console (free, read-only, optional) and we import 16 months of your clicks, then compare the 28 days before each Google spam and core update with the 28 days after it finished rolling out. Every update gets your clicks per day before and after, the change in percent and a verdict: likely hit, possible impact, no clear impact or gained. No export or spreadsheet needed.",
  ],
  [
    "Can it tell me if the last spam update hit my site?",
    "Yes, once Google has finished rolling it out and two weeks of data have come in. Until then it gets no verdict: a drop in the middle of a rollout doesn't tell you much. Small day-to-day swings don't count as a hit: on a small site, 2.5 to 1.9 clicks a day is noise.",
  ],
  [
    "What's the difference with a spam score checker?",
    "Most spam score tools rate your backlink profile with a third-party metric, which Google doesn't use. Spamlyze looks at your own pages and links against Google's spam policies: scaled content, thin and doorway pages, site reputation abuse, expired domain abuse and link schemes.",
  ],
  [
    "Is Spamlyze affiliated with Google?",
    "No. Spamlyze is an independent tool built on Google's public spam policies and update history. Nobody outside Google can guarantee a site won't be hit, or that it will recover.",
  ],
];

const H2 = ({ children }: { children: ReactNode }) => (
  <h2 className="mt-16 text-2xl font-semibold tracking-tight sm:text-3xl">{children}</h2>
);
const P = ({ children }: { children: ReactNode }) => <p className="mt-4 leading-7 text-muted">{children}</p>;
const A = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} className="font-medium text-foreground underline decoration-accent underline-offset-4">
    {children}
  </Link>
);

export default function SpamUpdateRiskCheckerPage() {
  const url = `${site.url}${CHECKER_PATH}`;
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: "Spamlyze spam update risk checker",
      url,
      applicationCategory: "BusinessApplication",
      featureList: [
        "Spam risk score from a sample of 15 pages, checked against Google's spam policies",
        "Search Console traffic before and after every Google spam and core update",
        "Domain history from the Internet Archive",
      ],
      operatingSystem: "Any (web browser)",
      description: metadata.description,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      publisher: { "@type": "Organization", name: site.name, url: site.url },
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: site.name, item: site.url },
        { "@type": "ListItem", position: 2, name: "Spam update risk checker", item: url },
      ],
    },
  ];

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-12 sm:px-6 sm:py-20">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <p className="text-sm font-medium text-accent">Free tool · no sign-up</p>
      <h1 className="mt-2 text-4xl font-semibold tracking-tight sm:text-5xl">Free Google spam update risk checker</h1>
      <p className="mt-4 text-lg leading-relaxed text-muted">
        Find out whether your site shows the patterns Google&apos;s spam updates go after. We sample 15 pages, check them
        against Google&apos;s spam policies and give you an estimated risk score with the top 3 issues to fix. Connect
        Search Console and we also compare your traffic before and after every Google spam and core update.
      </p>
      <div className="mt-10">
        <QuickCheckForm />
      </div>
      <p className="mt-3 text-sm text-muted">
        About 30 seconds. One free check per site per year.
        {deepReportEnabled() && (
          <>
            {" "}
            For every page plus your Search Console data, <A href="/#deep-report">get the Deep Report, <DeepPriceText /></A>.
          </>
        )}
      </p>

      <H2>What the checker looks for</H2>
      <P>
        Spam updates improve SpamBrain, Google&apos;s automated spam detection. They don&apos;t reward anything new: they get
        better at spotting sites that break the spam policies. Each signal below maps to one of those policies.
      </P>
      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        {SPAM_SIGNALS.map((s) => (
          <div key={s.title} className="rounded-2xl border border-line bg-surface p-5">
            <h3 className="font-semibold">{s.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">{s.body}</p>
          </div>
        ))}
      </div>

      <P>
        Beyond the pages, every check reads your domain&apos;s past in the Internet Archive: a domain that used to be about
        something else may fall under the expired domain abuse policy. The Deep Report adds your publishing pace and, with
        Search Console, three traces a spam update leaves: searches for your own name that dropped, gambling or pharma
        searches pointing to hacked pages, and sitemap pages Google refuses to index.
      </P>

      <H2>How the risk score works</H2>
      <ol className="mt-6 space-y-6">
        {HOW.map((s, i) => (
          <li key={s.title} className="flex gap-4">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent/10 text-sm font-semibold text-accent">
              {i + 1}
            </span>
            <div>
              <h3 className="font-semibold">{s.title}</h3>
              <p className="mt-1 leading-7 text-muted">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>

      <H2>Your traffic before and after every Google update</H2>
      <P>
        Lost traffic after a spam update? Connect Search Console on your result page (free, read-only, optional) and we
        measure your clicks before and after each Google spam and core update of the last 16 months. No export, no
        spreadsheet, no dates to look up.
      </P>
      <ul className="mt-6 space-y-3 leading-7 text-muted">
        <li className="flex gap-3">
          <span aria-hidden className="text-accent">✓</span>
          <span>
            <span className="font-semibold text-foreground">Same periods for every update:</span> the 28 days before it
            started against the 28 days after it finished rolling out, so the rollout itself doesn&apos;t blur the result.
          </span>
        </li>
        <li className="flex gap-3">
          <span aria-hidden className="text-accent">✓</span>
          <span>
            <span className="font-semibold text-foreground">A verdict per update:</span> likely hit, possible impact, no
            clear impact or gained. A dip that ordinary daily swings can explain isn&apos;t called a hit.
          </span>
        </li>
        <li className="flex gap-3">
          <span aria-hidden className="text-accent">✓</span>
          <span>
            <span className="font-semibold text-foreground">Your daily clicks on a chart</span> with every spam update
            shaded red and every core update grey, so you see which one a drop lines up with.
          </span>
        </li>
      </ul>

      <figure className="mt-8">
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
          <table className="w-full text-sm">
            <thead className="text-left text-muted">
              <tr>
                <th className="px-3 py-3 font-medium">Update</th>
                <th className="px-2 py-3 text-right font-medium sm:px-3">
                  Clicks/day
                  <br className="sm:hidden" /> before
                </th>
                <th className="px-2 py-3 text-right font-medium sm:px-3">After</th>
                <th className="px-2 py-3 text-right font-medium sm:px-3">Change</th>
                <th className="hidden px-3 py-3 font-medium sm:table-cell">Verdict</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {EXAMPLE_UPDATES.map((u) => (
                <tr key={u.name}>
                  <td className="px-3 py-3">
                    {u.name}
                    <span className={`mt-1.5 block w-fit whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold sm:hidden ${u.cls}`}>
                      {u.verdict}
                    </span>
                  </td>
                  <td className="px-2 py-3 text-right tabular-nums sm:px-3">{u.before}</td>
                  <td className="px-2 py-3 text-right tabular-nums sm:px-3">{u.after}</td>
                  <td className="px-2 py-3 text-right tabular-nums sm:px-3">{u.change}</td>
                  <td className="hidden px-3 py-3 sm:table-cell">
                    <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${u.cls}`}>{u.verdict}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <figcaption className="mt-2 text-sm text-muted">Example with a fictional site. Your result page shows your own numbers.</figcaption>
      </figure>

      <P>
        A drop that lines up with a spam update isn&apos;t proof the update caused it: core updates, seasonality and
        tracking changes often land in the same weeks, so we flag updates that overlap. The{" "}
        <A href={UPDATES_PATH}>Google spam update tracker</A> lists the dates and rollout length of every spam and core
        update, and the <A href={PENALTY_PATH}>Google penalty checker</A> page explains how to rule out a manual action
        first.
      </P>
      <P>
        To know which pages to fix, the <A href="/#deep-report">Deep Report</A> lists the pages that lost the most clicks
        after the worst update, reviews them first among up to 2,500 pages, and gives you a page-by-page action plan.
      </P>

      <H2>Questions</H2>
      <dl className="mt-8 space-y-8">
        {FAQ.map(([q, a]) => (
          <div key={q}>
            <dt className="font-semibold">{q}</dt>
            <dd className="mt-2 leading-7 text-muted">{a}</dd>
          </div>
        ))}
      </dl>
    </main>
  );
}
