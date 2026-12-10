/**
 * Finds outreach prospects: young affiliate sites that publish a lot of pages fast.
 *
 * For each candidate domain: registration date (RDAP), page count and freshness (sitemaps),
 * affiliate signals (homepage + a few pages), and an email address published on the site.
 * Writes a CSV, plus a ready-to-send plain text email for each kept site.
 *
 * Candidates come from a text file (one domain per line) and/or DataForSEO (newly registered
 * domains that already rank in Google; needs DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD).
 *
 *   npm run prospects -- --domains domains.txt
 *   npm run prospects -- --dataforseo 200 --tld com
 *
 * Options: --out prospects (folder), --max-age-months 6, --min-pages 300, --concurrency 4
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import * as cheerio from "cheerio";
import { safeFetch } from "../../src/lib/check/safe-fetch";

// --- options -------------------------------------------------------------------

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const opts = {
  domainsFile: arg("domains"),
  dataforseo: arg("dataforseo") ? Number(arg("dataforseo")) : 0,
  tld: arg("tld"),
  outDir: arg("out") ?? "prospects",
  maxAgeMonths: Number(arg("max-age-months") ?? 6),
  minPages: Number(arg("min-pages") ?? 300),
  concurrency: Number(arg("concurrency") ?? 4),
};

// Countries where B2B cold email needs prior consent: never contacted (see the outreach study).
const CONSENT_TLDS = new Set(["de", "at"]);
const CONSENT_LANGS = new Set(["de"]);

// --- candidates ------------------------------------------------------------------

function cleanDomain(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (!s || s.startsWith("#")) return null;
  try {
    return new URL(s.includes("://") ? s : `https://${s}`).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

async function fromDataForSeo(limit: number): Promise<string[]> {
  const login = process.env.DATAFORSEO_LOGIN;
  const password = process.env.DATAFORSEO_PASSWORD;
  if (!login || !password) throw new Error("Set DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD to use --dataforseo.");
  const since = new Date(Date.now() - opts.maxAgeMonths * 30.5 * 86_400_000).toISOString().slice(0, 10);
  const filters: unknown[] = [
    ["created_datetime", ">", `${since} 00:00:00 +00:00`],
    "and",
    // Ranks on enough queries to have many indexed pages already.
    ["metrics.organic.count", ">", 200],
  ];
  if (opts.tld) filters.push("and", ["tld", "=", opts.tld]);
  const domains: string[] = [];
  let offsetToken: string | undefined;
  while (domains.length < limit) {
    const body = [{ limit: Math.min(1000, limit - domains.length), filters, order_by: ["metrics.organic.count,desc"], ...(offsetToken ? { offset_token: offsetToken } : {}) }];
    const res = await fetch("https://api.dataforseo.com/v3/domain_analytics/whois/overview/live", {
      method: "POST",
      headers: { authorization: `Basic ${Buffer.from(`${login}:${password}`).toString("base64")}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as {
      cost?: number;
      tasks?: { status_code: number; status_message: string; result?: { offset_token?: string; items?: { domain: string }[] }[] }[];
    };
    const task = json.tasks?.[0];
    if (!task || task.status_code !== 20000) throw new Error(`DataForSEO: ${task?.status_message ?? res.status}`);
    const items = task.result?.[0]?.items ?? [];
    domains.push(...items.map((i) => i.domain));
    console.log(`DataForSEO: ${items.length} domains (cost ${json.cost ?? "?"} $)`);
    offsetToken = task.result?.[0]?.offset_token;
    if (!items.length || !offsetToken) break;
  }
  return domains;
}

// --- RDAP: registration date ----------------------------------------------------

async function registrationDate(domain: string): Promise<Date | null> {
  try {
    const res = await fetch(`https://rdap.org/domain/${domain}`, { signal: AbortSignal.timeout(10_000), headers: { accept: "application/rdap+json" } });
    if (!res.ok) return null;
    const json = (await res.json()) as { events?: { eventAction: string; eventDate: string }[] };
    const ev = json.events?.find((e) => e.eventAction === "registration");
    return ev ? new Date(ev.eventDate) : null;
  } catch {
    return null;
  }
}

// --- sitemaps: page count and lastmod -------------------------------------------

type SitemapStats = { pages: number; lastmods: Date[]; capped: boolean };

const SITEMAP_MAX_FILES = 60;
const SITEMAP_MAX_URLS = 100_000;
// Taxonomy and media sitemaps are not articles.
const NON_CONTENT_SITEMAP = /(category|categories|tag|tags|author|users?|taxonom|attachment|image|video|format)[-_]?sitemap|sitemap[-_]?(category|categories|tag|tags|author|users?|taxonomies|attachment|image|video)|wp-sitemap-(taxonomies|users)/i;

function tagValues(xml: string, tag: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${tag}>\\s*(?:<!\\[CDATA\\[)?\\s*([^<\\]]+?)\\s*(?:\\]\\]>)?\\s*</${tag}>`, "gi");
  for (let m = re.exec(xml); m; m = re.exec(xml)) out.push(m[1]);
  return out;
}

async function sitemapStats(origin: string): Promise<SitemapStats> {
  const queue: string[] = [];
  try {
    const robots = await safeFetch(`${origin}/robots.txt`, 8000);
    if (robots.status === 200) {
      for (const line of robots.body.split(/\r?\n/)) {
        const m = /^\s*sitemap\s*:\s*(\S+)/i.exec(line);
        if (m) queue.push(m[1]);
      }
    }
  } catch {}
  if (!queue.length) queue.push(`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`, `${origin}/wp-sitemap.xml`);

  const seenFiles = new Set<string>();
  const urls = new Set<string>();
  const lastmods: Date[] = [];
  let capped = false;
  let foundIndexOrSet = false;
  while (queue.length) {
    const file = queue.shift()!;
    if (seenFiles.has(file)) continue;
    if (seenFiles.size >= SITEMAP_MAX_FILES || urls.size >= SITEMAP_MAX_URLS) {
      capped = true;
      break;
    }
    seenFiles.add(file);
    try {
      const res = await safeFetch(file, 20_000, 40 * 1024 * 1024);
      if (res.status !== 200) continue;
      if (/<sitemapindex/i.test(res.body)) {
        foundIndexOrSet = true;
        queue.push(...tagValues(res.body, "loc").filter((u) => !NON_CONTENT_SITEMAP.test(u)));
      } else if (/<urlset/i.test(res.body)) {
        foundIndexOrSet = true;
        for (const block of res.body.split(/<url>/i).slice(1)) {
          const loc = tagValues(block, "loc")[0];
          if (!loc || urls.has(loc)) continue;
          urls.add(loc);
          const lm = tagValues(block, "lastmod")[0];
          const d = lm ? new Date(lm) : null;
          if (d && !Number.isNaN(d.getTime())) lastmods.push(d);
        }
      }
    } catch {}
    // A root sitemap found: the other fallback names are usually duplicates.
    if (foundIndexOrSet && file.endsWith("/sitemap.xml")) queue.splice(0, queue.length, ...queue.filter((u) => !/\/(sitemap_index|wp-sitemap)\.xml$/.test(u)));
  }
  return { pages: urls.size, lastmods, capped };
}

// --- pages: affiliate signals, email, language ------------------------------------

const AFFILIATE_PATTERNS: [string, RegExp][] = [
  ["amazon tag", /amazon\.[a-z.]+\/[^"' ]*[?&]tag=|amzn\.to\//i],
  ["amazon disclosure", /as an amazon associate/i],
  ["affiliate disclosure", /affiliate (links?|commission|disclosure)|we may earn a commission|earn a small commission|commission at no (extra )?cost/i],
  ["cloaked links", /href="[^"]*\/(go|recommends|out|visit|refer)\/[^"]+"/i],
  ["rel sponsored", /rel="[^"]*sponsored/i],
  ["networks", /(shareasale\.com|awin1\.com|anrdoezrs\.net|jdoqocy\.com|tkqlhce\.com|dpbolvw\.net|impact\.com|sjv\.io|clickbank\.net|partnerize|skimlinks|go\.skimresources|rakuten(marketing)?\.com\/|linksynergy)/i],
];

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const JUNK_EMAIL = /\.(png|jpe?g|gif|webp|svg)$|@(example|domain|email|yourdomain|sentry|wixpress|sentry-next)\.|^(user|name|your|email)@/i;

function decodeCfEmail(hex: string): string {
  const key = parseInt(hex.slice(0, 2), 16);
  let out = "";
  for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  return out;
}

function emailsIn(html: string): string[] {
  const $ = cheerio.load(html);
  const found = new Set<string>();
  $('a[href^="mailto:"]').each((_, el) => {
    const addr = decodeURIComponent(($(el).attr("href") ?? "").slice(7).split("?")[0]).trim();
    if (addr) found.add(addr.toLowerCase());
  });
  // Cloudflare email obfuscation.
  $("[data-cfemail]").each((_, el) => {
    found.add(decodeCfEmail($(el).attr("data-cfemail") ?? "").toLowerCase());
  });
  $("script, style").remove();
  for (const m of $("body").text().match(EMAIL_RE) ?? []) found.add(m.toLowerCase());
  return [...found].filter((e) => !JUNK_EMAIL.test(e));
}

type PageScan = { signals: Set<string>; emails: Map<string, string>; lang: string; title: string };

async function scanPages(origin: string, samplePages: string[]): Promise<PageScan> {
  const scan: PageScan = { signals: new Set(), emails: new Map(), lang: "", title: "" };
  const home = await safeFetch(origin + "/", 10_000).catch(() => null);
  const toVisit = new Set<string>(samplePages);
  if (home && home.status === 200) {
    const $ = cheerio.load(home.body);
    scan.lang = ($("html").attr("lang") ?? "").toLowerCase().slice(0, 2);
    scan.title = $("title").first().text().trim().slice(0, 80);
    // Contact-ish pages linked from the homepage are where emails are published.
    $("a[href]").each((_, el) => {
      const href = $(el).attr("href") ?? "";
      const text = $(el).text();
      if (/contact|about|privacy|legal|imprint|impressum|disclosure|write-for-us/i.test(href + " " + text)) {
        try {
          const u = new URL(href, origin);
          if (u.hostname.replace(/^www\./, "") === new URL(origin).hostname.replace(/^www\./, "")) toVisit.add(u.toString().split("#")[0]);
        } catch {}
      }
    });
    for (const [name, re] of AFFILIATE_PATTERNS) if (re.test(home.body)) scan.signals.add(name);
    for (const e of emailsIn(home.body)) scan.emails.set(e, "homepage");
  }
  if (![...toVisit].some((u) => /contact/i.test(u))) toVisit.add(`${origin}/contact/`);

  for (const url of [...toVisit].slice(0, 8)) {
    const page = await safeFetch(url, 10_000).catch(() => null);
    if (!page || page.status !== 200) continue;
    for (const [name, re] of AFFILIATE_PATTERNS) if (re.test(page.body)) scan.signals.add(name);
    for (const e of emailsIn(page.body)) if (!scan.emails.has(e)) scan.emails.set(e, new URL(page.url).pathname);
  }
  return scan;
}

/** Prefer an address on the site's own domain, and a generic one (contact@, hello@...). */
function bestEmail(domain: string, emails: Map<string, string>): [string, string] | null {
  const list = [...emails.entries()];
  const own = list.filter(([e]) => e.endsWith(`@${domain}`));
  const pool = own.length ? own : list;
  const generic = pool.find(([e]) => /^(contact|hello|info|hi|team|editor|support|admin|partnerships?)@/.test(e));
  return generic ?? pool[0] ?? null;
}

