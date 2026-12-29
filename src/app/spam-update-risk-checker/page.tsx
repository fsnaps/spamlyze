import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { DeepPriceText } from "@/components/deep-price";
import { QuickCheckForm } from "@/components/quick-check-form";
import { deepReportEnabled } from "@/lib/deep/config";
import { UPDATES_PATH } from "@/lib/gsc/update-pages";
import { site } from "@/lib/site";
import { CHECKER_PATH, SPAM_SIGNALS } from "@/lib/spam-signals";

export const metadata: Metadata = {
  title: { absolute: "Free Google spam update risk checker · Spamlyze" },
  description:
    "Is your site at risk from the next Google spam update? Free checker: we scan a sample of your pages for scaled content, thin and doorway pages, site reputation abuse and link schemes, and tell you what to fix first.",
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
    "Can it tell me if the last spam update hit my site?",
    "Yes, if you connect Search Console (free, read-only, optional). We line up 16 months of your clicks with the dates of every Google spam and core update, so you can see whether a drop matches an update or something else.",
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
        against Google&apos;s spam policies and give you an estimated risk score with the top 3 issues to fix.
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

      <H2>Already lost traffic after a spam update?</H2>
      <P>
        A drop that lines up with a spam update isn&apos;t proof the update caused it: core updates, seasonality and
        tracking changes often land in the same weeks. Connect Search Console on your result page and we compare your
        clicks before and after each update. The{" "}
        <A href={UPDATES_PATH}>Google spam update tracker</A> lists the dates and rollout length of every spam and core
        update, with the periods to compare in Search Console.
      </P>
      <P>
        To know which pages to fix, the <A href="/#deep-report">Deep Report</A> reviews up to 2,500 pages one by one,
        starts with the pages that lost clicks, and gives you a page-by-page action plan.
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
