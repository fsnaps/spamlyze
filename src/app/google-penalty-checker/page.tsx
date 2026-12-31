import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { DeepPriceText } from "@/components/deep-price";
import { QuickCheckForm } from "@/components/quick-check-form";
import { deepReportEnabled } from "@/lib/deep/config";
import { UPDATES_PATH } from "@/lib/gsc/update-pages";
import { site } from "@/lib/site";
import { CHECKER_PATH, PENALTY_PATH, TRAFFIC_DROP_PATH } from "@/lib/spam-signals";

export const metadata: Metadata = {
  title: { absolute: "Free Google penalty checker tool · Spamlyze" },
  description:
    "Did Google penalize your site? Check your pages against Google's spam policies for free, compare your Search Console clicks before and after each update, and learn to tell a manual action from an algorithmic drop.",
  alternates: { canonical: PENALTY_PATH },
};

const MANUAL_ACTIONS_URL = "https://search.google.com/search-console/manual-actions";

/** Manual action against algorithmic drop, row by row. */
const COMPARE = [
  { label: "Who decides", manual: "A person at Google reviewed the site", algo: "Google's automated systems, such as SpamBrain" },
  { label: "Are you told?", manual: "Yes, in Search Console", algo: "No, traffic just drops" },
  { label: "Typical timing", manual: "Around the date of the notice", algo: "During a spam or core update" },
  { label: "Way out", manual: "Fix it, then send a reconsideration request", algo: "Fix it, then wait for Google to reassess the site" },
  { label: "How to check", manual: "Manual actions report in Search Console", algo: "Your clicks around each update, and your pages against the policies" },
];

