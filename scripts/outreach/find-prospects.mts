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
 * Options: --out prospects (folder), --max-age-months 12, --min-pages 300, --min-per-day 3, --concurrency 4
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { cleanDomain, fromDataForSeo, inspectProspect, outreachBody, outreachSubject, type Prospect } from "../../src/lib/outreach/prospect";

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
  maxAgeMonths: Number(arg("max-age-months") ?? 12),
  minPages: Number(arg("min-pages") ?? 300),
  minPerDay: Number(arg("min-per-day") ?? 3),
  concurrency: Number(arg("concurrency") ?? 4),
};

// --- output ----------------------------------------------------------------------

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function mail(p: Prospect): string {
  return `To: ${p.email}\nSubject: ${outreachSubject(p)}\n\n${outreachBody(p)}`;
}

async function main() {
  const domains = new Set<string>();
  if (opts.domainsFile) {
    for (const line of (await readFile(opts.domainsFile, "utf8")).split(/\r?\n/)) {
      const d = cleanDomain(line);
      if (d) domains.add(d);
    }
  }
  if (opts.dataforseo > 0) {
    const r = await fromDataForSeo(opts.dataforseo, opts);
    console.log(`DataForSEO: ${r.domains.length} domains, cost ${r.cost.toFixed(2)} $`);
    for (const d of r.domains) domains.add(d);
  }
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
          const p = await inspectProspect(d, opts);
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