// --- one domain ------------------------------------------------------------------

type Prospect = {
  domain: string;
  registered: string;
  ageDays: number | null;
  pages: number;
  perDay: number | null;
  sinceMonth: string;
  updated30d: number;
  signals: string;
  email: string;
  emailSource: string;
  lang: string;
  title: string;
  keep: boolean;
  reason: string;
};

const fmtNumber = (n: number) => n.toLocaleString("en-US");
const fmtMonth = (d: Date) => d.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

async function inspect(domain: string): Promise<Prospect> {
  const origin = `https://${domain}`;
  const p: Prospect = { domain, registered: "", ageDays: null, pages: 0, perDay: null, sinceMonth: "", updated30d: 0, signals: "", email: "", emailSource: "", lang: "", title: "", keep: false, reason: "" };
  const reasons: string[] = [];

  const reg = await registrationDate(domain);
  if (reg) {
    p.registered = reg.toISOString().slice(0, 10);
    p.ageDays = Math.max(1, Math.round((Date.now() - reg.getTime()) / 86_400_000));
    p.sinceMonth = fmtMonth(reg);
    if (p.ageDays > opts.maxAgeMonths * 30.5) reasons.push(`domain ${Math.round(p.ageDays / 30.5)} months old`);
  } else reasons.push("no registration date");

  const sm = await sitemapStats(origin);
  p.pages = sm.pages;
  p.updated30d = sm.lastmods.filter((d) => Date.now() - d.getTime() < 30 * 86_400_000).length;
  if (p.ageDays) p.perDay = Math.round((p.pages / p.ageDays) * 10) / 10;
  if (!sm.pages) reasons.push("no readable sitemap");
  else if (sm.pages < opts.minPages) reasons.push(`${sm.pages} pages`);

  // Only look at pages if the site is still a candidate: saves requests.
  if (!reasons.length) {
    const sample = (await sitemapSample(origin)).slice(0, 3);
    const scan = await scanPages(origin, sample);
    p.signals = [...scan.signals].join(" | ");
    p.lang = scan.lang;
    p.title = scan.title;
    const best = bestEmail(domain, scan.emails);
    if (best) [p.email, p.emailSource] = best;
    if (!scan.signals.size) reasons.push("no affiliate signal");
    if (!best) reasons.push("no published email");
    const tld = domain.split(".").pop() ?? "";
    if (CONSENT_TLDS.has(tld) || CONSENT_LANGS.has(scan.lang)) reasons.push("consent country (DE/AT)");
  }

  p.keep = reasons.length === 0;
  p.reason = reasons.join("; ");
  return p;
}

