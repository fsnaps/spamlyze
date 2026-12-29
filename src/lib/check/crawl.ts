import "server-only";
import { FetchBlockedError, safeFetch, USER_AGENT } from "./safe-fetch";
import { loadHtml } from "./streamed-html";

export const SAMPLE_SIZE = 15;
const MAX_SITEMAP_URLS = 5000;

export type PageData = {
  url: string;
  status: number;
  title: string;
  metaDescription: string;
  h1: string;
  lang: string;
  robots: string;
  wordCount: number;
  excerpt: string; // first ~800 chars of main text
  internalLinks: number;
  externalLinks: { domain: string; rel: string }[];
};

export type CrawlResult = {
  origin: string;
  homepage: PageData;
  pages: PageData[];
  sitemapUrlCount: number | null;
  /**
   * Distinct pages we know of, homepage included: sitemap URLs plus homepage links. Equals the
   * pages analyzed when every one we found was crawled. Null when we can't tell (no sitemap and
   * more links than the sample).
   */
  knownPageCount: number | null;
  sitemapSample: string[]; // URL paths only, for pattern analysis
  robotsBlocked: boolean;
};

// --- robots.txt -------------------------------------------------------------

type RobotsRules = { disallow: string[]; allow: string[]; sitemaps: string[] };

function parseRobots(text: string): RobotsRules {
  const groups: { agents: string[]; allow: string[]; disallow: string[] }[] = [];
  const sitemaps: string[] = [];
  let current: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "sitemap") {
      sitemaps.push(value);
      continue;
    }
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], allow: [], disallow: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === "disallow" && value) current.disallow.push(value);
    if (key === "allow" && value) current.allow.push(value);
  }
  const ours = groups.find((g) => g.agents.some((a) => a.startsWith("spamlyzebot")));
  const star = groups.find((g) => g.agents.includes("*"));
  const group = ours ?? star;
  return { disallow: group?.disallow ?? [], allow: group?.allow ?? [], sitemaps };
}

function robotsAllows(rules: RobotsRules, path: string): boolean {
  const match = (pattern: string) => {
    const re = new RegExp(
      "^" + pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"),
    );
    return re.test(path);
  };
  const longest = (list: string[]) =>
    list.filter(match).reduce((max, p) => Math.max(max, p.length), -1);
  return longest(rules.allow) >= longest(rules.disallow);
}

async function readRobots(origin: string): Promise<RobotsRules> {
  try {
    const robots = await safeFetch(`${origin}/robots.txt`, 5000);
    if (robots.status === 200) return parseRobots(robots.body);
  } catch {}
  return { disallow: [], allow: [], sitemaps: [] };
}

/** Says which addresses of a site its robots.txt lets us load, to re-read a few pages without a full discovery. */
export async function robotsFilter(origin: string): Promise<(url: string) => boolean> {
  const rules = await readRobots(origin);
  return (url) => robotsAllows(rules, new URL(url).pathname);
}

// --- sitemaps ---------------------------------------------------------------

function locs(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/gi)].map((m) => m[1]);
}

type SitemapLimits = {
  maxFiles: number;
  maxUrls: number;
  /** Children of a sitemap index read at most. Past it, a spread across the index (every section and language), not the first N. */
  childrenPerIndex: number;
  /** Per sitemap file. Large sitemaps are often generated on the fly: give them time. */
  timeoutMs?: number;
  maxBytes?: number;
  /** Sitemap files read at once. */
  concurrency?: number;
  /** No new sitemap file is started after this long. */
  budgetMs?: number;
};
// Sites in several languages often split their sitemap per language and section (48 files for 11
// languages is common): read them all, in parallel, so no language is left out of the count or the sample.
export const QUICK_LIMITS: SitemapLimits = { maxFiles: 60, maxUrls: MAX_SITEMAP_URLS, childrenPerIndex: 50, concurrency: 8, budgetMs: 15_000 };

/** "found": at least one sitemap read; "none": no sitemap at all; "unreadable": one exists but every read failed. */
export type SitemapStatus = "found" | "none" | "unreadable";

/** Same site, "www." or not: sitemaps and links often mix the two. */
export function sameSite(url: URL, origin: string): boolean {
  const bare = (h: string) => h.toLowerCase().replace(/^www\./, "");
  return /^https?:$/.test(url.protocol) && bare(url.hostname) === bare(new URL(origin).hostname);
}

/** Rewrites a same-site URL onto the origin the site actually answers on. */
function onOrigin(url: URL, origin: string): string {
  const o = new URL(origin);
  url.protocol = o.protocol;
  url.host = o.host;
  return url.toString();
}

