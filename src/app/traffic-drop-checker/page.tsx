import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { DeepPriceText } from "@/components/deep-price";
import { TrafficDropTool } from "@/components/traffic-drop-tool";
import { deepReportEnabled } from "@/lib/deep/config";
import { gscEnabled } from "@/lib/gsc/oauth";
import { getRankingUpdates } from "@/lib/gsc/update-feed";
import { UPDATES_PATH } from "@/lib/gsc/update-pages";
import { isSearchUpdate } from "@/lib/gsc/updates";
import { site } from "@/lib/site";
import { PENALTY_PATH, TRAFFIC_DROP_PATH } from "@/lib/spam-signals";

export const metadata: Metadata = {
  title: { absolute: "Free traffic drop checker for Google Search · Spamlyze" },
  description:
    "Lost Google traffic? Connect Search Console or open an export, and see when clicks fell, by how much, whether a Google update was rolling out, and what fell with them. Free, no sign-up.",
  alternates: { canonical: TRAFFIC_DROP_PATH },
};

const EXPORT_STEPS: ReactNode[] = [
  <>
    Open{" "}
    <a
      href="https://search.google.com/search-console/performance/search-analytics"
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium text-foreground underline decoration-accent underline-offset-4"
    >
      Performance in Search Console
    </a>{" "}
    and choose your site.
  </>,
  <>Set the date range to &ldquo;Last 16 months&rdquo;, without Compare and without filters.</>,
  <>Click Export at the top right, then &ldquo;Download CSV&rdquo;.</>,
  <>Open the zip file here. No need to unzip it.</>,
];

const PATTERNS: { title: string; body: string }[] = [
  {
    title: "It starts during a spam update",
    body: "Spam updates act on pages that break Google's spam policies. The date is a strong hint, not a proof: check whether the pages that lost clicks look mass-produced, thin or copied.",
  },
  {
    title: "It starts during a core update",
    body: "Google re-ranked many sites at once. This usually isn't a penalty: other pages were judged more helpful for the same searches.",
  },
  {
    title: "It starts outside any update",
    body: "Look at your own site first: a redesign, a migration, a noindex tag or a robots.txt rule. Google also makes many changes it doesn't announce.",
  },
  {
    title: "Clicks fall but impressions don't",
    body: "People still see you and click less. An AI answer, more ads or a rewritten title can take the click without your ranking moving.",
  },
  {
    title: "It fell at the same time last year",
    body: "Then part of the drop may be demand. With enough history, we compare with the same weeks a year earlier.",
  },
];

const FAQ: [string, string][] = [
  [
    "Can this tool tell me why my traffic dropped?",
    "Not for certain, and no outside tool can. It shows when clicks fell, what else moved and which Google update was rolling out at that moment. Two things happening together doesn't prove that one caused the other, so use the result to decide what to check first.",
  ],
  [
    "Will my traffic come back?",
    "Nobody can promise it. Some sites recover after they fix the cause, others only partly or not at all, and it can take months. A technical mistake is usually the quickest to repair. After a spam or core update, Google needs time to reassess the site.",
  ],
  [
    "What happens to my Search Console data?",
    "We don't keep it. An export is read by your browser and never sent to us. If you connect Search Console, our server reads the daily clicks of your sites once, and passes them to your browser. The access stays in your browser, encrypted, for up to an hour: if you order a Deep Report in that time, we use it once to add your traffic to the report, so you don't have to connect again. The calculation runs on your device. We only count that a site was checked and whether it showed a drop, without the site or any figure. If you go on to order a Deep Report, we receive the site address you enter and, if you connected Search Console, the figures the report needs.",
  ],
  [
    "How do you find the start of the drop?",
    "We compare the 28 days before each date with up to 28 days after it, and keep the date with the largest loss that stands out from your site's usual swings. The last few days are left out, since Google is still counting them. The date can be off by a few days.",
  ],
  [
    "Why doesn't it list the pages that lost clicks?",
    "This free check looks at the clicks of the whole site. An export only has a total per page for the whole period, not its change over time. The Deep Report compares your pages before and after the drop and each update.",
  ],
];

const H2 = ({ children }: { children: ReactNode }) => (
  <h2 className="mt-16 text-2xl font-semibold tracking-tight sm:text-3xl">{children}</h2>
);
const A = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} className="font-medium text-foreground underline decoration-accent underline-offset-4">
    {children}
  </Link>
);

export default function TrafficDropCheckerPage() {
  const url = `${site.url}${TRAFFIC_DROP_PATH}`;
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: "Spamlyze traffic drop checker",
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
        { "@type": "ListItem", position: 2, name: "Traffic drop checker", item: url },
      ],
    },
  ];

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-12 sm:px-6 sm:py-20">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <p className="text-sm font-medium text-accent">Free tool · no sign-up</p>
      <h1 className="mt-2 text-4xl font-semibold tracking-tight sm:text-5xl">Traffic drop checker</h1>
      <p className="mt-4 text-lg leading-relaxed text-muted">
        Lost clicks from Google? Connect Search Console or open an export to see when the drop started, how big it is, and
        whether a Google update was rolling out at the time.
      </p>
      <div className="mt-10">
        <Suspense fallback={<div className="min-h-52 rounded-2xl border-2 border-dashed border-line bg-surface" />}>
          <Tool />
        </Suspense>
      </div>

      <H2>How to get your export</H2>
      <ol className="mt-6 space-y-3">
        {EXPORT_STEPS.map((step, i) => (
          <li key={i} className="flex gap-4">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent/10 text-sm font-semibold text-accent">
              {i + 1}
            </span>
            <span className="pt-0.5 leading-7 text-muted">{step}</span>
          </li>
        ))}
      </ol>

      <H2>How to read a Google traffic drop</H2>
      <dl className="mt-6 space-y-6">
        {PATTERNS.map((p) => (
          <div key={p.title}>
            <dt className="font-semibold">{p.title}</dt>
            <dd className="mt-1 leading-7 text-muted">{p.body}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-6 leading-7 text-muted">
        See the dates of every spam and core update in the <A href={UPDATES_PATH}>Google update tracker</A>. If you suspect a
        penalty, the <A href={PENALTY_PATH}>Google penalty checker</A> explains how to rule out a manual action.
      </p>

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

async function Tool() {
  await connection();
  const updates = (await getRankingUpdates())
    .filter(isSearchUpdate)
    // Google's messages aren't used here: keep them out of the page.
    .map(({ name, kind, start, end, status }) => ({ name, kind, start, end, status }));
  return <TrafficDropTool updates={updates} connect={gscEnabled()} price={deepReportEnabled() ? <DeepPriceText /> : undefined} />;
}
