import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { apiEnabled } from "@/lib/api/config";
import { deepReportExample, quickCheckExample } from "@/lib/api/examples";
import { openApiSpec } from "@/lib/api/openapi";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  title: "API and MCP documentation",
  description:
    "Check websites against Google's spam policies from your code or your AI agent. REST API and hosted MCP server, paid per request from a prepaid balance.",
  alternates: { canonical: "/docs/api" },
};

const BASE = `${site.url}/v1`;

const API_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "WebAPI",
  name: "Spamlyze API",
  description:
    "REST API that checks websites against Google's spam policies: a Quick Check risk estimate ($0.15) and a Deep Report built on the site's Search Console traffic ($12 up to 500 pages, up to 2,500 pages for $52).",
  url: `${site.url}/docs/api`,
  documentation: `${site.url}/openapi.json`,
  termsOfService: `${site.url}/terms#api`,
  provider: { "@type": "Organization", name: site.name, url: site.url },
  offers: [
    { "@type": "Offer", name: "Quick Check", price: "0.15", priceCurrency: "USD" },
    { "@type": "Offer", name: "Deep Report", price: "12.00", priceCurrency: "USD" },
  ],
};

function Code({ children, label }: { children: string; label?: string }) {
  return (
    <figure className="mt-3">
      {label && <figcaption className="text-xs font-medium text-muted">{label}</figcaption>}
      <pre className="mt-1 overflow-x-auto rounded-xl border border-line bg-surface p-4 text-[13px] leading-relaxed">
        <code className="font-mono">{children}</code>
      </pre>
    </figure>
  );
}

/** A full example response, folded: long, but integrators copy it whole. */
function Example({ id, label, value }: { id?: string; label: string; value: unknown }) {
  return (
    <details id={id} className="group mt-3 scroll-mt-20 rounded-xl border border-line">
      <summary className="cursor-pointer px-4 py-2 text-sm font-medium">
        {label} <span className="text-muted group-open:hidden">(click to expand)</span>
      </summary>
      <pre className="overflow-x-auto border-t border-line bg-surface p-4 text-[13px] leading-relaxed">
        <code className="font-mono">{JSON.stringify(value, null, 2)}</code>
      </pre>
    </details>
  );
}

function H2({ id, children }: { id: string; children: ReactNode }) {
  return (
    <h2 id={id} className="mt-12 scroll-mt-20 text-2xl font-semibold tracking-tight">
      <a href={`#${id}`}>{children}</a>
    </h2>
  );
}

const P = ({ children }: { children: ReactNode }) => <p className="mt-3 leading-7 text-muted">{children}</p>;
const C = ({ children }: { children: ReactNode }) => <code className="rounded bg-surface px-1 py-0.5 font-mono text-[0.9em] text-foreground">{children}</code>;

/** Shown until API_ENABLED is "true" (read at request time, not at build). */
async function OpeningBanner() {
  await connection();
  if (apiEnabled()) return null;
  return (
    <p className="mt-6 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
      The API is not open to new accounts yet. You can read the docs in the meantime.
    </p>
  );
}

const ERRORS: [string, string, string][] = [
  ["400", "invalid_body, invalid_url, invalid_max_pages, invalid_search_console, invalid_hit_by_spam_update, invalid_webhook_url, invalid_idempotency_key, url_required, site_required, action_required, invalid_status, invalid_reason, reason_required, invalid_since", "Fix the request. Nothing was charged."],
  ["401", "missing_api_key, invalid_api_key", "Send a valid key."],
  ["402", "insufficient_credits", "Top up your balance."],
  ["403", "account_suspended, no_monitoring_subscription, monitoring_ended", "Contact us, or (Monitoring) subscribe with the same email as the API account."],
  ["404", "not_found, site_not_found, action_not_found, page_not_found", "Unknown id, or an id from another account. For Monitoring, read the plan again: ids come from the latest analysis."],
  ["409", "idempotency_in_progress, site_paused, cannot_add_site", "The first request with this key is still running, or (Monitoring) the site is paused or can't be added: the message says why."],
  ["422", "robots_blocked, bot_challenge, site_unreachable, analysis_failed, idempotency_key_reused", "We could not analyze this site. Nothing was charged."],
  ["429", "rate_limited, daily_cap_reached, too_many_concurrent, too_many_running, too_many_waiting, domain_cooldown, too_many_changes", "Wait for Retry-After (too_many_changes: tomorrow)."],
  ["503", "api_not_open, budget_exhausted, busy, unavailable", "Retry later (Retry-After when known)."],
];

