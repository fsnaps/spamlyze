import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PlanLink } from "@/components/plan-link";
import { MonitoringDemo } from "@/components/monitoring-demo";
import { monitoringEnabled } from "@/lib/monitoring/config";
import { monitoringPlans, type MonitoringPlan } from "@/lib/monitoring/plans";
import { site } from "@/lib/site";

// What Monitoring is, before subscribing: how it works, the real dashboard with a sample site, the plans.
// Hidden (404) until MONITORING_ENABLED is "true" (read at build time, like the terms page).
// Public copy rule: never state how often sites are re-checked or analyses run again, and never promise a result.

export const metadata: Metadata = {
  title: "Monitoring: a monthly subscription to stay clear of Google's spam policies",
  description:
    "A monthly subscription that starts with a Deep Report of your site, turns it into an action plan you tick off, then re-checks your fixes and runs new analyses, including when Google rolls out an update.",
  alternates: { canonical: "/monitoring" },
};

const usd = (cents: number) => (cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`);

const STEPS = [
  {
    title: "Subscribe and add your site",
    body: "Pick a plan, sign in with Google and enter your site's address. Nothing to install.",
  },
  {
    title: "We start with a Deep Report",
    body: "Your site's pages are reviewed one by one, included in the subscription. Connect Search Console and the pages that lost clicks are added to the review.",
  },
  {
    title: "Work through your action plan",
    body: "Each finding becomes an action with the exact pages to fix. Tick it when it's done, or tell us why it doesn't apply to your site.",
  },
  {
    title: "We keep checking",
    body: "Spamlyze re-checks the actions you mark as done and runs new analyses of your site, including when Google rolls out an update. When something changes, you'll find it on your dashboard.",
  },
];

const FAQS = [
  {
    q: "Is the first Deep Report included?",
    a: "Yes. Every site you add starts with a full Deep Report, at no extra cost. Your action plan comes from it.",
  },
  {
    q: "My site has more pages than my plan covers. What happens?",
    a: "We follow the pages that matter most, up to your plan's limit. For a large site, Monitoring XL follows up to 2,500 pages.",
  },
  {
    q: "Do I need to connect Search Console?",
    a: "No, but we strongly recommend it. With it, the pages that lost clicks are reviewed first and your plan is built on your real traffic. Access is read-only, used for the analysis, then revoked.",
  },
  {
    q: "Can you guarantee my site won't be hit by an update?",
    a: "No. Nobody outside Google can. Spamlyze shows you the patterns Google's spam policies target and helps you fix them. You'll be asked to confirm you understand this before subscribing.",
  },
  {
    q: "Can I cancel or change plan?",
    a: "Yes, anytime, from your billing page. When you cancel, Monitoring stays active until the end of the month you paid for.",
  },
  {
    q: "Can my AI assistant work on my action plan?",
    a: "Yes, included in every plan. Connect Claude, Cursor or another AI assistant to Spamlyze's MCP server: it reads your action plan, helps you fix your site, and marks what's done so that Spamlyze checks it. You stay in control of every change.",
  },
  {
    q: "More sites, or several large sites?",
    a: `Write to ${site.contactEmail} and we'll find a plan that fits.`,
  },
];

const planPerks = (p: MonitoringPlan) => [
  p.sites === 1 ? "1 site" : `${p.sites} sites`,
  `Up to ${p.pagesPerSite.toLocaleString("en-US")} pages per site`,
  p.sites === 1 ? "A Deep Report to start, included" : "A Deep Report to start each site, included",
  "Clickable action plan with the pages to fix",
  "Your fixes re-checked, new analyses of your site",
  "Works with Claude and your AI agent (MCP)",
];

const PLAN_NOTES: Record<string, string> = {
  solo: "For one site",
  trio: "For agencies and owners of several sites",
  xl: "For one large site",
};

