import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { getRankingUpdates } from "@/lib/gsc/update-feed";
import { hasPage, updatePath, UPDATES_PATH } from "@/lib/gsc/update-pages";
import { monitoringEnabled } from "@/lib/monitoring/config";
import { site } from "@/lib/site";
import { CHECKER_PATH, PENALTY_PATH, TRAFFIC_DROP_PATH } from "@/lib/spam-signals";

const STATIC = ["", CHECKER_PATH, PENALTY_PATH, TRAFFIC_DROP_PATH, UPDATES_PATH, "/privacy", "/terms", "/legal", "/docs/api", "/docs/mcp"];

/** Rendered per request: one URL per Google update page, so a new update is listed as soon as it's synced. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const updates = (await getRankingUpdates()).filter(hasPage);
  return [
    ...[...STATIC, ...(monitoringEnabled() ? ["/monitoring", "/ai-agents"] : [])].map((path) => ({ url: `${site.url}${path}` })),
    ...updates.map((u) => ({ url: `${site.url}${updatePath(u)}`, lastModified: u.log?.at(-1)?.when ?? u.end ?? u.start })),
  ];
}