export async function readSitemaps(
  candidates: string[],
  origin: string,
  limits: SitemapLimits = QUICK_LIMITS,
): Promise<{ urls: string[]; count: number; status: SitemapStatus; errors: string[]; challenged: boolean; lastmods: Map<string, string> }> {
  const errors: string[] = [];
  let challenged = false;
  let found = false;
  let existed = false;
  let total = 0;
  const deadline = Date.now() + (limits.budgetMs ?? Infinity);
  // URLs are kept per file, in queue order, so the result lists each section in turn whatever order the reads end in.
  // Every URL is counted (the price depends on it); at most maxUrls are kept, a fair share per file (fairShare).
  const hardCap = limits.maxUrls * 10;
  type Item = { url: string; urls: string[] };
  const queue: Item[] = [...new Set(candidates)].slice(0, 3).map((url) => ({ url, urls: [] }));
  const order: Item[] = [...queue];
  let fetched = 0;
  const seen = new Set<string>();
  // <lastmod> of every URL counted (not only the ones kept): the Deep Report reads the publishing pace from it.
  const lastmods = new Map<string, string>();

  const read = async (sm: Item) => {
    try {
      const res = await safeFetch(sm.url, limits.timeoutMs ?? 6000, limits.maxBytes);
      if (res.challenged) {
        existed = true;
        challenged = true;
        errors.push(`${sm.url}: anti-bot challenge (HTTP ${res.status})`);
        return;
      }
      if (res.status === 404 || res.status === 410) return;
      if (res.status !== 200) {
        existed = true;
        errors.push(`${sm.url}: HTTP ${res.status}`);
        return;
      }
      if (!/<(urlset|sitemapindex)/i.test(res.body)) return;
      found = true;
      const entries = locs(res.body);
      if (/<sitemapindex/i.test(res.body)) {
        const children = spreadSample([...new Set(entries)].filter((u) => !seen.has(u)), limits.childrenPerIndex);
        const items: Item[] = children.map((url) => ({ url, urls: [] }));
        children.forEach((u) => seen.add(u));
        queue.push(...items);
        order.splice(order.indexOf(sm) + 1, 0, ...items);
      } else {
        const mine = new Set<string>();
        for (const u of entries) {
          if (total >= hardCap) break;
          try {
            const x = new URL(u);
            if (sameSite(x, origin)) {
              const url = onOrigin(x, origin);
              if (!mine.has(url)) {
                mine.add(url);
                total++;
              }
            }
          } catch {}
        }
        sm.urls = [...mine];
        for (const m of res.body.matchAll(/<url>([\s\S]*?)<\/url>/gi)) {
          const lm = m[1].match(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/i)?.[1];
          const loc = locs(m[1])[0];
          if (!lm || !loc) continue;
          try {
            const x = new URL(loc);
            if (sameSite(x, origin)) lastmods.set(onOrigin(x, origin), lm);
          } catch {}
        }
        if (entries.length > 0 && mine.size === 0) errors.push(`${sm.url}: no URL on this site`);
      }
    } catch (err) {
      existed = true;
      errors.push(`${sm.url}: ${err instanceof Error ? err.message || err.name : "fetch failed"}`);
    }
  };

  const running = new Set<Promise<void>>();
  const canStart = () => queue.length > 0 && fetched < limits.maxFiles && total < hardCap && Date.now() < deadline;
  while (canStart() || running.size) {
    while (canStart() && running.size < (limits.concurrency ?? 1)) {
      const sm = queue.shift()!;
      fetched++;
      const job: Promise<void> = read(sm).finally(() => running.delete(job));
      running.add(job);
    }
    if (running.size) await Promise.race(running);
  }
  if (queue.length) errors.push(`${queue.length} sitemap file${queue.length === 1 ? "" : "s"} not read (limit reached)`);

  const all = [...new Set(order.flatMap((sm) => sm.urls))];
  const urls = all.length <= limits.maxUrls ? all : [...new Set(fairShare(order.map((sm) => sm.urls), limits.maxUrls).flat())];
  const status: SitemapStatus = found && urls.length > 0 ? "found" : found || existed ? "unreadable" : "none";
  return { urls, count: all.length, status, errors, challenged, lastmods };
}

/** Keeps at most `max` items across lists, the same share for each (a small list keeps all of its items), in order. */
export function fairShare<T>(lists: T[][], max: number): T[][] {
  const quota = lists.map(() => 0);
  let left = max;
  let open = lists.map((_, i) => i).filter((i) => lists[i].length > 0);
  while (left > 0 && open.length) {
    const each = Math.max(1, Math.floor(left / open.length));
    for (const i of open) {
      const add = Math.min(each, lists[i].length - quota[i], left);
      quota[i] += add;
      left -= add;
    }
    open = open.filter((i) => quota[i] < lists[i].length);
  }
  return lists.map((l, i) => l.slice(0, quota[i]));
}

// --- HTML extraction ---------------------------------------------------------