/** A few article URLs, spread over the sitemap, to look for affiliate links. */
async function sitemapSample(origin: string): Promise<string[]> {
  try {
    const res = await safeFetch(`${origin}/robots.txt`, 8000);
    const first = /^\s*sitemap\s*:\s*(\S+)/im.exec(res.body)?.[1] ?? `${origin}/sitemap.xml`;
    let sm = await safeFetch(first, 15_000, 20 * 1024 * 1024);
    if (/<sitemapindex/i.test(sm.body)) {
      const child = tagValues(sm.body, "loc").find((u) => /post|page|article|product|review/i.test(u) && !NON_CONTENT_SITEMAP.test(u)) ?? tagValues(sm.body, "loc")[0];
      if (!child) return [];
      sm = await safeFetch(child, 15_000, 20 * 1024 * 1024);
    }
    const locs = tagValues(sm.body, "loc").filter((u) => u.replace(/\/$/, "") !== origin && u.replace(/\/$/, "") !== origin.replace("https://", "https://www."));
    const step = Math.max(1, Math.floor(locs.length / 3));
    return [locs[0], locs[step], locs[step * 2]].filter(Boolean);
  } catch {
    return [];
  }
}

// --- output ----------------------------------------------------------------------

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function mail(p: Prospect): string {
  const perDay = p.perDay && p.perDay >= 1 ? `roughly ${Math.round(p.perDay)} a day` : `roughly ${Math.round((p.perDay ?? 0) * 7)} a week`;
  return `To: ${p.email}
Subject: ${p.domain} and the December spam update

Hi,

I came across ${p.domain} while looking at affiliate sites launched recently. It has grown fast: about ${fmtNumber(Math.round(p.pages / 100) * 100 || p.pages)} pages since ${p.sinceMonth}, so ${perDay}.

That pace is one of the things Google's spam updates look at. The December spam update started on December 8 and is still rolling out.

You can check 15 of your pages against those signals for free, no sign-up needed:
https://spamlyze.com/?utm_source=outreach&utm_medium=email

It takes about a minute. If something in the result looks off, just reply to this email.

Mike
Spamlyze · spamlyze.com
21 rue des près, Maizières-lès-Metz, France · spamlyze.com/legal

I found your address on ${p.domain}${p.emailSource === "homepage" ? "" : p.emailSource}. If you'd rather not hear from me again, reply "no" and I won't write again.
`;
}

