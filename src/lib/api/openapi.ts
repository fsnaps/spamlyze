import { site } from "@/lib/site";
import { deepReportExample, quickCheckExample } from "./examples";

// OpenAPI 3.1 description of the public API, served at /openapi.json and used by /docs/api.
// Keep it in step with src/app/api/v1: scripts/test-api-docs.mts checks that every path here has a route.

const money = { type: "object", properties: { cents: { type: "integer" }, currency: { type: "string", const: "usd" } }, required: ["cents", "currency"] };
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: unknown, description: string, example?: unknown) => ({
  description,
  content: { "application/json": { schema, ...(example ? { example } : {}) } },
});
const err = (description: string) => json(ref("Error"), description);
const hit = { type: "string", enum: ["yes", "no", "unsure"], description: "Optional: did the site lose Google traffic after a spam update?" };
const idempotencyKey = {
  name: "Idempotency-Key",
  in: "header",
  required: false,
  description: "Any unique string (max 255 chars). A retry with the same key and body returns the first response without charging again, for 24 h.",
  schema: { type: "string", maxLength: 255 },
};
const common = {
  "401": err("Missing, invalid or revoked API key"),
  "429": err("rate_limited (60 requests per minute per key) or daily_cap_reached. See the Retry-After header."),
  "503": err("api_not_open, budget_exhausted, busy or unavailable: retry later (Retry-After when known)."),
};