const STEPS: { title: string; body: ReactNode }[] = [
  {
    title: "Open the Manual actions report",
    body: (
      <>
        In Search Console, go to Security &amp; Manual Actions, then{" "}
        <a href={MANUAL_ACTIONS_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-foreground underline decoration-accent underline-offset-4">
          Manual actions
        </a>
        . &ldquo;No issues detected&rdquo; means nobody at Google penalized your site by hand. Look at Security issues too:
        a hacked site can lose its rankings the same way.
      </>
    ),
  },
  {
    title: "Line up the drop with Google's updates",
    body: (
      <>
        No manual action? Look at when clicks fell. A drop that starts while an update is rolling out points to that
        update. Connect Search Console on your result page and we compare your clicks before and after each spam and core
        update, or use the{" "}
        <Link href={TRAFFIC_DROP_PATH} className="font-medium text-foreground underline decoration-accent underline-offset-4">
          traffic drop checker
        </Link>{" "}
        with a Search Console export.
      </>
    ),
  },
  {
    title: "Check your pages against the spam policies",
    body: "Enter your address above. We sample 15 pages and look for what spam updates act on: scaled content, thin and doorway pages, site reputation abuse, link schemes and expired domain signals.",
  },
  {
    title: "Rule out the ordinary causes",
    body: "A noindex tag or robots.txt rule left after a redesign, a broken migration, a missing analytics tag, or a seasonal dip can all look like a penalty. If only one page or one keyword dropped, it's rarely a penalty.",
  },
];

const FAQ: [string, string][] = [
  [
    "Can a tool tell me if Google has penalized my site?",
    "Not for a manual action: only the site's owner can see one, in Search Console, and no outside tool has access to it. Spamlyze doesn't claim to. It checks the other half: whether your pages show the patterns Google's spam policies describe and, if you connect Search Console, whether your clicks fell after a specific update.",
  ],
  [
    "Is an algorithm update a penalty?",
    "Strictly speaking, no. Google uses \"manual action\" for a penalty applied by a person. When an update lowers a site, people call it an algorithmic penalty, but there is no notice and nothing to appeal. After a spam update, the likely reason is a spam policy; after a core update, it's usually that other pages were judged more helpful.",
  ],
  [
    "Is the Google penalty checker free?",
    "Yes. The Quick Check is free with no sign-up and takes about 30 seconds. It runs once per site per year; after that, you get your earlier result back. Connecting Search Console is free and optional.",
  ],
  [
    "Can I check a competitor's site or a domain I want to buy?",
    "You can run the Quick Check on any public site, and it looks at the domain's past in the Internet Archive, which helps before buying a domain. You can't see its manual actions or its traffic: ask the seller for access to Search Console.",
  ],
  [
    "How long does it take to recover from a Google penalty?",
    "For a manual action, Google reviews your reconsideration request, which can take from a few days to several weeks. After a spam update, Google says its systems may need months to see that a site now follows the policies. Nobody can guarantee a recovery.",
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

export default function GooglePenaltyCheckerPage() {
  const url = `${site.url}${PENALTY_PATH}`;
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: "Spamlyze Google penalty checker",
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
        { "@type": "ListItem", position: 2, name: "Google penalty checker", item: url },
      ],
    },
  ];

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-12 sm:px-6 sm:py-20">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <p className="text-sm font-medium text-accent">Free tool · no sign-up</p>
      <h1 className="mt-2 text-4xl font-semibold tracking-tight sm:text-5xl">Free Google penalty checker</h1>
      <p className="mt-4 text-lg leading-relaxed text-muted">
        Traffic dropped and you suspect a Google penalty? We check 15 of your pages against Google&apos;s spam policies and
        show the top 3 issues to fix. Connect Search Console to see whether the drop lines up with a Google update.
      </p>
      <div className="mt-10">
        <QuickCheckForm />
      </div>
      <p className="mt-3 text-sm text-muted">
        About 30 seconds. One free check per site per year. Manual actions only show in your own Search Console: see{" "}
        <a href="#how-to-check" className="font-medium text-foreground underline decoration-accent underline-offset-4">
          how to check
        </a>
        .
      </p>

      <H2>Manual action or algorithmic drop?</H2>
      <P>
        &ldquo;Google penalty&rdquo; covers two different things. They aren&apos;t checked in the same place and you
        don&apos;t get out of them the same way.
      </P>
      <div className="mt-8 overflow-hidden rounded-2xl border border-line bg-surface">
        <table className="w-full table-fixed text-sm">
          <thead className="text-left">
            <tr>
              <th className="hidden w-1/4 px-4 py-3 sm:table-cell">
                <span className="sr-only">Question</span>
              </th>
              <th className="px-4 py-3 font-semibold">Manual action</th>
              <th className="px-4 py-3 font-semibold">Algorithmic drop</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line border-t border-line">
            {COMPARE.map((r) => (
              <tr key={r.label} className="align-top">
                <th scope="row" className="hidden px-4 py-3 text-left font-medium sm:table-cell">
                  {r.label}
                </th>
                <td className="px-4 py-3 text-muted">
                  <span className="mb-1 block text-xs font-medium text-foreground sm:hidden">{r.label}</span>
                  {r.manual}
                </td>
                <td className="px-4 py-3 text-muted">
                  <span aria-hidden className="mb-1 block text-xs font-medium sm:hidden">&nbsp;</span>
                  {r.algo}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div id="how-to-check" className="scroll-mt-24">
        <H2>How to check if Google penalized your site</H2>
      </div>
      <ol className="mt-6 space-y-6">
        {STEPS.map((s, i) => (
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

      <H2>What to do next</H2>
      <P>
        <span className="font-semibold text-foreground">You have a manual action.</span> The report names the problem and
        the pages affected. Fix it across the whole site, not only on the example pages, then request a review in the same
        report and explain what you changed.
      </P>
      <P>
        <span className="font-semibold text-foreground">The drop matches a spam update.</span> Find the pages that break a
        spam policy, then rewrite, merge or remove them. The <A href={CHECKER_PATH}>spam update risk checker</A> page
        explains each signal and how the score works.
      </P>
      <P>
        <span className="font-semibold text-foreground">The drop matches a core update.</span> It usually isn&apos;t about
        spam. Compare the pages that lost clicks with the ones that now rank above them.
      </P>
      <P>
        The <A href={UPDATES_PATH}>Google update tracker</A> has the dates of every spam and core update.
        {deepReportEnabled() && (
          <>
            {" "}
            To know which pages to fix, the <A href="/#deep-report">Deep Report, <DeepPriceText /></A>, reviews up to 2,500
            pages one by one, crosses them with your Search Console clicks and gives you an action plan.
          </>
        )}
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
