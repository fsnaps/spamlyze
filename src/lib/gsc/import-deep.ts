import "server-only";
import { attachSearchConsole, sitemapUrlsFor } from "@/lib/deep/job";
import { findProperty, importSearchData } from "@/lib/gsc/data";
import { importSearchSignals, inspectionCandidates, inspectUrls } from "@/lib/gsc/signals";
import { getRankingUpdates } from "@/lib/gsc/update-feed";
import { refreshSearchConsole } from "@/lib/monitoring/search-console";
import { track } from "@/lib/stats";

/** Reads everything a Deep Report needs from Search Console, once, and adds it to the report. The caller drops the token. */
export async function importIntoDeep(token: string, id: string, domain: string, siteId?: string) {
  const property = await findProperty(token, domain);
  const { data: gsc, losses } = await importSearchData(token, property, await getRankingUpdates(), { details: true });
  await track({ gscConnected: 1 });
  // Brand searches, suspicious queries and the pages Google showed: read now, the token isn't kept.
  // Extra figures only: the report goes on without them if Search Console refuses.
  const [extra, sitemapUrls] = await Promise.all([
    importSearchSignals(token, property, domain, gsc).catch((err) => {
      console.error("gsc signals failed", id, err instanceof Error ? err.message : err);
      return null;
    }),
    sitemapUrlsFor(id).catch(() => [] as string[]),
  ]);
  // Why sitemap pages get no impression: Google's own verdict on a sample (about 10 seconds at most).
  if (extra && sitemapUrls.length) {
    extra.signals.inspection = await inspectUrls(token, property, inspectionCandidates(sitemapUrls, extra.pages)).catch(() => null);
  }
  // The job crawls and reviews the pages that lost clicks first, and ties the action plan to them.
  const data = extra ? { ...gsc, signals: extra.signals } : gsc;
  if (siteId) return refreshSearchConsole(siteId, id, data, losses, extra?.pages);
  await attachSearchConsole(id, data, losses, extra?.pages);
  return "connected" as const;
}
