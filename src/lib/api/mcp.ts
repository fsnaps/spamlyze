import "server-only";
import { isHitAnswer } from "@/lib/hit-answers";
import { site } from "@/lib/site";
import { track } from "@/lib/stats";
import { accountSummary } from "./account-summary";
import { createApiCheck } from "./checks";
import { authenticate, type ApiContext } from "./http";
import { addMonitoredSite, getActionPlan, getMonitoringHistory, listMonitoredSites, markAction, markPage } from "./monitoring";
import { createApiReport, getApiReport } from "./reports";

// Hosted MCP server at https://spamlyze.com/mcp (Streamable HTTP transport, stateless, JSON
// responses only: no SSE stream and no session id). The customer's API key goes in the
// Authorization header, and every tool calls the same code as the REST API, so it is billed,
// rate-limited, budget-capped and logged exactly like /v1. One MCP request = one API request.

export const MCP_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
export const MCP_SERVER_INFO = { name: "spamlyze", title: "Spamlyze", version: "1.1.0" };

/** Methods that describe the server without running anything: allowed without an API key. */
const DISCOVERY_METHODS = new Set(["initialize", "ping", "tools/list"]);

type JsonRpcId = string | number | null;
type JsonRpcRequest = { jsonrpc: "2.0"; id?: JsonRpcId; method: string; params?: Record<string, unknown> };

const hitSchema = {
  type: "string",
  enum: ["yes", "no", "unsure"],
  description: "Optional: did the site lose Google traffic after a spam update?",
};

const siteArg = {
  type: "string",
  description: "The followed site: its domain (example.com) or its id. Optional when the subscription follows only one site.",
};
const INCLUDED = "Included in the Monitoring subscription of the API key's email: nothing is taken from the balance.";

/**
 * Monitoring: the agent reads the site's action plan, fixes the site, marks actions done, and Spamlyze checks the fixes.
 * Public copy rule: no check frequency and no promise in these texts (they are shown by MCP directories).
 */