export default function ApiDocsPage() {
  const endpoints = Object.entries(openApiSpec.paths).flatMap(([path, ops]) =>
    Object.entries(ops).map(([method, op]) => ({ method: method.toUpperCase(), path, summary: (op as { summary: string }).summary })),
  );
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-12 sm:px-6">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(API_JSON_LD).replace(/</g, "\\u003c") }} />
      <p className="text-sm font-medium text-accent">Developers</p>
      <h1 className="mt-1 text-4xl font-semibold tracking-tight">Spamlyze API and MCP</h1>
      <P>
        Check websites against Google&apos;s spam policies from your code, your automations (Zapier, n8n, Make) or your AI agent. Every
        request is paid from a prepaid balance in US dollars: a Quick Check costs $0.15 and a Deep Report $12 for up to 500 pages, plus $2 per extra 100 pages up to 2,500 ($52). Reading results is free,
        and a request that fails is never charged.
      </P>
      <P>
        The Deep Report is the one to act on: it reads every page <strong className="text-foreground">and the site&apos;s Google Search Console
        data</strong>, so it tells you whether Google actually cut the site&apos;s traffic, after which update, and which pages lost
        clicks. <a href="#search-console" className="text-accent underline">How Search Console works with the API</a>.
      </P>
      <Suspense>
        <OpeningBanner />
      </Suspense>

      <nav className="mt-8 rounded-xl border border-line bg-surface p-4 text-sm">
        <ol className="grid gap-1 sm:grid-cols-2">
          {[
            ["start", "Quick start"],
            ["choose", "Quick Check or Deep Report?"],
            ["endpoints", "Endpoints"],
            ["reports", "Deep Reports and webhooks"],
            ["search-console", "Search Console in Deep Reports"],
            ["monitoring", "Monitoring sites (subscribers)"],
            ["mcp", "MCP server for AI agents"],
            ["errors", "Errors, limits and retries"],
            ["billing", "Credits and billing"],
          ].map(([id, label]) => (
            <li key={id}>
              <a href={`#${id}`} className="hover:text-accent">
                {label}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <H2 id="start">Quick start</H2>
      <P>
        1. Sign in at <Link href="/account" className="text-accent underline">spamlyze.com/account</Link> with Google, add credits and
        create an API key. It starts with <C>spz_live_</C> and is shown once: keep it secret, on your server.
      </P>
      <P>2. Send it as a Bearer token. Check your balance:</P>
      <Code label="curl">{`curl ${BASE}/account \\
  -H "Authorization: Bearer $SPAMLYZE_KEY"`}</Code>
      <P>3. Run a Quick Check. It answers in 30 to 45 seconds:</P>
      <Code label="curl">{`curl ${BASE}/checks \\
  -H "Authorization: Bearer $SPAMLYZE_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -d '{"url": "example.com"}'`}</Code>
      <Code label="JavaScript (Node 18+)">{`const res = await fetch("${BASE}/checks", {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.SPAMLYZE_KEY}\`,
    "Content-Type": "application/json",
    "Idempotency-Key": crypto.randomUUID(),
  },
  body: JSON.stringify({ url: "example.com" }),
});
const check = await res.json();
if (!res.ok) throw new Error(check.error.message);
console.log(check.riskScore, check.coverage.message);`}</Code>
      <Code label="Python">{`import os, uuid, requests

r = requests.post(
    "${BASE}/checks",
    headers={
        "Authorization": f"Bearer {os.environ['SPAMLYZE_KEY']}",
        "Idempotency-Key": str(uuid.uuid4()),
    },
    json={"url": "example.com"},
    timeout=120,
)
check = r.json()
r.raise_for_status()
print(check["riskScore"], check["coverage"]["message"])`}</Code>

      <H2 id="choose">Quick Check or Deep Report?</H2>
      <div className="mt-4 overflow-x-auto rounded-xl border border-line">
        <table className="w-full text-sm">
          <thead className="bg-surface text-left text-muted">
            <tr>
              <th className="px-4 py-2" />
              <th className="px-4 py-2">Quick Check</th>
              <th className="px-4 py-2">Deep Report</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {[
              ["Price", "$0.15", "$12"],
              ["Pages", "About 15 (a sample)", "Every page, up to 500"],
              ["Time", "30 to 45 s, synchronous", "5 to 30 min, asynchronous"],
              ["Search Console", "No", "Yes: clicks, CTR and position before and after each update, the pages and queries that lost traffic"],
              ["Result", "Estimated risk score, signals, top 3 fixes", "Verdict per page, risk score, action plan tied to real losses"],
              ["Best for", "Screening many domains", "Diagnosing a site and fixing it"],
            ].map(([k, a, b]) => (
              <tr key={k}>
                <td className="px-4 py-2 font-medium">{k}</td>
                <td className="px-4 py-2 text-muted">{a}</td>
                <td className="px-4 py-2 text-muted">{b}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <P>
        A Quick Check only sees a sample. Always read <C>coverage.scoreScope</C>: when it is <C>sample</C>, the score describes the pages
        checked, not the whole site, and <C>headline</C> gives a sentence to show instead of the bare number. Show{" "}
        <C>coverage.message</C> to your users next to the score. <C>coverage.confidence</C> says how far to trust it:{" "}
        <C>low</C> (151 to 500 pages) means the score may be wrong for the rest of the site, and <C>none</C> (over 500 pages, with{" "}
        <C>conclusive</C> false) means too little was checked to rate the site at all: show what the pages showed, not the score.
      </P>

      <H2 id="endpoints">Endpoints</H2>
      <P>
        Base URL <C>{BASE}</C>. JSON in, JSON out. Machine-readable description:{" "}
        <a href="/openapi.json" className="text-accent underline">
          openapi.json
        </a>{" "}
        (OpenAPI 3.1, works with Postman, Insomnia and code generators).
      </P>
      <div className="mt-4 overflow-x-auto rounded-xl border border-line">
        <table className="w-full text-sm">
          <tbody className="divide-y divide-line">
            {endpoints.map((e) => (
              <tr key={`${e.method} ${e.path}`}>
                <td className="whitespace-nowrap px-4 py-2 font-mono text-xs font-semibold">{e.method}</td>
                <td className="whitespace-nowrap px-4 py-2 font-mono text-xs">/v1{e.path}</td>
                <td className="px-4 py-2 text-muted">{e.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <P>
        Both POST endpoints take an optional <C>hitBySpamUpdate</C> (<C>&quot;yes&quot;</C>, <C>&quot;no&quot;</C> or{" "}
        <C>&quot;unsure&quot;</C>): whether the site lost traffic after a spam update. It helps us calibrate the scores.
      </P>
      <Example label="Example response: POST /v1/checks (201)" value={quickCheckExample} />

      <H2 id="reports">Deep Reports and webhooks</H2>
      <ol className="mt-4 list-decimal space-y-2 pl-5 leading-7 text-muted">
        <li>
          <strong className="text-foreground">Create</strong>: <C>POST /v1/reports</C> answers <C>202</C> with the report{" "}
          <C>id</C>, a <C>statusUrl</C> and <C>searchConsole.connectUrl</C> (send that link to the site owner).
        </li>
        <li>
          <strong className="text-foreground">Wait</strong>: <C>GET</C> the <C>statusUrl</C> (that is{" "}
          <C>/v1/reports/&#123;id&#125;</C>) every 30 to 60 seconds and watch <C>status</C> and <C>progress</C>, or set a webhook
          and do nothing until it calls you.
        </li>
        <li>
          <strong className="text-foreground">Read the result</strong>: once <C>status</C> is <C>done</C>, the same <C>GET</C>{" "}
          returns <C>analysis</C> (risk score, signals, action plan) and <C>metrics</C>; add <C>?pages=true</C> for every
          page&apos;s verdict. <C>reportUrl</C> is the same report as a web page you can share with your client.{" "}
          <a href="#deep-example" className="text-accent underline">Full example response</a>.
        </li>
      </ol>
      <P>
        <C>POST /v1/reports</C> answers <C>202</C> at once with the report id. The report then runs on our servers, even if your
        connection closes. <C>maxPages</C> (10 to 2,500, default 500) sets how many pages are reviewed and the price: $12 up to 500,
        then $2 for each started block of 100 pages (600 pages: $14, 2,500 pages: $52). Either poll <C>GET /v1/reports/&#123;id&#125;</C> (every 30 s is plenty) until <C>status</C> is{" "}
        <C>done</C> or <C>failed</C>, or set a webhook. A failed report is credited back to your balance automatically. The same domain can be reported
        once per hour. <C>coverage</C> says how much of the site is covered: when the sitemap lists more URLs than <C>maxPages</C>,{" "}
        <C>coverage.complete</C> is <C>false</C> and <C>coverage.message</C> says so in plain words, ready to show to your user.
      </P>
      <Code label="curl">{`curl ${BASE}/reports \\
  -H "Authorization: Bearer $SPAMLYZE_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: order-1234" \\
  -d '{"url": "example.com", "maxPages": 500}'

curl "${BASE}/reports/REPORT_ID?pages=true" \\
  -H "Authorization: Bearer $SPAMLYZE_KEY"`}</Code>
      <P>
        Set a webhook with <C>PUT /v1/webhook</C> <C>&#123;&quot;url&quot;: &quot;https://…&quot;&#125;</C>. You receive{" "}
        <C>report.done</C>, <C>report.failed</C> and <C>report.updated</C> (Search Console added to a finished report) events, retried up to 6 times over about 9 hours until you answer 2xx. Check
        the <C>Spamlyze-Signature</C> header before trusting a payload, and deduplicate with the event <C>id</C>:
      </P>
      <Code label="Verify a webhook (Node)">{`import { createHmac, timingSafeEqual } from "node:crypto";

// rawBody: the request body as a string, before JSON.parse.
function verify(rawBody, header, secret /* whsec_… */) {
  const { t, v1 } = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false; // replay window
  const expected = createHmac("sha256", secret).update(\`\${t}.\${rawBody}\`).digest("hex");
  return timingSafeEqual(Buffer.from(expected), Buffer.from(v1));
}`}</Code>
      <Code label="Verify a webhook (Python)">{`import hmac, hashlib, time

def verify(raw_body: bytes, header: str, secret: str) -> bool:
    parts = dict(p.split("=", 1) for p in header.split(","))
    if abs(time.time() - int(parts["t"])) > 300:
        return False
    signed = f"{parts['t']}.".encode() + raw_body
    expected = hmac.new(secret.encode(), signed, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, parts["v1"])`}</Code>

      <H2 id="search-console">Search Console in Deep Reports</H2>
      <P>
        Public pages show how exposed a site is. Only its own traffic shows whether Google acted on it. With the owner&apos;s Search
        Console, the Deep Report adds 16 months of clicks, the impact of each spam and core update, and the pages that lost clicks:
        they are crawled and reviewed first, and the action plan starts with them. It is included in the $12.
      </P>
      <P>
        Every Deep Report comes with <C>searchConsole.connectUrl</C>. Send that link to the site owner: they sign in with the Google
        account that manages the site and allow read-only access. We import the data once, then revoke the access and keep no token.
        You never handle their Google credentials. Because we keep no access, the owner connects again for each new Deep Report
        (it takes a minute).
      </P>
      <p className="mt-3 rounded-xl border border-line bg-surface px-4 py-3 text-sm leading-6 text-muted">
        <strong className="text-foreground">Coming with the Monitoring plan:</strong> a lasting Search Console connection per site,
        which the owner can revoke at any time, so recurring reports and alerts use fresh traffic data without a new link each time.
      </p>
      <ul className="mt-4 list-disc space-y-2 pl-5 leading-7 text-muted">
        <li>
          <strong className="text-foreground">Wait for Search Console (recommended)</strong>: send{" "}
          <C>&quot;searchConsole&quot;: &quot;wait&quot;</C>. The report has the status <C>waiting_for_search_console</C> and starts as
          soon as the owner connects, built on their traffic from the start. Nothing is crawled or analyzed while it waits. After 72
          hours without a connection it runs without Search Console, or, with{" "}
          <C>&quot;onSearchConsoleTimeout&quot;: &quot;cancel&quot;</C>, it is cancelled and the $12 go back to your balance.
        </li>
        <li>
          <strong className="text-foreground">Start now</strong> (default): the report runs at once from public pages. If the owner
          connects later, the report is updated for free with their traffic and you receive <C>report.updated</C>.
        </li>
      </ul>
      <Code label="curl">{`curl ${BASE}/reports \\
  -H "Authorization: Bearer $SPAMLYZE_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "client-site.com", "searchConsole": "wait", "onSearchConsoleTimeout": "cancel"}'

# 202 → {
#   "id": "…", "status": "waiting_for_search_console",
#   "searchConsole": {
#     "connected": false,
#     "connectUrl": "${site.url}/api/gsc/connect?deep=…",
#     "waitUntil": "…", "onTimeout": "cancel"
#   }, …
# }`}</Code>
      <P>
        Once connected, <C>searchConsole</C> also gives the property, the update after which the site lost the most clicks (
        <C>worstUpdate</C>), how many pages lost clicks (<C>pagesThatLostClicks</C>) and, in <C>updates</C>, the site&apos;s
        figures around every spam and core update of the last 16 months, newest first.
      </P>
      <P>
        <C>trafficDrop</C> is the largest drop in daily clicks, with or without an update: when it started, its size, whether
        rankings, impressions or click-through rate fell, and the updates rolling out at that time. If the clicks are still
        missing, <C>analysis.trafficDiagnosis</C> lists the possible causes and how hard they look to win back. Both are
        estimates: show them as such, and never promise a recovery.
      </P>
      <ul className="mt-4 list-disc space-y-2 pl-5 leading-7 text-muted">
        <li>
          <strong className="text-foreground">Windows</strong>: the 28 days before the update starts, compared with the 28 days
          after its rollout ends (rollout days are left out). Search Console data lags 3 days: with under 14 days of data after
          the rollout, the update has <C>status</C> <C>too_recent</C>; one still rolling out is <C>rolling</C>. Their figures are{" "}
          <C>null</C>. A shorter after window is scaled to 28 days.
        </li>
        <li>
          <strong className="text-foreground">Figures</strong>: <C>clicks</C> and <C>impressions</C> (per 28 days, with{" "}
          <C>changePct</C>), <C>ctr</C> in percent (<C>2.57</C> is 2.57%, with <C>changePts</C> and <C>changePct</C>) and the
          average <C>position</C> weighted by impressions (a positive <C>change</C> means the site moved down).
        </li>
        <li>
          <strong className="text-foreground">Verdict</strong>: <C>hit</C> (clicks down 20% or more, beyond normal noise),{" "}
          <C>possible</C> (down 10% or more), <C>stable</C> or <C>gain</C>. <C>overlapsWith</C> lists other updates rolling out at
          the same time: a drop can&apos;t be pinned on one of them alone.
        </li>
        <li>
          <strong className="text-foreground">Losers</strong>: <C>topLosingPages</C> and <C>topLosingQueries</C>, up to 10 each,
          with clicks and position before and after. Search Console hides rare queries, so the query list is never complete.
        </li>
        <li>
          <strong className="text-foreground">Brand</strong>: <C>brand</C> follows searches for the site&apos;s own name, per
          update (<C>verdict</C> <C>lost</C> when they drop sharply or the site falls from the top 3) and week by week. A site
          that stops ranking for its own name after a spam update was likely hit as a whole.
        </li>
        <li>
          <strong className="text-foreground">Hacked content</strong>: <C>suspiciousQueries</C> lists gambling, pharma, adult or
          foreign-script searches that showed the site&apos;s pages over the last 90 days. On a site that isn&apos;t about these
          topics, they usually mean injected pages.
        </li>
        <li>
          <strong className="text-foreground">Index coverage</strong>: <C>indexCoverage</C> compares the sitemap with the pages
          Google showed over the last 90 days: sitemap pages with no impression at all, by section, and pages with impressions
          that aren&apos;t in the sitemap. Set when the analysis is done.
        </li>
        <li>
          <strong className="text-foreground">Domain history</strong>: <C>domainHistory</C> (top level of the report, with or
          without Search Console) is the homepage in the Internet Archive: first capture, years, gaps of several years and a
          few old titles. Quick Checks get a <C>domainHistory</C> verdict (<C>same_site</C>, <C>different_topic</C>,{" "}
          <C>lapsed</C>, <C>no_history</C>) with a one-line note.
        </li>
      </ul>
      <Example id="deep-example" label="Example response: GET /v1/reports/{id}?pages=true, done, with Search Console" value={deepReportExample} />

      <H2 id="monitoring">Monitoring sites (subscribers)</H2>
      <P>
        With a <Link href="/monitoring" className="text-accent underline">Monitoring subscription</Link>, your sites, their action plans and
        what we checked are in the API and the MCP server too, <strong className="text-foreground">included in the subscription</strong>: nothing is
        taken from the API balance. Sign in at <Link href="/account" className="text-accent underline">/account</Link> with the same Google account
        as your subscription and create a key: it sees that subscription, with the same rights as your dashboard.
      </P>
      <ul className="mt-3 list-disc space-y-2 pl-5 leading-7 text-muted">
        <li>
          <C>GET /v1/monitoring/sites</C>: your plan (sites included, room left, renewal) and each site with its risk score and how far its plan is.
        </li>
        <li>
          <C>GET /v1/monitoring/sites/{"{site}"}</C>: the action plan of the latest analysis. <C>{"{site}"}</C> is the site&apos;s id or its domain. Each
          action keeps the same <C>id</C> from one analysis to the next, with its steps, its pages and the problem found on each.
        </li>
        <li>
          <C>POST /v1/monitoring/sites/{"{site}"}/actions/{"{actionId}"}</C> with <C>{`{"status": "done"}`}</C> once the fix is live: we then reload
          its pages and check the fix (see <C>verification</C> on the plan). <C>not_applicable</C> needs a <C>reason</C>; <C>todo</C> clears it.
          Pages have the same, on <C>/pages</C>.
        </li>
        <li>
          <C>GET /v1/monitoring/sites/{"{site}"}/history?since=…</C>: full analyses and checks of the actions you marked done.
        </li>
        <li>
          <C>POST /v1/monitoring/sites</C>: add a site when your plan has room. A site can&apos;t be removed or swapped afterwards.
        </li>
      </ul>
      <Code label="Mark an action done">{`curl -X POST ${BASE}/monitoring/sites/example.com/actions/3f9c2a1b7d4e \
  -H "Authorization: Bearer $SPAMLYZE_KEY" -H "Content-Type: application/json" \
  -d '{"status": "done"}'`}</Code>
      <P>
        Each plan keeps its limits: 1 site, 3 sites, or 1 XL site of up to 2,500 pages. When a payment fails, sites stay readable while the card
        is retried, but no site can be added; when the subscription ends, its sites are paused and closed. At most 200 changes per site per day.
      </P>

      <H2 id="mcp">MCP server for AI agents</H2>
      <P>
        Spamlyze runs a hosted MCP server at <C>{site.url}/mcp</C> (Streamable HTTP). Add it to Claude, Cursor or any MCP client with
        your API key: the agent gets <C>quick_check</C>, <C>start_deep_report</C>, <C>get_deep_report</C> and{" "}
        <C>get_balance</C>, billed exactly like the API, plus six <a href="#monitoring" className="text-accent underline">Monitoring tools</a> included in the subscription. The paid ones are billed exactly like the API, and <C>start_deep_report</C> takes the same Search Console options. Agents are told to ask you before starting a paid Deep Report.
      </P>
      <Code label="Claude Code">{`claude mcp add --transport http spamlyze ${site.url}/mcp \\
  --header "Authorization: Bearer $SPAMLYZE_KEY"`}</Code>
      <Code label="Cursor, Claude Desktop and other clients (JSON config)">{`{
  "mcpServers": {
    "spamlyze": {
      "type": "http",
      "url": "${site.url}/mcp",
      "headers": { "Authorization": "Bearer spz_live_…" }
    }
  }
}`}</Code>
      <P>
        Clients that only speak stdio can use a bridge such as{" "}
        <C>npx mcp-remote {site.url}/mcp --header &quot;Authorization: Bearer spz_live_…&quot;</C>. Use a dedicated key for each agent. The
        daily spend cap of your account ($100 by default) also limits what a runaway agent can spend.
      </P>

      <H2 id="errors">Errors, limits and retries</H2>
      <P>
        Every error has the same shape: <C>&#123;&quot;error&quot;: &#123;&quot;code&quot;: &quot;…&quot;, &quot;message&quot;: &quot;…&quot;&#125;&#125;</C>.
        Branch on <C>code</C>, show <C>message</C>.
      </P>
      <div className="mt-4 overflow-x-auto rounded-xl border border-line">
        <table className="w-full text-sm">
          <tbody className="divide-y divide-line">
            {ERRORS.map(([status, codes, what]) => (
              <tr key={status}>
                <td className="px-4 py-2 font-mono text-xs font-semibold">{status}</td>
                <td className="px-4 py-2 font-mono text-xs">{codes}</td>
                <td className="px-4 py-2 text-muted">{what}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="mt-4 list-disc space-y-2 pl-5 leading-7 text-muted">
        <li>60 requests per minute per key. 3 Quick Checks and 3 Deep Reports running at the same time per account.</li>
        <li>A daily spend cap per account, $100 by default. Write to us to change it.</li>
        <li>
          Send an <C>Idempotency-Key</C> header on POST requests. If a request times out, retry with the same key and the same body:
          you get the first answer back, never a second charge. Keys are kept 24 hours.
        </li>
        <li>On 429 and 503, wait for the number of seconds in <C>Retry-After</C> before retrying.</li>
      </ul>

      <H2 id="billing">Credits and billing</H2>
      <P>
        Add credits by card on your <Link href="/account" className="text-accent underline">account page</Link>: $15, $50, $200 (+$20 free)
        or $500 (+$100 free). Your first key comes with $1 of free credit to try a few Quick Checks. You can turn on automatic top-up when the balance runs low, and see every movement with{" "}
        <C>GET /v1/ledger</C>. We email you when your balance gets low. See the{" "}
        <Link href="/terms#api" className="text-accent underline">API terms</Link>.
      </P>
      <P>
        Questions or a bigger volume: <a href={`mailto:${site.contactEmail}`} className="text-accent underline">{site.contactEmail}</a>.
      </P>
    </main>
  );
}