export default function MonitoringPage() {
  if (!monitoringEnabled()) notFound();
  const plans = monitoringPlans();
  const from = Math.min(...plans.map((p) => p.priceCents));
  return (
    <main className="flex-1">
      <section className="mx-auto w-full max-w-5xl px-4 pb-16 pt-12 sm:px-6 sm:pt-20">
        <h1 className="max-w-4xl text-4xl font-semibold leading-tight tracking-tight sm:text-6xl">
          A monthly subscription to fix what Google&apos;s spam policies target, and stay on top of it
        </h1>
        <p className="mt-6 max-w-2xl text-lg leading-relaxed text-muted">
          Monitoring starts with a Deep Report of your site and turns it into an action plan you tick off. Then Spamlyze
          re-checks your fixes and runs new analyses of your site, including when Google rolls out an update.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
          <a href="#plans" className="rounded-full bg-accent px-5 py-3 font-medium text-white">
            See the plans, from {usd(from)}/month
          </a>
          <a href="#dashboard" className="font-medium underline decoration-accent underline-offset-4">
            Try the dashboard
          </a>
        </div>
      </section>

      <section className="border-y border-line bg-surface">
        <div className="mx-auto w-full max-w-5xl px-4 py-16 sm:px-6">
          <h2 className="text-3xl font-semibold tracking-tight">How it works</h2>
          <ol className="mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s, i) => (
              <li key={s.title}>
                <span className="grid h-9 w-9 place-items-center rounded-full bg-accent/10 font-semibold text-accent">{i + 1}</span>
                <h3 className="mt-4 text-lg font-semibold">{s.title}</h3>
                <p className="mt-2 leading-relaxed text-muted">{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="dashboard" className="mx-auto w-full max-w-6xl scroll-mt-8 px-4 py-20 sm:px-6">
        <h2 className="text-3xl font-semibold tracking-tight">Your dashboard</h2>
        <p className="mt-3 max-w-2xl text-muted">
          This is the real dashboard, with a sample site. Open an action to see what to do and which pages it concerns, and
          tick it off as you would on your own site. Nothing is saved here.
        </p>
        <div className="mt-8 overflow-hidden rounded-2xl border border-line bg-background shadow-sm">
          <div aria-hidden className="flex items-center gap-2 border-b border-line bg-surface px-4 py-2.5">
            <span className="size-2.5 rounded-full bg-line" />
            <span className="size-2.5 rounded-full bg-line" />
            <span className="size-2.5 rounded-full bg-line" />
            <span className="ml-3 truncate rounded-md bg-background px-3 py-0.5 text-xs text-muted">spamlyze.com/monitor</span>
          </div>
          <div className="px-4 pb-8 pt-1 sm:px-6">
            <MonitoringDemo />
          </div>
        </div>
      </section>

      <AgentTeaser />

      <section id="plans" className="mx-auto w-full max-w-5xl scroll-mt-8 px-4 pb-20 sm:px-6">
        <h2 className="text-3xl font-semibold tracking-tight">Plans</h2>
        <p className="mt-3 max-w-2xl text-muted">Billed monthly. Cancel anytime.</p>
        <div className="mt-10 grid gap-4 lg:grid-cols-3">
          {plans.map((p) => {
            const className = `group flex flex-col rounded-2xl bg-surface p-8 transition hover:-translate-y-0.5 hover:shadow-md ${p.id === "solo" ? "border-2 border-accent" : "border border-line hover:border-accent"}`;
            const card = (
              <>
                <h3 className="text-xl font-semibold">{p.name}</h3>
                <p className="mt-1 text-sm text-muted">{PLAN_NOTES[p.id]}</p>
                <p className="mt-4 text-3xl font-semibold">
                  {usd(p.priceCents)} <span className="text-base font-normal text-muted">/ month</span>
                </p>
                <ul className="mt-6 space-y-2 text-muted">
                  {planPerks(p).map((perk) => (
                    <li key={perk} className="flex gap-2">
                      <span aria-hidden className="text-accent">✓</span>
                      {perk}
                    </li>
                  ))}
                </ul>
                <span className="mt-auto pt-8">
                  <span className="block rounded-full bg-accent px-5 py-2.5 text-center font-medium text-white transition group-hover:opacity-90">
                    Choose {p.name}
                  </span>
                </span>
              </>
            );
            // Without JavaScript, or while the query is read: the plain link, without the Deep Report offer.
            const plain = (
              <Link href={`/monitoring/subscribe?plan=${p.id}`} className={className}>
                {card}
              </Link>
            );
            return (
              <Suspense key={p.id} fallback={plain}>
                <PlanLink plan={p.id} className={className}>
                  {card}
                </PlanLink>
              </Suspense>
            );
          })}
        </div>
        <p className="mt-6 text-sm text-muted">
          More sites, or several large ones?{" "}
          <a href={`mailto:${site.contactEmail}`} className="font-medium text-foreground underline underline-offset-4">
            Contact us
          </a>
          .
        </p>
      </section>

      <section className="border-t border-line bg-surface">
        <div className="mx-auto w-full max-w-3xl px-4 py-20 sm:px-6">
          <h2 className="text-3xl font-semibold tracking-tight">Questions</h2>
          <dl className="mt-8 space-y-8">
            {FAQS.map((f) => (
              <div key={f.q}>
                <dt className="font-semibold">{f.q}</dt>
                <dd className="mt-2 leading-relaxed text-muted">{f.a}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-12 text-xs text-muted">
            Spamlyze suggests preventive actions. It can&apos;t guarantee that a site won&apos;t be affected by a Google update, and is not
            affiliated with Google.
          </p>
        </div>
      </section>
    </main>
  );
}

/** Leads to /ai-agents: the MCP server is included in every plan. */
function AgentTeaser() {
  return (
    <section className="mx-auto w-full max-w-5xl px-4 pb-20 sm:px-6">
      <Link
        href="/ai-agents"
        className="group grid gap-6 rounded-2xl border border-line bg-surface p-8 transition hover:border-accent sm:grid-cols-[1fr_auto] sm:items-center"
      >
        <div>
          <p className="text-sm font-medium text-accent">Included in every plan</p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Work through your plan with your AI assistant</h2>
          <p className="mt-3 max-w-2xl leading-relaxed text-muted">
            Connect Claude, Cursor or another AI assistant to Spamlyze. It reads your action plan, helps you fix the pages, and marks
            what&apos;s done so that Spamlyze checks it.
          </p>
        </div>
        <span className="justify-self-start rounded-full bg-foreground px-5 py-2.5 font-medium text-background transition group-hover:opacity-90 sm:justify-self-end">
          See how it works
        </span>
      </Link>
    </section>
  );
}