async function main() {
  const domains = new Set<string>();
  if (opts.domainsFile) {
    for (const line of (await readFile(opts.domainsFile, "utf8")).split(/\r?\n/)) {
      const d = cleanDomain(line);
      if (d) domains.add(d);
    }
  }
  if (opts.dataforseo > 0) for (const d of await fromDataForSeo(opts.dataforseo)) domains.add(d);
  // Never contact twice: domains listed in <out>/contacted.txt are skipped.
  const contactedFile = path.join(opts.outDir, "contacted.txt");
  const contacted = new Set(
    (await readFile(contactedFile, "utf8").catch(() => ""))
      .split(/\r?\n/)
      .map(cleanDomain)
      .filter(Boolean) as string[],
  );
  const todo = [...domains].filter((d) => !contacted.has(d));
  if (!todo.length) {
    console.error("No domains. Use --domains <file> and/or --dataforseo <count>.");
    process.exit(1);
  }
  console.log(`${todo.length} domains to inspect (${domains.size - todo.length} already contacted)`);

  const results: Prospect[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, opts.concurrency) }, async () => {
      while (next < todo.length) {
        const d = todo[next++];
        try {
          const p = await inspect(d);
          results.push(p);
          console.log(`${p.keep ? "KEEP" : "skip"}  ${d}  ${p.pages} pages, ${p.ageDays ?? "?"} days${p.reason ? `  (${p.reason})` : ""}`);
        } catch (err) {
          console.log(`fail  ${d}  ${err instanceof Error ? err.message : err}`);
        }
      }
    }),
  );

  results.sort((a, b) => Number(b.keep) - Number(a.keep) || (b.perDay ?? 0) - (a.perDay ?? 0));
  await mkdir(opts.outDir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 10);
  const cols: (keyof Prospect)[] = ["keep", "domain", "registered", "ageDays", "pages", "perDay", "sinceMonth", "updated30d", "signals", "email", "emailSource", "lang", "title", "reason"];
  const csv = [cols.join(","), ...results.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n");
  const csvPath = path.join(opts.outDir, `prospects-${stamp}.csv`);
  await writeFile(csvPath, csv + "\n");
  const kept = results.filter((r) => r.keep);
  const mailsPath = path.join(opts.outDir, `mails-${stamp}.txt`);
  await writeFile(mailsPath, kept.map(mail).join("\n" + "=".repeat(72) + "\n\n"));
  console.log(`\n${kept.length} kept of ${results.length}. CSV: ${csvPath}  Mails: ${mailsPath}`);
  console.log(`After sending, add each domain to ${contactedFile} so it is never contacted twice.`);
}

await main();
