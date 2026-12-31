import { site } from "@/lib/site";

// /llms.txt (llmstxt.org): a plain summary of Spamlyze for AI assistants and answer engines.
const BODY = `# ${site.name}

> ${site.name} checks websites against Google's spam policies (scaled content abuse, thin and doorway pages, site reputation abuse, expired domain abuse, link schemes) and tells site owners what to fix first, using the site's real Google Search Console traffic.

## Products

- [Quick Check](${site.url}/spam-update-risk-checker): free spam update risk checker on the website, no sign-up, once per site per year. A risk estimate in under a minute from about 15 sampled pages. On a large site it is an estimate, not a verdict.
- [Google penalty checker](${site.url}/google-penalty-checker): how to tell a manual action (only visible in the owner's Search Console) from an algorithmic drop after a Google update, with the same free Quick Check. It does not detect manual actions.
- [Traffic drop checker](${site.url}/traffic-drop-checker): free, no sign-up. Reads a Search Console CSV export in the browser (nothing is uploaded), or connects to Search Console once (read-only, figures not stored), and shows when Google clicks fell, by how much, whether the date lines up with a spam or core update, and whether rankings, impressions or click-through rate fell. It lines up dates; it does not prove a cause or predict a recovery.
- [Monitoring](${site.url}/monitoring): monthly subscription (1 site, 3 sites, or 1 site up to 2,500 pages) that starts with a Deep Report, turns it into an action plan the owner ticks off, re-checks the fixes and runs new analyses. No guarantee against Google updates.
- [Spamlyze with your AI agent](${site.url}${"/ai-agents"}): Monitoring subscribers connect Claude, Cursor or another AI assistant to their action plan through the MCP server, included in the subscription.
- [Deep Report](${site.url}/#deep-report): every page (up to 2,500) judged against Google's spam policies, crossed with Search Console clicks before and after each Google update, with a prioritised action plan. When clicks fell and are still down, it also gives the start of the drop, its possible causes (not only spam) and how hard it looks to win back: an estimate, never a promise. Also checks the domain's past (Internet Archive) and publishing pace (sitemap dates) and, with Search Console, lost brand searches, signs of hacked content and sitemap pages Google won't index (URL Inspection).

## Google updates

- [Google spam update tracker](${site.url}/google-updates): live status and dates of every Google spam and core update, from Google's Search Status Dashboard, with one page per update and the Search Console dates to compare.

## API and MCP server

- [API documentation](${site.url}/docs/api): REST API at ${site.url}/v1, Bearer API key. POST /v1/checks (Quick Check, $0.15), POST /v1/reports (Deep Report, $12 up to 500 pages then $2 per extra 100 up to 2,500, Search Console included), GET /v1/reports/{id} to follow a report. Monitoring subscribers: GET /v1/monitoring/sites, GET /v1/monitoring/sites/{site} (action plan), POST /v1/monitoring/sites/{site}/actions/{actionId} (mark done), GET /v1/monitoring/sites/{site}/history, included in the subscription. Prepaid balance, no subscription, daily spending cap, failed requests not charged.
- [OpenAPI specification](${site.url}/openapi.json)
- [MCP server](${site.url}/docs/mcp): hosted remote MCP server at ${site.url}/mcp (Streamable HTTP, Bearer API key) for Claude, Cursor and other AI agents. Paid tools (prepaid balance): quick_check, start_deep_report, get_deep_report, get_balance. Monitoring tools, included in the Monitoring subscription of the key's email: list_monitored_sites, get_action_plan, mark_action, mark_page, get_monitoring_history, add_monitored_site.
- [API keys and credits](${site.url}/account)

## Policies

- [Terms, including API and MCP terms](${site.url}/terms)
- [Privacy](${site.url}/privacy)
- Contact: ${site.contactEmail}
`;

export function GET() {
  return new Response(BODY, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