export const openApiSpec = {
  openapi: "3.1.0",
  info: {
    title: "Spamlyze API",
    version: "1.0.0",
    description:
      "Check websites against Google's spam policies. Requests are paid from a prepaid balance in US dollars. " +
      `Get a key at ${site.url}/account. Full guide: ${site.url}/docs/api`,
    contact: { email: site.contactEmail },
    termsOfService: `${site.url}/terms#api`,
  },
  servers: [{ url: `${site.url}/v1` }],
  security: [{ bearer: [] }],
  paths: {
    "/account": {
      get: {
        operationId: "getAccount",
        summary: "Balance, daily cap and prices",
        description: "Free.",
        responses: { "200": json(ref("Account"), "The account of this key"), ...common },
      },
    },
    "/checks": {
      post: {
        operationId: "createQuickCheck",
        summary: "Run a Quick Check ($0.15)",
        description:
          "Estimates spam risk from a sample of about 15 pages. Takes 30 to 45 s and answers when done. The same domain within 24 h is served from cache (still charged). " +
          "Read coverage.scoreScope: on a large site the score only describes the pages checked. Credited back to your balance automatically when no analysis comes out.",
        parameters: [idempotencyKey],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { type: "object", properties: { url: { type: "string", example: "example.com" }, hitBySpamUpdate: hit }, required: ["url"] },
            },
          },
        },
        responses: {
          "201": json(ref("QuickCheck"), "The Quick Check, with what was charged and the new balance", quickCheckExample),
          "400": err("invalid_body, invalid_url or invalid_hit_by_spam_update (not charged)"),
          "402": err("insufficient_credits (not charged)"),
          "422": err("robots_blocked or analysis_failed (not charged), or idempotency_key_reused"),
          "409": err("idempotency_in_progress"),
          ...common,
          "429": err("too_many_concurrent (3 Quick Checks at once per account), rate_limited or daily_cap_reached. See the Retry-After header."),
        },
      },
    },
    "/checks/{id}": {
      get: {
        operationId: "getQuickCheck",
        summary: "Read a Quick Check you ran",
        description: "Free.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { "200": json(ref("QuickCheck"), "The Quick Check"), "404": err("not_found"), ...common },
      },
    },
    "/reports": {
      post: {
        operationId: "createDeepReport",
        summary: "Start a Deep Report ($12), with the site's Search Console data",
        description:
          "Judges every page of the site (up to maxPages, max 2,500) and writes an action plan. Price: $12 up to 500 pages, then $2 per started 100 pages (2,500 pages: $52). With the owner's Google Search Console, it also uses real clicks: " +
          "whether each Google update cut traffic, and which pages lost clicks (reviewed first, at the top of the plan). " +
          "The response has searchConsole.connectUrl: send it to the site owner. " +
          'With searchConsole "wait", the report starts only once Search Console is connected, for up to 72 h; then it runs without it ("run", default) ' +
          'or is cancelled and the $12 go back to your balance ("cancel"). Nothing runs, and nothing is spent on analysis, while it waits. ' +
          "Without it, the report starts at once and connecting later updates it for free (event report.updated). " +
          "Answers 202 at once; the report takes 5 to 30 minutes once started. Poll GET /reports/{id} or set a webhook. Credited back if it fails. One report per domain per hour.",
        parameters: [idempotencyKey],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  url: { type: "string", example: "example.com" },
                  maxPages: { type: "integer", minimum: 10, maximum: 2500, default: 500 },
                  searchConsole: { type: "string", enum: ["wait"], description: "Wait for the owner to connect Search Console before starting." },
                  onSearchConsoleTimeout: { type: "string", enum: ["run", "cancel"], default: "run", description: 'With searchConsole "wait": after 72 h without Search Console.' },
                  hitBySpamUpdate: hit,
                },
                required: ["url"],
              },
            },
          },
        },
        responses: {
          "202": { ...json(ref("DeepReport"), "Started. The Location header points at the report."), headers: { Location: { schema: { type: "string" } } } },
          "400": err("invalid_body, invalid_url, invalid_max_pages, invalid_search_console or invalid_hit_by_spam_update (not charged)"),
          "402": err("insufficient_credits (not charged)"),
          "409": err("idempotency_in_progress"),
          "422": err("site_unreachable, robots_blocked or bot_challenge (not charged), or idempotency_key_reused"),
          "429": err("domain_cooldown, too_many_running, too_many_waiting, rate_limited or daily_cap_reached (not charged)"),
          "401": common["401"],
          "503": common["503"],
        },
      },
    },
    "/reports/{id}": {
      get: {
        operationId: "getDeepReport",
        summary: "Progress, then results of a Deep Report",
        description: "Free. analysis and metrics appear once status is done; add pages=true for the verdict of every page.",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
          { name: "pages", in: "query", required: false, schema: { type: "boolean" } },
        ],
        responses: {
          "200": json(ref("DeepReport"), "The report (example: done, Search Console connected, pages=true)", deepReportExample),
          "404": err("not_found"),
          ...common,
        },
      },
    },
    "/monitoring/sites": {
      get: {
        operationId: "listMonitoredSites",
        tags: ["Monitoring"],
        summary: "Monitoring: your subscription and its sites",
        description:
          "Included in the Monitoring subscription of the email of this key's account (sign in with the same Google account at /account and /monitoring): never charged to the balance. " +
          "Lists the plan (sites included, room left, renewal or end date, a notice when a payment failed) and each site with its risk score, how many actions are to do, done or verified, and the last checks. Paused sites are listed but closed.",
        responses: {
          "200": json(ref("MonitoringOverview"), "The subscription and its sites"),
          "403": err("no_monitoring_subscription or monitoring_ended"),
          "404": err("not_found (Monitoring is not open)"),
          ...common,
        },
      },
      post: {
        operationId: "addMonitoredSite",
        tags: ["Monitoring"],
        summary: "Monitoring: add a site to your plan",
        description:
          "Uses one of the plan's places (1 site, 3 sites, or 1 XL site), exactly like the dashboard: a site can't be removed or swapped afterwards. Its first full analysis is included (or your Deep Report of it from the last 30 days is reused) and takes 5 to 30 minutes. " +
          "Adding a site already followed returns it. Refused while a payment is failing.",
        requestBody: {
          required: true,
          content: { "application/json": { schema: { type: "object", properties: { url: { type: "string", example: "example.com" } }, required: ["url"] } } },
        },
        responses: {
          "201": json(ref("MonitoringSite"), "The site"),
          "400": err("invalid_body or url_required"),
          "403": err("no_monitoring_subscription or monitoring_ended"),
          "409": err("cannot_add_site: the plan is full, the site can't be read, a payment failed, or too many attempts today"),
          ...common,
        },
      },
    },
    "/monitoring/sites/{site}": {
      get: {
        operationId: "getActionPlan",
        tags: ["Monitoring"],
        summary: "Monitoring: a site's action plan, marks and verifications",
        description:
          "The prioritised action plan of the site's latest analysis. Each action has a stable id (kept from one analysis to the next), its steps, its pages with the problem found on each, " +
          "the owner's status (todo, done, not_applicable) and, once done, Spamlyze's verification of the fix. Up to 10 pages per action and 500 in all: ask for one action, or pages=all. " +
          "While the first analysis runs, actions is empty and progress shows how far it is. Free.",
        parameters: [
          { name: "site", in: "path", required: true, description: "The site's id or domain (example.com).", schema: { type: "string" } },
          { name: "action", in: "query", required: false, description: "Only this action, with all its pages.", schema: { type: "string" } },
          { name: "pages", in: "query", required: false, description: "all: every page instead of the first 10 per action.", schema: { type: "string", enum: ["all"] } },
        ],
        responses: {
          "200": json(ref("ActionPlan"), "The plan"),
          "403": err("no_monitoring_subscription or monitoring_ended"),
          "404": err("site_not_found or action_not_found"),
          "409": err("site_paused"),
          ...common,
        },
      },
    },
    "/monitoring/sites/{site}/actions/{actionId}": {
      post: {
        operationId: "markAction",
        tags: ["Monitoring"],
        summary: "Monitoring: mark an action done, not applicable, or to do",
        description:
          '"done" once the fix is live: Spamlyze then reloads the action\'s pages and checks the fix (read verification later on the plan). "not_applicable" needs a reason, kept with the action and read by the next analysis. "todo" clears the mark. ' +
          "The dashboard shows the same marks. At most 200 changes per site per day. Returns the action as the plan now shows it.",
        parameters: [
          { name: "site", in: "path", required: true, schema: { type: "string" } },
          { name: "actionId", in: "path", required: true, schema: { type: "string" } },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { type: "object", properties: { status: { type: "string", enum: ["done", "not_applicable", "todo"] }, reason: { type: "string", maxLength: 300 } }, required: ["status"] },
            },
          },
        },
        responses: {
          "200": json(ref("ActionPlan"), "The plan, with only this action"),
          "400": err("invalid_body, action_required, invalid_status, invalid_reason or reason_required"),
          "404": err("site_not_found or action_not_found"),
          "409": err("site_paused"),
          ...common,
          "429": err("too_many_changes (per site per day) or rate_limited"),
        },
      },
    },
    "/monitoring/sites/{site}/pages": {
      post: {
        operationId: "markPage",
        tags: ["Monitoring"],
        summary: "Monitoring: mark one flagged page",
        description: '"done" once fixed, "not_applicable" when it is fine as it is (it is then left out of the checks), "todo" to clear. Use the url exactly as the plan lists it.',
        parameters: [{ name: "site", in: "path", required: true, schema: { type: "string" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: { url: { type: "string" }, status: { type: "string", enum: ["done", "not_applicable", "todo"] }, reason: { type: "string", maxLength: 300 } },
                required: ["url", "status"],
              },
            },
          },
        },
        responses: {
          "200": json({ type: "object", properties: { object: { const: "page_mark" }, site: { type: "string" }, url: { type: "string" }, status: { type: "string" }, reason: { type: "string" } } }, "Saved"),
          "400": err("invalid_body, url_required, invalid_status or invalid_reason"),
          "404": err("site_not_found or page_not_found"),
          "409": err("site_paused"),
          ...common,
          "429": err("too_many_changes (per site per day) or rate_limited"),
        },
      },
    },
    "/monitoring/sites/{site}/history": {
      get: {
        operationId: "getMonitoringHistory",
        tags: ["Monitoring"],
        summary: "Monitoring: what was checked on a site",
        description: "Full analyses (risk score before and after) and checks of the actions marked done, newest first. Use since to get only what is new. Free.",
        parameters: [
          { name: "site", in: "path", required: true, schema: { type: "string" } },
          { name: "since", in: "query", required: false, schema: { type: "string", format: "date-time" } },
          { name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 20 } },
        ],
        responses: {
          "200": json(ref("MonitoringHistory"), "The entries"),
          "400": err("invalid_since"),
          "404": err("site_not_found"),
          "409": err("site_paused"),
          ...common,
        },
      },
    },
    "/ledger": {
      get: {
        operationId: "listLedger",
        summary: "Credit movements, newest first",
        description: "Free.",
        parameters: [{ name: "limit", in: "query", required: false, schema: { type: "integer", default: 50, maximum: 200 } }],
        responses: {
          "200": json({ type: "object", properties: { data: { type: "array", items: ref("LedgerEntry") } } }, "Ledger entries"),
          ...common,
        },
      },
    },
    "/webhook": {
      get: {
        operationId: "getWebhook",
        summary: "Webhook URL, signing secret and recent deliveries",
        responses: { "200": json(ref("Webhook"), "The webhook"), ...common },
      },
      put: {
        operationId: "setWebhook",
        summary: "Set the URL that receives report events",
        requestBody: {
          required: true,
          content: { "application/json": { schema: { type: "object", properties: { url: { type: "string", format: "uri" } }, required: ["url"] } } },
        },
        responses: { "200": json(ref("Webhook"), "Saved. The secret stays the same when only the URL changes."), "400": err("invalid_webhook_url"), ...common },
      },
      delete: {
        operationId: "deleteWebhook",
        summary: "Stop sending events and forget the secret",
        responses: { "200": json({ type: "object" }, "Removed"), ...common },
      },
    },
  },
  webhooks: {
    reportEvent: {
      post: {
        summary: "report.done, report.failed or report.updated (Search Console added to a finished report)",
        description:
          "Sent to your webhook URL. Verify the Spamlyze-Signature header (t=<unix>,v1=<hex>): HMAC-SHA256 of `${t}.${rawBody}` with your whsec_ secret. " +
          "Retried up to 6 times over about 9 hours until you answer 2xx. Deduplicate with the event id.",
        requestBody: { content: { "application/json": { schema: ref("Event") } } },
        responses: { "200": { description: "Received" } },
      },
    },
  },
  components: {
    securitySchemes: { bearer: { type: "http", scheme: "bearer", description: "Your API key: spz_live_…" } },
    schemas: {
      Error: {
        type: "object",
        properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } }, required: ["code", "message"] } },
        required: ["error"],
      },
      Account: {
        type: "object",
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          email: { type: "string" },
          balance: money,
          dailySpendCap: money,
          spentToday: money,
          prices: { type: "object", properties: { quickCheck: money, deepReport: money, deepReportPer100ExtraPages: money } },
          key: { type: "object", properties: { name: { type: "string" }, hint: { type: "string" } } },
        },
      },
      Signal: {
        type: "object",
        properties: {
          id: { type: "string", example: "scaled_content" },
          level: { type: "string", enum: ["low", "moderate", "high"] },
          score: { type: "integer", minimum: 0, maximum: 100 },
          finding: { type: "string" },
          exampleUrls: { type: "array", items: { type: "string" } },
        },
      },
      QuickCheck: {
        type: "object",
        properties: {
          id: { type: "string" },
          object: { type: "string", const: "quick_check" },
          domain: { type: "string" },
          url: { type: "string" },
          createdAt: { type: ["string", "null"], format: "date-time" },
          pagesAnalyzed: { type: "integer" },
          riskScore: { type: ["integer", "null"], minimum: 0, maximum: 100 },
          riskLevel: { type: ["string", "null"], enum: ["low", "moderate", "high", null] },
          summary: { type: ["string", "null"] },
          headline: { type: ["string", "null"], description: "Set when the score is only a sample: show it instead of the bare score." },
          note: { type: "string", description: "Same as coverage.message." },
          coverage: {
            type: "object",
            properties: {
              pagesChecked: { type: "integer" },
              knownPages: { type: ["integer", "null"] },
              pagesNotChecked: { type: ["integer", "null"] },
              percent: { type: ["number", "null"] },
              complete: { type: "boolean" },
              percentLabel: { type: ["string", "null"], description: "The share as text, e.g. \"0.4%\" (percent is rounded to a whole number, at least 1)." },
              scoreScope: { type: "string", enum: ["whole_site", "sample"] },
              confidence: {
                type: "string",
                enum: ["whole", "sample", "low", "none"],
                description:
                  "whole: every page checked. sample: up to 150 pages or size unknown. low: 151-500 pages, the sample score may be wrong for the rest. none: over 500 pages, too little checked to rate the site.",
              },
              conclusive: { type: "boolean", description: "False when confidence is none: don't present riskScore as a verdict on the site." },
              message: { type: "string" },
            },
          },
          signals: { type: "array", items: ref("Signal") },
          topIssues: { type: "array", items: { type: "object", properties: { title: { type: "string" }, why: { type: "string" }, fix: { type: "string" }, exampleUrls: { type: "array", items: { type: "string" } } } } },
          domainHistory: {
            type: ["object", "null"],
            description:
              "The domain's past in the Internet Archive against today's homepage: verdict same_site, different_topic, lapsed (years with no capture, then a different site) or no_history, and a one-sentence note. Null for checks run before 2026-12-29.",
            properties: { verdict: { type: "string", enum: ["same_site", "different_topic", "lapsed", "no_history"] }, note: { type: "string" } },
          },
          metrics: { type: "object" },
          reportUrl: { type: "string" },
          cached: { type: "boolean" },
          hitBySpamUpdate: { type: ["string", "null"] },
          charged: money,
          balance: money,
        },
      },
      DeepReport: {
        type: "object",
        properties: {
          id: { type: "string" },
          object: { type: "string", const: "deep_report" },
          domain: { type: "string" },
          url: { type: "string" },
          status: { type: "string", enum: ["waiting_for_search_console", "running", "done", "failed"] },
          phase: { type: "string" },
          createdAt: { type: ["string", "null"], format: "date-time" },
          finishedAt: { type: ["string", "null"], format: "date-time" },
          progress: { type: "object", properties: { pagesPlanned: { type: "integer" }, pagesCrawled: { type: "integer" }, pagesAnalyzed: { type: "integer" } } },
          maxPages: { type: "integer" },
          coverage: {
            type: "object",
            description: "How much of the site the report covers. complete is false when the sitemap lists more URLs than maxPages; show message to the user.",
            properties: {
              sitemapPages: { type: ["integer", "null"] },
              maxPages: { type: "integer" },
              pagesAnalyzed: { type: ["integer", "null"] },
              complete: { type: ["boolean", "null"] },
              message: { type: "string" },
            },
          },
          error: { type: ["string", "null"] },
          refunded: { type: "boolean" },
          hitBySpamUpdate: { type: ["string", "null"] },
          searchConsole: {
            type: "object",
            properties: {
              connected: { type: "boolean" },
              connectUrl: { type: ["string", "null"], description: "Link for the site owner (read-only Google access, one-time import). Null once connected." },
              waitUntil: { type: ["string", "null"], format: "date-time" },
              onTimeout: { type: ["string", "null"], enum: ["run", "cancel", null] },
              property: { type: ["string", "null"] },
              importedAt: { type: ["string", "null"] },
              worstUpdate: { type: ["string", "null"], description: "The Google update after which the site lost the most clicks." },
              pagesThatLostClicks: { type: ["integer", "null"] },
              trafficDrop: {
                oneOf: [ref("TrafficDrop"), { type: "null" }],
                description: "The largest drop in the site's daily clicks, found without looking at the update dates. Null when Search Console is not connected or there is too little data.",
              },
              updates: {
                type: ["array", "null"],
                description:
                  "Every spam and core update of the last 16 months, newest first: clicks, impressions, CTR and position in the 28 days before it starts and the 28 days after its rollout ends, and the pages and queries that lost the most clicks. Null when Search Console is not connected.",
                items: ref("UpdateMetrics"),
              },
              brand: {
                type: ["object", "null"],
                description:
                  "Searches for the site's own name (term, matched with optional spaces, dots or hyphens): shareOfClicks over the last 90 days, weekly (26 weeks), per update (clicks per day before and after, position, verdict lost, stable or too_small), lastMonth against the 28 days before, and topQueries. A site that stops ranking for its own name after a spam update was likely hit site-wide. Null when not connected or the name is under 4 characters.",
              },
              suspiciousQueries: {
                type: ["object", "null"],
                description:
                  "Gambling, pharma, adult or foreign-script searches that showed the site's pages over the last 90 days: queries, pages, impressions, shareOfImpressions and the top 30 rows (query, url, clicks, impressions). On a site that isn't about these topics, the usual trace of hacked or injected content. Null when not connected.",
              },
              notShownInspected: {
                type: ["object", "null"],
                description:
                  "Google's own index status (URL Inspection API) for up to 40 sitemap pages with no impression, read when Search Console is connected: inspected, and states (coverageState such as \"Crawled - currently not indexed\", pages, up to 3 examples). Null when not connected or nothing could be inspected.",
              },
              indexCoverage: {
                type: ["object", "null"],
                description:
                  "Sitemap against the pages Google showed over the last 90 days: sitemapPages, withoutImpressions (and its share, by section, with examples), outsideSitemap (pages with impressions missing from the sitemap, top 15 and by section; null when the sitemap was too large to read whole). approximate: true when the site had over 10,000 pages with impressions. Set when the analysis is done; null without Search Console or a sitemap.",
              },
            },
          },
          domainHistory: {
            type: ["object", "null"],
            description:
              "The homepage in the Internet Archive (read when the report starts): firstSeen, years with a capture, gaps of 2+ years with none (the domain may have lapsed), and snapshots (year, title, description, h1, lang, excerpt). Feeds the expired domain signal. Null when the archive had nothing or didn't answer.",
          },
          publishingPace: {
            type: ["object", "null"],
            description:
              "From the sitemap's lastmod dates: dated and counted URLs, sameDate (true when the CMS stamps every URL with one date: then the rest means nothing), monthly (24 months), burst (the 30 days with the most URLs: pages, share, usualPer30Days in the year before, sections, examplePaths) and last90Days. Null when the sitemap gives under 20 dates.",
          },
          statusUrl: { type: "string", description: "GET it with your key for progress, then the results (free)." },
          reportUrl: { type: "string", description: "The report as a web page, to share with your client." },
          analysis: { type: ["object", "null"], description: "Risk score, signals and the action plan (status done only). Each action has an id that stays the same when the report is updated. trafficDiagnosis is there when Search Console shows a drop that is still there: causes (cause, likelihood likely or possible, evidence, check) and outlook (encouraging, uncertain or difficult, with outlookWhy). It is an estimate: always say so, never present it as a certainty or a promise of recovery." },
          metrics: { type: ["object", "null"] },
          pages: { type: "array", items: { type: "object", properties: { url: { type: "string" }, title: { type: "string" }, words: { type: "integer" }, verdict: { type: ["object", "null"] } } } },
          charged: money,
          balance: money,
        },
      },
      UpdateWindow: {
        type: "object",
        properties: { from: { type: "string", format: "date" }, to: { type: "string", format: "date" } },
      },
      LosingRow: {
        type: "object",
        description: "Clicks per 28 days in each window. changePct in percent. Position: average in Google results (lower is better), null when absent.",
        properties: {
          url: { type: "string", description: "In topLosingPages." },
          query: { type: "string", description: "In topLosingQueries. Search Console hides rare queries." },
          clicksBefore: { type: "integer" },
          clicksAfter: { type: "integer" },
          changePct: { type: ["number", "null"] },
          positionBefore: { type: ["number", "null"] },
          positionAfter: { type: ["number", "null"] },
        },
      },
      TrafficLevel: {
        type: "object",
        description: "Daily averages over a window.",
        properties: {
          from: { type: "string", format: "date" },
          to: { type: "string", format: "date" },
          clicksPerDay: { type: "number" },
          impressionsPerDay: { type: "number" },
          ctrPct: { type: ["number", "null"] },
          position: { type: ["number", "null"], description: "Average position, weighted by impressions (lower is better)." },
        },
      },
      TrafficDrop: {
        type: "object",
        description:
          "Lines up dates and averages: it does not prove a cause. kind none has no other field; slow_decline has clicksChangePct, before (the best 28 days) and lastFourWeeks.",
        properties: {
          kind: { type: "string", enum: ["drop", "slow_decline", "none"] },
          start: { type: "string", format: "date", description: "Estimated first day of the drop, within a few days." },
          startIsApproximate: { type: "boolean", description: "True when the fall is spread over several weeks." },
          strength: { type: "string", enum: ["clear", "possible"], description: "possible: close to the site's usual swings, could be noise." },
          clicksChangePct: { type: "integer" },
          whatFell: { type: "string", enum: ["rankings", "impressions", "click_through_rate", "mixed"] },
          before: ref("TrafficLevel"),
          after: ref("TrafficLevel"),
          lastFourWeeks: { oneOf: [ref("TrafficLevel"), { type: "null" }], description: "Null when the drop is too recent." },
          lastFourWeeksChangePct: { type: ["integer", "null"], description: "The last 28 days against the level before the drop." },
          stillDown: { type: "boolean" },
          updatesAtThatTime: { type: "array", items: { type: "string" }, description: "Spam and core updates rolling out when the drop started. Empty: none. Several: they can't be told apart." },
          sameWeeksLastYearChangePct: { type: ["integer", "null"] },
          vsSameWeeksLastYear: {
            type: ["object", "null"],
            description: "Clicks against the same weeks a year earlier, which takes the season out. Null without a year of data before the drop.",
            properties: { beforeDropPct: { type: "integer" }, nowPct: { type: "integer" } },
          },
          looksSeasonal: { type: "boolean", description: "Last year's fall at the same time explains most of this one." },
          nearbyUpdate: {
            type: ["object", "null"],
            description: "When updatesAtThatTime is empty: an update that ended up to 14 days before the drop, or started up to 7 days after it.",
            properties: { name: { type: "string" }, endedDaysBefore: { type: "integer" }, startedDaysAfter: { type: "integer" } },
          },
          keptFallingDuring: {
            type: ["array", "null"],
            items: { type: "string" },
            description: "Clicks fell much further after the drop: the updates that rolled out since. Null when they didn't.",
          },
          shortHistory: { type: "boolean", description: "Under 56 days of data: one week on each side is compared, and only a loss of half the clicks or more is reported." },
          impressionsUnreliable: { type: "boolean", description: "The windows overlap mid-September 2025, when Google changed how results load: trust the clicks only." },
          pagesThatLostClicks: { type: ["integer", "null"] },
          topLosingPages: { type: "array", items: ref("LosingRow"), description: "Deep Reports only." },
          topLosingQueries: { type: "array", items: ref("LosingRow"), description: "Deep Reports only." },
        },
      },
      UpdateMetrics: {
        type: "object",
        description:
          "One Google update compared with the site's own Search Console data. Search Console data lags 3 days; with under 14 days of data after the rollout the update is too_recent. A shorter after window is scaled to 28 days.",
        properties: {
          name: { type: "string", example: "September 2026 spam update" },
          kind: { type: "string", enum: ["spam", "core"] },
          start: { type: "string", format: "date" },
          end: { type: ["string", "null"], format: "date" },
          status: { type: "string", enum: ["measured", "rolling", "too_recent"], description: "Figures below are null unless measured." },
          windows: {
            type: "object",
            properties: {
              before: ref("UpdateWindow"),
              after: { oneOf: [ref("UpdateWindow"), { type: "null" }] },
            },
          },
          clicks: {
            type: ["object", "null"],
            description: "Per 28 days. changePct in percent.",
            properties: { before: { type: "integer" }, after: { type: "integer" }, changePct: { type: ["number", "null"] } },
          },
          impressions: {
            type: ["object", "null"],
            properties: { before: { type: "integer" }, after: { type: "integer" }, changePct: { type: ["number", "null"] } },
          },
          ctr: {
            type: ["object", "null"],
            description: "In percent (2.57 = 2.57%). changePts: difference in points; changePct: relative change.",
            properties: {
              before: { type: ["number", "null"] },
              after: { type: ["number", "null"] },
              changePts: { type: ["number", "null"] },
              changePct: { type: ["number", "null"] },
            },
          },
          position: {
            type: ["object", "null"],
            description: "Average position weighted by impressions. A positive change means the site moved down.",
            properties: { before: { type: ["number", "null"] }, after: { type: ["number", "null"] }, change: { type: ["number", "null"] } },
          },
          verdict: {
            type: ["string", "null"],
            enum: ["hit", "possible", "stable", "gain", null],
            description: "hit: clicks down 20% or more and beyond normal noise; possible: down 10% or more.",
          },
          overlapsWith: { type: "array", items: { type: "string" }, description: "Other updates rolling out within 7 days: a drop can't be pinned on this one alone." },
          topLosingPages: { type: "array", items: ref("LosingRow"), description: "Up to 10." },
          topLosingQueries: { type: "array", items: ref("LosingRow"), description: "Up to 10." },
        },
      },
      MonitoringSubscription: {
        type: "object",
        properties: {
          plan: { type: "string", enum: ["solo", "trio", "xl"] },
          planName: { type: "string" },
          status: { type: "string", description: "active, trialing or past_due (payment being retried)." },
          sites: { type: "object", properties: { included: { type: "integer" }, active: { type: "integer" }, roomLeft: { type: "integer" } } },
          pagesPerSite: { type: "integer" },
          renewsAt: { type: ["string", "null"], format: "date-time" },
          endsAt: { type: ["string", "null"], format: "date-time", description: "Set when the subscription is cancelled: the sites are paused then." },
          notice: { type: ["string", "null"] },
          manageUrl: { type: "string" },
        },
      },
      MonitoredSiteSummary: {
        type: "object",
        properties: {
          id: { type: "string" },
          domain: { type: "string" },
          status: { type: "string", enum: ["active", "paused"] },
          pausedReason: { type: ["string", "null"], enum: ["subscription_ended", "plan_limit", null] },
          maxPages: { type: "integer" },
          analysis: { type: ["object", "null"], properties: { status: { type: "string" }, reportId: { type: ["string", "null"] }, finishedAt: { type: ["string", "null"] } } },
          riskScore: { type: ["integer", "null"] },
          riskLevel: { type: ["string", "null"], enum: ["low", "moderate", "high", null] },
          actions: {
            type: ["object", "null"],
            properties: { total: { type: "integer" }, todo: { type: "integer" }, done: { type: "integer" }, verified: { type: "integer" }, notApplicable: { type: "integer" } },
          },
          lastCheckAt: { type: ["string", "null"], format: "date-time" },
          lastFullCheckAt: { type: ["string", "null"], format: "date-time" },
          dashboardUrl: { type: "string" },
        },
      },
      MonitoringOverview: {
        type: "object",
        properties: {
          object: { const: "monitoring" },
          subscription: ref("MonitoringSubscription"),
          sites: { type: "array", items: ref("MonitoredSiteSummary") },
          next: { type: "string", description: "A hint for an AI agent: what to do next." },
        },
      },
      MonitoringSite: {
        type: "object",
        properties: { object: { const: "monitoring_site" }, site: ref("MonitoredSiteSummary"), next: { type: "string" } },
      },
      PlanPage: {
        type: "object",
        properties: {
          url: { type: "string" },
          quality: { type: "string", enum: ["weak", "spammy", "ok", "good"] },
          problem: { type: "string" },
          signals: { type: "array", items: { type: "string" } },
          clicks: { type: "object", properties: { before: { type: "integer" }, after: { type: "integer" } }, description: "Search Console clicks per 28 days around the worst update, when known." },
          status: { type: "string", enum: ["todo", "done", "not_applicable"] },
          reason: { type: "string" },
        },
      },
      PlanAction: {
        type: "object",
        properties: {
          id: { type: "string", description: "Stable from one analysis of the site to the next." },
          title: { type: "string" },
          priority: { type: "string", enum: ["now", "next", "later"] },
          effort: { type: "string", enum: ["low", "medium", "high"] },
          why: { type: "string" },
          steps: { type: "array", items: { type: "string" } },
          affectedPattern: { type: ["string", "null"] },
          status: { type: "string", enum: ["todo", "done", "not_applicable"] },
          reason: { type: "string" },
          foundAgainAfterDone: { type: "boolean", description: "Marked done, but the latest full analysis still finds it." },
          verification: {
            type: ["object", "null"],
            properties: {
              state: { type: "string", enum: ["queued", "verified", "partial", "still_there", "no_page"] },
              label: { type: "string" },
              detail: { type: "string" },
            },
          },
          pagesTotal: { type: "integer" },
          pages: { type: "array", items: ref("PlanPage") },
        },
      },
      ActionPlan: {
        type: "object",
        properties: {
          object: { const: "monitoring_site" },
          site: ref("MonitoredSiteSummary"),
          subscription: ref("MonitoringSubscription"),
          report: {
            type: "object",
            properties: {
              id: { type: "string" },
              url: { type: "string" },
              finishedAt: { type: ["string", "null"] },
              pagesAnalyzed: { type: ["integer", "null"] },
              summary: { type: "string" },
              clicksMeasuredAround: { type: ["string", "null"], description: "The Google update the pages' clicks are measured around, or the drop itself (\"drop that started around July 20, 2026\") when it started outside any update." },
            },
          },
          otherSpamTraces: {
            type: "array",
            description:
              "What the latest analysis found beyond the pages: searches for the site's own name, signs of hacked content, sitemap pages Google doesn't show, publishing pace, the domain's past. Only the ones it had data for; the first three need Search Console. Details are on the report page (report.url).",
            items: {
              type: "object",
              properties: {
                id: { type: "string", enum: ["brand", "hacked", "not_shown", "pace", "past"] },
                title: { type: "string" },
                warning: { type: "boolean" },
                text: { type: "string" },
              },
            },
          },
          searchConsole: {
            type: "object",
            description: "When Search Console was last read. The owner connects or refreshes it from the dashboard (site.dashboardUrl).",
            properties: { connected: { type: "boolean" }, importedAt: { type: ["string", "null"], format: "date-time" }, trafficDrop: { oneOf: [ref("TrafficDrop"), { type: "null" }] } },
          },
          trafficDiagnosis: {
            type: ["object", "null"],
            description: "When clicks fell and are still down: possible causes (cause, likelihood, evidence, check) and outlook (encouraging, uncertain, difficult, with outlookWhy). An estimate, never a certainty or a promise of recovery.",
          },
          progress: { type: ["object", "null"], description: "While the first analysis runs, or while the plan is updated with new Search Console data." },
          actions: { type: "array", items: ref("PlanAction") },
          pagesToReview: { type: "array", items: ref("PlanPage"), description: "Flagged pages no action covers." },
          pagesToReviewTotal: { type: "integer" },
          truncated: { type: "boolean" },
          next: { type: "string" },
        },
      },
      MonitoringHistory: {
        type: "object",
        properties: {
          object: { const: "monitoring_history" },
          site: { type: "string" },
          entries: {
            type: "array",
            items: {
              type: "object",
              properties: {
                type: { type: "string", enum: ["full_analysis", "action_check"] },
                at: { type: "string", format: "date-time" },
                reportId: { type: "string" },
                reportUrl: { type: "string" },
                running: { type: "boolean" },
                unchanged: { type: "boolean" },
                first: { type: "boolean" },
                riskScore: { type: ["integer", "null"] },
                riskLevel: { type: ["string", "null"] },
                previousRiskScore: { type: ["integer", "null"] },
                pagesAnalyzed: { type: ["integer", "null"] },
                action: { type: "string" },
                result: { type: "string", enum: ["confirmed", "partial", "not_detected", "unreachable", "manual"] },
                totalPages: { type: "integer" },
                pages: { type: "array", items: { type: "object", properties: { url: { type: "string" }, result: { type: "string" }, note: { type: "string" } } } },
              },
            },
          },
          hasMore: { type: "boolean" },
        },
      },
      LedgerEntry: {
        type: "object",
        properties: {
          id: { type: "string" },
          type: { type: "string", enum: ["credit", "charge", "refund"] },
          cents: { type: "integer" },
          balanceAfter: { type: "integer" },
          reason: { type: "string" },
          ref: { type: "string" },
          note: { type: ["string", "null"] },
          createdAt: { type: ["string", "null"], format: "date-time" },
        },
      },
      Webhook: {
        type: "object",
        properties: {
          object: { type: "string", const: "webhook" },
          url: { type: ["string", "null"] },
          secret: { type: ["string", "null"], description: "whsec_…" },
          events: { type: "array", items: { type: "string" } },
          recentDeliveries: { type: "array", items: { type: "object" } },
        },
      },
      Event: {
        type: "object",
        properties: {
          id: { type: "string", example: "evt_abc_done" },
          object: { type: "string", const: "event" },
          type: { type: "string", enum: ["report.done", "report.failed", "report.updated"] },
          createdAt: { type: "string", format: "date-time" },
          data: ref("DeepReport"),
        },
      },
    },
  },
} as const;
