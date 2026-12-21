// Compares two Claude models on the same pages of 1 or 2 small sites (30 pages each, crawled once):
// page verdicts, score, signals, plan, tokens and cost. Costs about $0.30-0.60 per site.
// Run from the repo with ANTHROPIC_API_KEY in .env.local:
//   set -a; . ./.env.local; set +a
//   npx tsx --conditions=react-server scripts/compare-models.mts site-a.com site-b.com > compare.json
// Stats writes to Firestore fail quietly without credentials; that's fine here.
const MODELS = (process.env.COMPARE_MODELS ?? "claude-opus-5-5,claude-opus-5-6").split(",");
const hosts = process.argv.slice(2);
if (!hosts.length || hosts.length > 2) {
  console.error("usage: compare-models.mts <site> [<site>] (2 sites at most)");
  process.exit(1);
}
const { discoverSite, fetchPage, spreadSample } = await import("../src/lib/check/crawl");
const { computeMetrics } = await import("../src/lib/check/metrics");
const { judgePages, buildSummaryInput, synthesize } = await import("../src/lib/deep/analyze");
const MAX = 30;
const out: Record<string, unknown> = {};
for (const host of hosts) {
  const site = await discoverSite(new URL(`https://${host}/`));
  const urls = spreadSample(site.pool, MAX - 1);
  const pages = (await Promise.all(urls.map((u) => fetchPage(u, site.origin, 10000)))).flatMap((r) => (r.page ? [r.page] : []));
  console.error(host, "sitemap", site.sitemapUrlCount, "pages", pages.length + 1);
  const metrics = computeMetrics({ origin: site.origin, homepage: site.homepage, pages, knownPageCount: null, sitemapUrlCount: site.sitemapUrlCount, sitemapSample: [], robotsBlocked: site.robotsBlocked });
  for (const model of MODELS) {
    process.env.DEEP_REPORT_MODEL = model;
    const t0 = Date.now();
    const all = [site.homepage, ...pages];
    const batches = [];
    for (let i = 0; i < all.length; i += 15) batches.push(all.slice(i, i + 15));
    const judged = await Promise.all(batches.map((b) => judgePages(site.homepage, b)));
    const verdicts = judged.flatMap((j) => j.verdicts);
    const byUrl = new Map(verdicts.map((v) => [v.url, v]));
    const input = buildSummaryInput(site.origin, site.homepage, all.map((p) => ({ page: p, verdict: byUrl.get(p.url) })), metrics, [], undefined,
      { sitemapStatus: site.sitemapStatus, pagesPlanned: all.length, pagesNotLoaded: {} });
    const { analysis, usage } = await synthesize(input, new Set(all.map((p) => p.url)), []);
    const judgeUsage = judged.reduce((a, j) => ({ input: a.input + j.usage.input, output: a.output + j.usage.output }), { input: 0, output: 0 });
    const tokens = { input: judgeUsage.input + usage.input, output: judgeUsage.output + usage.output };
    const quality: Record<string, number> = {};
    for (const v of verdicts) quality[v.quality] = (quality[v.quality] ?? 0) + 1;
    out[`${host} ${model}`] = {
      seconds: Math.round((Date.now() - t0) / 1000), tokens, usd: +((tokens.input * 4 + tokens.output * 20) / 1e6).toFixed(3),
      quality, riskScore: analysis.riskScore, riskLevel: analysis.riskLevel,
      signals: Object.fromEntries(analysis.signals.map((s) => [s.id, `${s.level} ${s.score}`])),
      summary: analysis.summary, actions: analysis.actions.map((a) => `[${a.priority}] ${a.title}`),
      verdicts: Object.fromEntries(verdicts.map((v) => [v.url, v.quality])),
    };
  }
}
console.log(JSON.stringify(out, null, 1));