export function extract(url: string, status: number, html: string, origin: string): PageData {
  const $ = loadHtml(html);
  const host = new URL(origin).hostname.replace(/^www\./, "");
  let internalLinks = 0;
  const externalLinks: PageData["externalLinks"] = [];
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href") ?? "";
    try {
      const target = new URL(href, url);
      if (target.protocol !== "http:" && target.protocol !== "https:") return;
      const targetHost = target.hostname.replace(/^www\./, "");
      if (targetHost === host || targetHost.endsWith(`.${host}`)) internalLinks++;
      else externalLinks.push({ domain: targetHost, rel: ($(el).attr("rel") ?? "").toLowerCase() });
    } catch {}
  });

  $("script, style, noscript, svg, nav, header, footer, form, iframe").remove();
  const main = $("main").length ? $("main") : $("article").length ? $("article") : $("body");
  const text = main.text().replace(/\s+/g, " ").trim();
  const words = text ? text.split(" ").length : 0;

  return {
    url,
    status,
    title: $("title").first().text().trim().slice(0, 200),
    metaDescription: ($('meta[name="description"]').attr("content") ?? "").trim().slice(0, 300),
    h1: $("h1").first().text().replace(/\s+/g, " ").trim().slice(0, 200),
    lang: ($("html").attr("lang") ?? "").slice(0, 10),
    robots: ($('meta[name="robots"]').attr("content") ?? "").toLowerCase().slice(0, 100),
    wordCount: words,
    excerpt: text.slice(0, 800),
    internalLinks,
    externalLinks: externalLinks.slice(0, 200),
  };
}

function internalLinksFrom(html: string, pageUrl: string, origin: string): string[] {
  const $ = loadHtml(html);
  const out = new Set<string>();
  $("a[href]").each((_, el) => {
    try {
      const u = new URL($(el).attr("href") ?? "", pageUrl);
      u.hash = "";
      if (sameSite(u, origin) && !/\.(jpg|jpeg|png|gif|webp|svg|pdf|zip|mp4|css|js)$/i.test(u.pathname)) {
        out.add(onOrigin(u, origin));
      }
    } catch {}
  });
  return [...out];
}

/** One key per page: no scheme, no "www.", no trailing slash or index file. */
function pageKey(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\/(index\.(html?|php))?$/i, "") || "/";
    return `${u.hostname.replace(/^www\./, "")}${path}${u.search}`.toLowerCase();
  } catch {
    return url;
  }
}

/** Spread picks across the list so we see different sections, not just the first posts. */
export function spreadSample<T>(items: T[], n: number): T[] {
  if (items.length <= n) return items;
  const step = items.length / n;
  return Array.from({ length: n }, (_, i) => items[Math.floor(i * step)]);
}

export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return results;
}

// --- main ---------------------------------------------------------------------

export class CrawlError extends Error {}

export type SiteDiscovery = {
  origin: string;
  homepage: PageData;
  robotsBlocked: boolean;
  sitemapUrlCount: number | null;
  sitemapUrls: string[];
  sitemapStatus: SitemapStatus;
  /** Why sitemap reads failed, for diagnosis. */
  sitemapErrors: string[];
  /** A sitemap answered with an anti-bot challenge page. */
  sitemapChallenged: boolean;
  /** <lastmod> by sitemap URL, when the sitemap gives one. */
  sitemapLastmods?: Map<string, string>;
  /** Crawlable URLs other than the homepage: sitemap URLs, plus homepage links (all of them when there is no sitemap). */
  pool: string[];
};

