import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { CSSProperties, ReactNode } from "react";
import { AgentConversation } from "@/components/agent-conversation";
import { AgentLoop } from "@/components/agent-loop";
import { AgentSetup, PromptChip } from "@/components/agent-setup";
import { monitoringEnabled } from "@/lib/monitoring/config";
import { monitoringPlans } from "@/lib/monitoring/plans";
import { site } from "@/lib/site";

// Monitoring with an AI assistant: what it does (an illustrated conversation), the loop, the 3-step setup,
// the tools, and the safeguards. Hidden (404) until MONITORING_ENABLED is "true", like /monitoring.
// Public copy rule: never state how often fixes are checked or analyses run, never promise a result.

export const metadata: Metadata = {
  title: "Spamlyze with your AI agent: fix your spam-risk action plan with Claude or Cursor",
  description:
    "Connect Claude, Cursor or any MCP client to your Spamlyze Monitoring: your assistant reads your action plan, helps you fix the pages Google's spam policies target, and marks each fix done so Spamlyze checks it. Included in every plan.",
  alternates: { canonical: "/ai-agents" },
};

const MCP_URL = `${site.url}/mcp`;
const usd = (cents: number) => (cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`);

const LOOP = [
  { title: "Reads your plan", body: "Your actions, their priority, and the exact pages to fix, with the problem found on each." },
  { title: "Fixes with you", body: "Your assistant explains each step, drafts the changes, and edits your code or content when you ask." },
  { title: "Marks it done", body: "Once the fix is live, you tell it, and it marks the action done on your dashboard." },
  { title: "Spamlyze checks", body: "We load those pages again and compare them with your report. Your assistant reads the result." },
];

const TOOLS: [string, string, ReactNode][] = [
  ["list_monitored_sites", "Your sites", "Risk score, actions to do, done and verified, and the last checks of each site."],
  ["get_action_plan", "The action plan", "Each action with its steps, its pages and what's wrong with each page, plus the result of our check once it's done."],
  ["mark_action", "Mark an action", "Done once the fix is live, or “doesn't apply” with your reason, which the next analysis reads."],
  ["mark_page", "Mark a page", "Fixed, or fine as it is: a page you set aside is left out of the checks."],
  ["get_monitoring_history", "What changed", "New analyses and checks of your fixes since a given date."],
  ["add_monitored_site", "Add a site", "When your plan has room. Your assistant confirms the address with you first."],
];

const PROMPTS = [
  "What should I fix first on my site?",
  "Walk me through the first action, page by page",
  "I've merged those pages and deployed: mark it done",
  "This action doesn't apply to us: our tag pages are noindex",
  "Did Spamlyze verify my fixes?",
  "Write a short update for my client on what we fixed",
];

const SAFEGUARDS = [
  ["You approve every change", "Your assistant marks an action done when you say the fix is live. It doesn't touch your site on its own."],
  ["Same rights as your dashboard", "Your plan's sites only, and its limits. A paused site stays closed. Sites can't be removed through the agent."],
  ["Included, no credits used", "The Monitoring tools never take anything from an API balance. You only need a free API key."],
  ["Your key, your control", "Use one key per assistant and revoke it at any time from your account."],
];

const FAQ: [string, string][] = [
  [
    "Which AI assistants work with Spamlyze?",
    "Any client that supports remote MCP servers: Claude Code, Claude Desktop, Cursor and many others. Clients that only run local servers can use the mcp-remote bridge.",
  ],
  [
    "Is it included in my Monitoring plan?",
    "Yes, in every plan, at no extra cost. Create an API key with the same Google account as your subscription: it sees your sites. The Monitoring tools use no credits.",
  ],
  [
    "Can my assistant change my website?",
    "Only if you give it access to your code or your CMS yourself, as you would for any task. Spamlyze gives it your action plan and lets it mark what's done; it never changes your site.",
  ],
  [
    "What happens after an action is marked done?",
    "Spamlyze loads the action's pages again and compares them with your report. The result shows on your dashboard and your assistant can read it: verified, partly fixed or still there.",
  ],
  [
    "Does this guarantee my site won't be hit by a Google update?",
    "No. Nobody outside Google can guarantee that. Spamlyze shows you the patterns Google's spam policies target and helps you fix them, now with your assistant.",
  ],
  [
    "I'm a developer. Is there an API?",
    "Yes: the same features are in the REST API, under /v1/monitoring, for scripts and agency dashboards.",
  ],
];

function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="text-sm font-medium tracking-wide text-accent">{children}</p>;
}

export default function AiAgentsPage() {
  if (!monitoringEnabled()) notFound();
  const from = Math.min(...monitoringPlans().map((p) => p.priceCents));
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: "Spamlyze MCP server for Monitoring",
      applicationCategory: "BusinessApplication",
      operatingSystem: "Any (remote MCP over Streamable HTTP)",
      url: `${site.url}/ai-agents`,
      description: metadata.description,
      offers: { "@type": "Offer", price: (from / 100).toFixed(2), priceCurrency: "USD", description: "Included in the Monitoring subscription, per month" },
      publisher: { "@type": "Organization", name: site.name, url: site.url },
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
    },
  ];

  return (
    <main className="flex-1 overflow-x-clip">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />

      <section className="mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-12 px-4 pb-20 pt-12 sm:px-6 sm:pt-20 lg:grid-cols-[1fr_1.05fr] lg:gap-16">
        <div className="sl-fade-up min-w-0">
          <Eyebrow>Monitoring · MCP</Eyebrow>
          <h1 className="mt-3 text-4xl font-semibold leading-[1.08] tracking-tight sm:text-6xl">
            Spamlyze, with your <span className="bg-gradient-to-r from-accent to-amber-500 bg-clip-text text-transparent">AI agent</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted">
            Connect Claude, Cursor or any MCP client to your Monitoring. Your assistant reads your action plan, helps you fix the pages
            Google&apos;s spam policies target, and marks each fix done so that Spamlyze checks it.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
            <a href="#setup" className="rounded-full bg-accent px-5 py-3 font-medium text-white transition hover:bg-accent-strong">
              Connect your assistant
            </a>
            <Link href="/monitoring#plans" className="font-medium underline decoration-accent underline-offset-4">
              Monitoring from {usd(from)}/month
            </Link>
          </div>
          <p className="mt-5 text-sm text-muted">Included in every Monitoring plan. No credits, no extra cost.</p>
        </div>
        <div className="sl-fade-up min-w-0 [animation-delay:150ms]">
          <AgentConversation />
        </div>
      </section>

      <section className="border-y border-line bg-surface">
        <div className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6">
          <div className="agent-rise max-w-2xl">
            <Eyebrow>The loop</Eyebrow>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Your assistant fixes. Spamlyze checks.</h2>
            <p className="mt-4 leading-relaxed text-muted">
              The action plan stops being a list you read once. It becomes work your assistant does with you, and every fix you mark done is
              checked on your real pages.
            </p>
          </div>
          <AgentLoop className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {LOOP.map((s, i) => (
              <li
                key={s.title}
                className="agent-step relative rounded-2xl border border-line bg-background p-6"
                style={{ "--d": `${i * 2.5}s` } as CSSProperties}
              >
                <span className="flex items-center gap-3">
                  <span className="agent-num grid size-9 place-items-center rounded-full bg-accent/10 font-semibold tabular-nums text-accent">{i + 1}</span>
                  {i < LOOP.length - 1 ? (
                    <span aria-hidden className="hidden h-px flex-1 bg-gradient-to-r from-line to-transparent lg:block" />
                  ) : (
                    <svg aria-hidden viewBox="0 0 24 24" className="hidden size-5 text-muted lg:block" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5" />
                    </svg>
                  )}
                </span>
                <h3 className="mt-5 text-lg font-semibold">{s.title}</h3>
                <p className="mt-2 leading-relaxed text-muted">{s.body}</p>
              </li>
            ))}
          </AgentLoop>
        </div>
      </section>

      <section id="setup" className="mx-auto w-full max-w-6xl scroll-mt-8 px-4 py-20 sm:px-6">
        <div className="agent-rise max-w-2xl">
          <Eyebrow>Set up in 2 minutes</Eyebrow>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Three steps, then just ask</h2>
        </div>
        <ol className="mt-12 grid grid-cols-1 gap-10 lg:grid-cols-[1fr_1fr_1.6fr] lg:gap-8">
          <li className="agent-rise">
            <span className="grid size-9 place-items-center rounded-full bg-foreground font-semibold text-background">1</span>
            <h3 className="mt-4 text-lg font-semibold">Subscribe to Monitoring</h3>
            <p className="mt-2 leading-relaxed text-muted">
              Every plan includes the AI tools: 1 site, 3 sites, or one large site.{" "}
              <Link href="/monitoring#plans" className="font-medium text-foreground underline underline-offset-4">
                See the plans
              </Link>
              . Already subscribed? Go to step 2.
            </p>
          </li>
          <li className="agent-rise">
            <span className="grid size-9 place-items-center rounded-full bg-foreground font-semibold text-background">2</span>
            <h3 className="mt-4 text-lg font-semibold">Create an API key</h3>
            <p className="mt-2 leading-relaxed text-muted">
              On{" "}
              <Link href="/account" className="font-medium text-foreground underline underline-offset-4">
                your account page
              </Link>
              , sign in with the <strong className="text-foreground">same Google account</strong> as your subscription and create a key. It&apos;s
              free, and no credits are needed.
            </p>
          </li>
          <li className="agent-rise min-w-0">
            <span className="grid size-9 place-items-center rounded-full bg-foreground font-semibold text-background">3</span>
            <h3 className="mt-4 text-lg font-semibold">Add Spamlyze to your assistant</h3>
            <div className="mt-3">
              <AgentSetup mcpUrl={MCP_URL} />
            </div>
          </li>
        </ol>

        <div className="agent-rise mt-14 rounded-3xl border border-line bg-surface p-6 sm:p-8">
          <h3 className="text-lg font-semibold">Then ask, in your own words</h3>
          <p className="mt-1 text-sm text-muted">A few ideas to start. Click one to copy it.</p>
          <div className="mt-5 flex flex-wrap gap-2.5">
            {PROMPTS.map((p) => (
              <PromptChip key={p} text={p} />
            ))}
          </div>
        </div>
      </section>

      <section className="border-y border-line bg-surface">
        <div className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6">
          <div className="agent-rise max-w-2xl">
            <Eyebrow>What your assistant can do</Eyebrow>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Six tools, built for the job</h2>
          </div>
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {TOOLS.map(([name, title, body]) => (
              <div key={name} className="agent-rise group rounded-2xl border border-line bg-background p-6 transition hover:-translate-y-0.5 hover:border-accent/60 hover:shadow-md">
                <p className="font-mono text-xs font-semibold text-accent">{name}</p>
                <h3 className="mt-2 text-lg font-semibold">{title}</h3>
                <p className="mt-2 leading-relaxed text-muted">{body}</p>
              </div>
            ))}
          </div>
          <p className="mt-6 text-sm text-muted">
            The same server also runs paid Quick Checks and Deep Reports on any site, from a prepaid balance.{" "}
            <Link href="/docs/mcp" className="font-medium text-foreground underline underline-offset-4">
              MCP documentation
            </Link>
          </p>
        </div>
      </section>

      <section className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6">
        <div className="agent-rise max-w-2xl">
          <Eyebrow>You stay in control</Eyebrow>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Helpful, not reckless</h2>
        </div>
        <div className="mt-12 grid gap-x-10 gap-y-8 sm:grid-cols-2">
          {SAFEGUARDS.map(([title, body]) => (
            <div key={title} className="agent-rise flex gap-4">
              <span aria-hidden className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
                </svg>
              </span>
              <div>
                <h3 className="font-semibold">{title}</h3>
                <p className="mt-1 leading-relaxed text-muted">{body}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="border-t border-line bg-surface">
        <div className="mx-auto w-full max-w-3xl px-4 py-20 sm:px-6">
          <h2 className="text-3xl font-semibold tracking-tight">Questions</h2>
          <dl className="mt-8 space-y-8">
            {FAQ.map(([q, a]) => (
              <div key={q}>
                <dt className="font-semibold">{q}</dt>
                <dd className="mt-2 leading-relaxed text-muted">
                  {a}
                  {q.startsWith("I'm a developer") && (
                    <>
                      {" "}
                      <Link href="/docs/api#monitoring" className="text-accent underline">
                        API documentation
                      </Link>
                      .
                    </>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="relative overflow-hidden">
        <div aria-hidden className="agent-glow pointer-events-none absolute inset-0 -z-10 opacity-60 blur-3xl" />
        <div className="mx-auto w-full max-w-3xl px-4 py-24 text-center sm:px-6">
          <h2 className="text-3xl font-semibold tracking-tight sm:text-5xl">Give your assistant the plan</h2>
          <p className="mx-auto mt-4 max-w-xl text-lg leading-relaxed text-muted">
            Monitoring starts with a Deep Report of your site, included. Your assistant takes it from there, with you.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-x-5 gap-y-3">
            <Link href="/monitoring#plans" className="rounded-full bg-accent px-6 py-3 font-medium text-white transition hover:bg-accent-strong">
              See the plans, from {usd(from)}/month
            </Link>
            <a href="#setup" className="font-medium underline decoration-accent underline-offset-4">
              Already a subscriber? Connect it
            </a>
          </div>
          <p className="mt-10 text-xs text-muted">
            Spamlyze suggests preventive actions. It can&apos;t guarantee that a site won&apos;t be affected by a Google update, and is not
            affiliated with Google, Anthropic or Cursor.
          </p>
        </div>
      </section>
    </main>
  );
}