const MONITORING_TOOLS = () =>
  [
    {
      name: "list_monitored_sites",
      title: "Monitoring: my sites",
      description:
        "Lists the sites followed by the Spamlyze Monitoring subscription (same email as the API key): risk score, how many actions are to do, done or verified, " +
        "the last checks, and the plan (sites included, room left, renewal). Start here when the user asks about their monitored sites. " +
        INCLUDED,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
      name: "get_action_plan",
      title: "Monitoring: action plan of a site",
      description:
        "The prioritised action plan from the site's latest Spamlyze analysis: for each action its id, priority (now, next, later), effort, why, the steps to follow, " +
        "the pages it concerns (with the problem found on each page and lost Search Console clicks when known), its status (todo, done, not_applicable) " +
        "and, once marked done, the result of Spamlyze's check of the fix (verification: queued, verified, partial, still_there, no_page). " +
        "Also the flagged pages no action covers (pagesToReview), and otherSpamTraces: what was found beyond the pages (brand searches, hacked content, pages Google doesn't show, publishing pace, the domain's past). Up to 10 pages per action: set actionId for all the pages of one action, or allPages. " +
        "Use it to fix the site with the user: work through the actions with priority now first. " +
        INCLUDED,
      inputSchema: {
        type: "object",
        properties: {
          site: siteArg,
          actionId: { type: "string", description: "Optional: only this action, with all its pages." },
          allPages: { type: "boolean", description: "Optional: list every page instead of the first 10 per action (long on big sites)." },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
      name: "mark_action",
      title: "Monitoring: mark an action done",
      description:
        'Records the owner\'s answer on an action of the plan: "done" once the fix is live on the site (Spamlyze then reloads its pages and checks the fix: read the result later with get_action_plan), ' +
        '"not_applicable" with a reason when it doesn\'t apply to this site (the next analysis reads the reason), or "todo" to clear it. ' +
        "Only mark done what was really changed on the live site: the check compares the pages with the report. Returns the action as the plan now shows it. " +
        INCLUDED,
      inputSchema: {
        type: "object",
        properties: {
          site: siteArg,
          actionId: { type: "string", description: "The action's id from get_action_plan." },
          status: { type: "string", enum: ["done", "not_applicable", "todo"] },
          reason: { type: "string", maxLength: 300, description: 'Required with "not_applicable": why it doesn\'t apply.' },
        },
        required: ["actionId", "status"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    {
      name: "mark_page",
      title: "Monitoring: mark a page",
      description:
        'Records the owner\'s answer on one flagged page (from an action or from pagesToReview): "done" once it is fixed, "not_applicable" when it is fine as it is ' +
        "(for example short on purpose; it is then left out of the checks), or \"todo\" to clear it. Use the url exactly as get_action_plan lists it. " +
        INCLUDED,
      inputSchema: {
        type: "object",
        properties: {
          site: siteArg,
          url: { type: "string", description: "The page's url, as listed by get_action_plan." },
          status: { type: "string", enum: ["done", "not_applicable", "todo"] },
          reason: { type: "string", maxLength: 300, description: "Optional: why." },
        },
        required: ["url", "status"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    {
      name: "get_monitoring_history",
      title: "Monitoring: check history",
      description:
        "What Spamlyze did on a followed site, newest first: full analyses (risk score before and after, report link) and checks of the actions marked done " +
        "(verified, partly fixed, still there, page by page). Set since to get only what is new since a date. " +
        INCLUDED,
      inputSchema: {
        type: "object",
        properties: {
          site: siteArg,
          since: { type: "string", description: "Optional ISO date: only entries after it." },
          limit: { type: "integer", minimum: 1, maximum: 100, description: "Optional, default 20." },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
      name: "add_monitored_site",
      title: "Monitoring: add a site",
      description:
        "Adds a site to the Monitoring subscription when its plan has room (1 site, 3 sites, or 1 XL site): Spamlyze runs its first full analysis, included " +
        "(or reuses the user's recent Deep Report of it), and the action plan is ready in 5 to 30 minutes. " +
        "A site can't be removed or swapped afterwards: confirm the exact domain with the user before calling it. " +
        INCLUDED,
      inputSchema: {
        type: "object",
        properties: { url: { type: "string", description: "The site to follow, e.g. example.com" } },
        required: ["url"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
  ] as const;

export const MCP_TOOLS = [
  {
    name: "quick_check",
    title: "Quick Check (spam risk estimate)",
    description:
      "Estimates a website's risk under Google's spam policies from a SAMPLE of about 15 pages (homepage and a few linked pages). " +
      "Takes 30 to 45 seconds and costs $0.15 from the prepaid balance (the same domain within 24 h is served from cache). " +
      "The score only covers the pages checked: read coverage.message. On a large site a low score does not mean the whole site is safe. " +
      "domainHistory compares the domain's past in the Internet Archive with today's site. " +
      "For a page-by-page verdict on the whole site, use start_deep_report.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The site to check, e.g. example.com" },
        hitBySpamUpdate: hitSchema,
      },
      required: ["url"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: "start_deep_report",
    title: "Start a Deep Report",
    description:
      "Starts a Deep Report: every page of the site (up to maxPages, default 500, maximum 2,500; $12 up to 500 pages, then $2 per started 100 pages) is judged against Google's spam policies, " +
      "with a prioritised action plan. It can use the site's Google Search Console data (real clicks before and after each update, " +
      "pages that lost traffic reviewed first, brand searches, hacked content, pages Google doesn't show): the response has searchConsole.connectUrl, a link for the site owner to open. " +
      'With searchConsole "wait", the report only starts once the owner connects Search Console (up to 72 h, then it runs without it, ' +
      'or with onSearchConsoleTimeout "cancel" the $12 go back to the balance). Without it, the report starts now and the link adds the data later, for free. ' +
      "Costs $12 from the prepaid balance, credited back if the report fails. Returns at once with an id; the report takes 5 to 30 minutes once started. " +
      "On a site bigger than maxPages only part of it is analysed: tell the user coverage.message. " +
      "Then call get_deep_report with the id every minute or so (no charge) until status is done: it returns the full results. " +
      "Give the user reportUrl to read it as a web page. Ask the user before starting one: it is a paid action.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The site to analyse, e.g. example.com" },
        maxPages: { type: "integer", minimum: 10, maximum: 2500, description: "Optional page limit (default 500). Over 500, each started 100 pages adds $2." },
        searchConsole: { type: "string", enum: ["wait"], description: "Optional: wait for the owner to connect Search Console before starting." },
        onSearchConsoleTimeout: {
          type: "string",
          enum: ["run", "cancel"],
          description: 'With searchConsole "wait": what happens after 72 h without Search Console. "run" (default) or "cancel" (credits back).',
        },
        hitBySpamUpdate: hitSchema,
      },
      required: ["url"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: "get_deep_report",
    title: "Get a Deep Report",
    description:
      "Progress of a Deep Report, then its results once status is done. Free. Set pages to true for the page-by-page verdicts. " +
      "Always pass coverage.message on to the user: when the site has more pages than maxPages, only part of it was analysed. " +
      "status waiting_for_search_console means it starts when the owner opens searchConsole.connectUrl. " +
      "With Search Console connected, searchConsole.updates compares each recent spam and core update: clicks, impressions, CTR (in %) and " +
      "average position in the 28 days before vs after (changePct in %), a verdict, and the pages and queries that lost the most clicks. " +
      "searchConsole.trafficDrop is the largest drop in daily clicks (start date, size, whether rankings, impressions or CTR fell, updates at that time), and " +
      "analysis.trafficDiagnosis its possible causes and outlook: estimates, so never present them as certain or promise a recovery. " +
      "It also gives searchConsole.brand (searches for the site's own name), suspiciousQueries (traces of hacked content), indexCoverage and " +
      "notShownInspected (sitemap pages Google doesn't show, and its index status for a sample). " +
      "With or without Search Console: domainHistory (the domain's past in the Internet Archive) and publishingPace (pages published per month).",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "The id returned by start_deep_report." },
        pages: { type: "boolean", description: "Include the verdict of every page (long)." },
      },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "get_balance",
    title: "Balance and prices",
    description: "The prepaid balance of this API key's account, today's spend and daily cap, and the current prices. Free.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  ...MONITORING_TOOLS(),
] as const;

const rpcResult = (id: JsonRpcId, result: unknown) => ({ jsonrpc: "2.0" as const, id, result });
const rpcError = (id: JsonRpcId, code: number, message: string) => ({ jsonrpc: "2.0" as const, id, error: { code, message } });

/** A tool's answer: the API JSON as text and as structured content, flagged as an error when the API said no. */
async function toolResult(res: Response) {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { code: string; message: string } };
  if (!res.ok || data.error) {
    const e = data.error ?? { code: "error", message: `HTTP ${res.status}` };
    const retry = res.headers.get("retry-after");
    return {
      content: [{ type: "text", text: `${e.message} (${e.code}${retry ? `, retry after ${retry} s` : ""})` }],
      structuredContent: { error: e, status: res.status },
      isError: true,
    };
  }
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], structuredContent: data };
}

const badArgs = (message: string) => ({ content: [{ type: "text", text: message }], isError: true });

async function callTool(ctx: ApiContext, name: string, args: Record<string, unknown>) {
  const hit = args.hitBySpamUpdate;
  if (hit != null && !isHitAnswer(hit)) return badArgs('hitBySpamUpdate must be "yes", "no" or "unsure".');
  switch (name) {
    case "quick_check":
      return toolResult(await createApiCheck(ctx, args.url, hit ?? undefined));
    case "start_deep_report":
      return toolResult(
        await createApiReport(ctx, {
          url: args.url,
          maxPages: args.maxPages,
          hitBySpamUpdate: hit,
          searchConsole: args.searchConsole,
          onSearchConsoleTimeout: args.onSearchConsoleTimeout,
        }),
      );
    case "get_deep_report":
      if (typeof args.id !== "string" || !args.id) return badArgs("id is required.");
      return toolResult(await getApiReport(ctx, args.id, args.pages === true));
    case "get_balance":
      return toolResult(Response.json(await accountSummary(ctx)));
    case "list_monitored_sites":
      return toolResult(await listMonitoredSites(ctx));
    case "get_action_plan":
      return toolResult(await getActionPlan(ctx, args.site, { actionId: args.actionId, allPages: args.allPages === true }));
    case "mark_action":
      return toolResult(await markAction(ctx, args.site, args.actionId, { status: args.status, reason: args.reason }));
    case "mark_page":
      return toolResult(await markPage(ctx, args.site, { url: args.url, status: args.status, reason: args.reason }));
    case "get_monitoring_history":
      return toolResult(await getMonitoringHistory(ctx, args.site, { since: args.since, limit: args.limit }));
    case "add_monitored_site":
      return toolResult(await addMonitoredSite(ctx, args.url));
    default:
      return null;
  }
}

const httpJson = (body: unknown, status = 200, headers?: HeadersInit) => Response.json(body, { status, headers });

/** Handles one POST to /mcp. */
export async function handleMcpPost(request: Request): Promise<Response> {
  let msg: JsonRpcRequest;
  try {
    msg = await request.json();
  } catch {
    return httpJson(rpcError(null, -32700, "Parse error: send one JSON-RPC message."), 400);
  }
  if (Array.isArray(msg) || !msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return httpJson(rpcError(null, -32600, "Invalid request: send one JSON-RPC 2.0 message (batches are not supported)."), 400);
  }

  // Without a key, a client (or an MCP directory scanning the server) may still discover it:
  // initialize, ping, tools/list and notifications describe the public tools, as /docs/mcp does.
  // Running a tool always needs a valid key. A key that is sent is always checked, so a client
  // with a wrong or revoked key gets its 401 from the very first message.
  const hasKey = !!(request.headers.get("authorization") || request.headers.get("x-api-key"));
  const discovery = msg.id === undefined || DISCOVERY_METHODS.has(msg.method);
  const ctx = hasKey || !discovery ? await authenticate(request) : null;
  if (ctx instanceof Response) {
    const headers = new Headers(ctx.headers);
    if (ctx.status === 401) headers.set("www-authenticate", `Bearer realm="spamlyze", error="invalid_token"`);
    return new Response(ctx.body, { status: ctx.status, headers });
  }

  const id = msg.id ?? null;
  if (msg.id === undefined) return new Response(null, { status: 202 }); // a notification (e.g. notifications/initialized)

  switch (msg.method) {
    case "initialize": {
      const asked = msg.params?.protocolVersion;
      const version = (MCP_PROTOCOL_VERSIONS as readonly unknown[]).includes(asked) ? (asked as string) : MCP_PROTOCOL_VERSIONS[0];
      return httpJson(
        rpcResult(id, {
          protocolVersion: version,
          capabilities: { tools: { listChanged: false } },
          serverInfo: MCP_SERVER_INFO,
          instructions:
            "Spamlyze checks websites against Google's spam policies. quick_check ($0.15) is a fast estimate on a sample of pages; " +
            "start_deep_report ($12) analyses the whole site with the owner's Search Console data and must be confirmed with the user first. " +
            `Prices are taken from the prepaid balance of the API key (top up at ${site.url}/account). ` +
            "With a Spamlyze Monitoring subscription (same email as the key), the Monitoring tools are included at no charge: " +
            "list_monitored_sites, then get_action_plan to fix the site with the user, mark_action once a fix is live (Spamlyze then checks it), " +
            "get_monitoring_history for what changed. Never mark an action done that wasn't fixed on the live site.",
        }),
      );
    }
    case "ping":
      return httpJson(rpcResult(id, {}));
    case "tools/list":
      return httpJson(rpcResult(id, { tools: MCP_TOOLS }));
    case "tools/call": {
      const name = msg.params?.name;
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
      if (typeof name !== "string" || typeof args !== "object" || Array.isArray(args)) {
        return httpJson(rpcError(id, -32602, "Invalid params: name and arguments are required."));
      }
      if (!ctx) return httpJson(rpcError(id, -32603, "An API key is required."), 401); // unreachable: tools/call is not discovery
      const result = await callTool(ctx, name, args);
      if (!result) return httpJson(rpcError(id, -32602, `Unknown tool: ${name}`));
      await track({ apiMcpToolCalls: 1 });
      return httpJson(rpcResult(id, result));
    }
    default:
      return httpJson(rpcError(id, -32601, `Method not found: ${msg.method}`));
  }
}