/** Loads the homepage, robots.txt and sitemaps. Throws CrawlError or FetchBlockedError. */
export async function discoverSite(start: URL, limits: SitemapLimits = QUICK_LIMITS): Promise<SiteDiscovery> {
  let home;
  try {
    home = await safeFetch(start, 10000);
  } catch (err) {
    if (err instanceof FetchBlockedError) throw err;
    throw new CrawlError("We couldn't load your homepage. Is the site online?");
  }
  if (home.challenged) throw new CrawlError(botChallengeMessage(start.hostname));
  if (home.status >= 400) throw new CrawlError(`Your homepage answered with HTTP ${home.status}.`);
  if (!/html/i.test(home.contentType)) throw new CrawlError("Your homepage doesn't return an HTML page.");

  const origin = new URL(home.url).origin;

  const rules = await readRobots(origin);
  const robotsBlocked = !robotsAllows(rules, "/");

  const homepage = extract(home.url, home.status, home.body, origin);
  if (robotsBlocked) {
    return { origin, homepage, robotsBlocked, sitemapUrlCount: null, sitemapUrls: [], sitemapStatus: "none", sitemapErrors: [], sitemapChallenged: false, sitemapLastmods: new Map(), pool: [] };
  }

  const sitemaps = await readSitemaps(
    rules.sitemaps.length ? rules.sitemaps : [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`],
    origin,
    limits,
  );
  const homeLinks = internalLinksFrom(home.body, home.url, origin);
  // Homepage links complete the sitemap: they are the pages the site itself puts forward.
  const candidates = sitemaps.urls.length > 0 ? [...sitemaps.urls, ...homeLinks.filter((u) => !sitemaps.urls.includes(u))] : homeLinks;
  // One entry per page: sitemaps and links often spell the same page differently ("/about/" vs "/about").
  const keys = new Set([pageKey(home.url), pageKey(`${origin}/`)]);
  const pool = candidates.filter((u) => {
    const key = pageKey(u);
    if (keys.has(key) || !robotsAllows(rules, new URL(u).pathname)) return false;
    keys.add(key);
    return true;
  });

  return {
    origin,
    homepage,
    robotsBlocked,
    sitemapUrlCount: sitemaps.status === "found" ? sitemaps.count : sitemaps.status === "none" ? null : 0,
    sitemapUrls: sitemaps.urls,
    sitemapLastmods: sitemaps.lastmods,
    sitemapStatus: sitemaps.status,
    sitemapErrors: sitemaps.errors.slice(0, 10),
    sitemapChallenged: sitemaps.challenged,
    pool,
  };
}

export function botChallengeMessage(host: string): string {
  return `${host} answers SpamlyzeBot with an anti-bot challenge (a Vercel, Cloudflare or similar firewall) on most pages, so we can't read them. Allow the user agent "SpamlyzeBot" in your firewall (a bypass rule), then try again.`;
}

/**
 * Before taking payment: fetches a few pages the job would crawl, to catch firewalls
 * that let the homepage through but challenge the rest of the site.
 */
export async function probeCrawlable(site: SiteDiscovery, sample = 4): Promise<{ blocked: boolean; challenged: number; tried: number }> {
  const picks = spreadSample(site.pool, sample);
  if (!picks.length) return { blocked: site.sitemapChallenged, challenged: 0, tried: 0 };
  const results = await mapLimit(picks, sample, (u) => fetchPage(u, site.origin, 8000));
  const challenged = results.filter((r) => r.error === "challenge").length;
  return { blocked: challenged * 2 >= picks.length && challenged > 0, challenged, tried: picks.length };
}

/** Fetches one page and extracts its data, or null when it isn't a reachable HTML page. */
/** Fetches one page; on failure, says why in a short code (timeout, http_429, not_html...). */
export async function fetchPage(
  url: string,
  origin: string,
  timeoutMs = 6000,
): Promise<{ page: PageData; error?: undefined } | { page: null; error: string }> {
  try {
    const res = await safeFetch(url, timeoutMs);
    if (res.challenged) return { page: null, error: "challenge" };
    if (res.status >= 400) return { page: null, error: `http_${res.status}` };
    if (!/html/i.test(res.contentType)) return { page: null, error: "not_html" };
    return { page: extract(res.url, res.status, res.body, origin) };
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "TimeoutError" || name === "AbortError") return { page: null, error: "timeout" };
    if (err instanceof FetchBlockedError) return { page: null, error: "blocked" };
    return { page: null, error: "network" };
  }
}

/** Fetches one page and extracts its data, or null when it isn't a reachable HTML page. */
export async function fetchPageData(url: string, origin: string, timeoutMs = 6000): Promise<PageData | null> {
  return (await fetchPage(url, origin, timeoutMs)).page;
}

export async function crawl(start: URL): Promise<CrawlResult> {
  const site = await discoverSite(start);
  const { origin, homepage, robotsBlocked } = site;
  if (robotsBlocked) {
    return { origin, homepage, pages: [], sitemapUrlCount: null, knownPageCount: null, sitemapSample: [], robotsBlocked };
  }

  const picks = spreadSample(site.pool, SAMPLE_SIZE - 1);
  const fetched = await mapLimit(picks, 5, (u) => fetchPageData(u, origin));
  // Several URLs can land on the same page (redirects, "/" vs "/index.html"): count each page once.
  const seen = new Set([pageKey(homepage.url)]);
  const pages = fetched.filter((p): p is PageData => {
    if (!p || seen.has(pageKey(p.url))) return false;
    seen.add(pageKey(p.url));
    return true;
  });
  const crawledAll = picks.length === site.pool.length;
  const knownPageCount = crawledAll
    ? pages.length + 1
    : site.sitemapStatus === "found"
      ? Math.max(site.pool.length + 1, pages.length + 1)
      : null;

  return {
    origin,
    homepage,
    pages,
    sitemapUrlCount: site.sitemapUrlCount,
    knownPageCount,
    sitemapSample: spreadSample(site.sitemapUrls, 200).map((u) => new URL(u).pathname),
    robotsBlocked,
  };
}

export { USER_AGENT };
