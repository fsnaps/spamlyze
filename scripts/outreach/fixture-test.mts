// Offline run of find-prospects against fake sites (no network): node DNS + fetch are mocked.
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";
import { writeFileSync } from "node:fs";

dns.promises.lookup = (async () => [{ address: "93.184.216.34", family: 4 }]) as never;
syncBuiltinESMExports();

const now = Date.now();
const iso = (daysAgo: number) => new Date(now - daysAgo * 86_400_000).toISOString();
const urls = (host: string, n: number) =>
  Array.from({ length: n }, (_, i) => `<url><loc>https://${host}/best-thing-${i}/</loc><lastmod>${iso(i % 90)}</lastmod></url>`).join("");

const pages: Record<string, string> = {
  "https://young-aff.com/robots.txt": "User-agent: *\nSitemap: https://young-aff.com/sitemap_index.xml",
  "https://young-aff.com/sitemap_index.xml": `<sitemapindex><sitemap><loc>https://young-aff.com/post-sitemap.xml</loc></sitemap><sitemap><loc>https://young-aff.com/post-sitemap2.xml</loc></sitemap><sitemap><loc>https://young-aff.com/category-sitemap.xml</loc></sitemap></sitemapindex>`,
  "https://young-aff.com/post-sitemap.xml": `<urlset>${urls("young-aff.com", 1000)}</urlset>`,
  "https://young-aff.com/post-sitemap2.xml": `<urlset>${urls("young-aff.com", 1400).replace(/best-thing/g, "top-pick")}</urlset>`,
  "https://young-aff.com/category-sitemap.xml": `<urlset>${urls("young-aff.com", 50).replace(/best-thing/g, "cat")}</urlset>`,
  "https://young-aff.com/": `<html lang="en-US"><title>Young Aff</title><body><a href="/contact-us/">Contact</a><a href="https://www.amazon.com/dp/B0?tag=yaff-20">Buy</a></body></html>`,
  "https://young-aff.com/contact-us/": `<html><body>Write to <a href="/cdn-cgi/l/email-protection" data-cfemail="${cf("hello@young-aff.com")}">[email protected]</a> or jane.doe@gmail.com</body></html>`,
  "https://old-site.com/robots.txt": "",
  "https://old-site.com/sitemap.xml": `<urlset>${urls("old-site.com", 500)}</urlset>`,
  "https://small-de.de/sitemap.xml": `<urlset>${urls("small-de.de", 20)}</urlset>`,
};
const rdap: Record<string, string> = { "young-aff.com": iso(120), "old-site.com": iso(3000), "small-de.de": iso(30) };

function cf(email: string): string {
  const key = 0x42;
  return key.toString(16).padStart(2, "0") + [...email].map((c) => (c.charCodeAt(0) ^ key).toString(16).padStart(2, "0")).join("");
}

globalThis.fetch = (async (input: string | URL) => {
  const url = input.toString();
  const r = /^https:\/\/rdap\.org\/domain\/(.+)$/.exec(url);
  if (r) return Response.json({ events: [{ eventAction: "registration", eventDate: rdap[r[1]] }] });
  const body = pages[url];
  return body === undefined ? new Response("nf", { status: 404 }) : new Response(body, { status: 200 });
}) as typeof fetch;

writeFileSync("/tmp/ptest/domains.txt", "young-aff.com\nhttps://www.old-site.com/\nsmall-de.de\n");
process.argv.push("--domains", "/tmp/ptest/domains.txt", "--out", "/tmp/ptest/out");
const script = "./find-prospects.mts";
await import(script);
