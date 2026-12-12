import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { db } from "@/lib/firebase-admin";
import type { CrawlResult, PageData } from "./crawl";
import type { GscData } from "@/lib/gsc/data";

/**
 * Data kept to calibrate the risk score later: the exact pages a Quick Check read (so a new
 * scoring version can be replayed on the site as it was, not as it is months later), and a
 * small anonymous summary of each Search Console import (did the site lose traffic after each
 * update?). Never shown to visitors, never read site by site: only used in aggregate.
 */

/** checkInputs/{checkId}: what the Quick Check crawled, as given to the model. */
const inputs = () => db().collection("checkInputs");

/** Firestore documents are capped at 1 MiB: keep well under it. */
const MAX_BYTES = 800_000;
const MAX_LINKS_PER_PAGE = 50;

function trimPage(p: PageData, links: number): PageData {
  return p.externalLinks.length > links ? { ...p, externalLinks: p.externalLinks.slice(0, links) } : p;
}

/** Saves the crawl of a Quick Check. Never throws: it must not break a check. */
export async function saveCheckInput(checkId: string, crawl: CrawlResult): Promise<void> {
  try {
    let doc = {
      origin: crawl.origin,
      homepage: crawl.homepage,
      pages: crawl.pages,
      sitemapUrlCount: crawl.sitemapUrlCount,
      knownPageCount: crawl.knownPageCount,
      sitemapSample: crawl.sitemapSample,
      robotsBlocked: crawl.robotsBlocked,
    };
    if (JSON.stringify(doc).length > MAX_BYTES) {
      doc = {
        ...doc,
        homepage: trimPage(doc.homepage, MAX_LINKS_PER_PAGE),
        pages: doc.pages.map((p) => trimPage(p, MAX_LINKS_PER_PAGE)),
        sitemapSample: doc.sitemapSample.slice(0, 500),
      };
    }
    if (JSON.stringify(doc).length > MAX_BYTES) {
      doc = { ...doc, homepage: trimPage(doc.homepage, 0), pages: doc.pages.map((p) => trimPage(p, 0)) };
    }
    await inputs()
      .doc(checkId)
      .set({ ...doc, createdAt: FieldValue.serverTimestamp() });
  } catch (err) {
    console.error("check input write failed", checkId, err instanceof Error ? err.message : err);
  }
}

export type GscUpdateSummary = {
  name: string;
  kind: string;
  start: string;
  end: string | null;
  verdict: "hit" | "possible" | "stable" | "gain";
  /** Daily clicks after vs before, as a ratio change: -0.35 is a 35% drop. */
  clicksChange: number;
  impressionsChange: number;
};

/**
 * What a Quick Check keeps from a Search Console import once the import itself expires:
 * the verdict and the relative change for each update, no clicks, pages or queries.
 */
export function gscSummary(gsc: GscData): { importedAt: string; updates: GscUpdateSummary[] } {
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return {
    importedAt: gsc.importedAt,
    updates: gsc.updates.map((u) => ({
      name: u.name,
      kind: u.kind,
      start: u.start,
      end: u.end,
      verdict: u.verdict,
      clicksChange: r(u.clicksChange),
      impressionsChange: r(u.impressionsChange),
    })),
  };
}

/**
 * All-time counts for /admin: distinct sites with a risk score (Quick Check or delivered Deep
 * Report), and how many of them carry a label to calibrate against (owner's answer, Search Console).
 */
export async function calibrationCounts(): Promise<{ sites: number; answered: number; withGsc: number }> {
  const [checks, deeps, answers] = await Promise.all([
    db().collection("checks").select("domain", "analysis.riskScore", "gscConnectedAt").get(),
    db().collection("deepReports").select("domain", "status", "gsc.importedAt").get(),
    db().collection("hitAnswers").select("domain").get(),
  ]);
  const sites = new Set<string>();
  const withGsc = new Set<string>();
  for (const d of checks.docs) {
    const domain = d.get("domain") as string | undefined;
    if (!domain || d.get("analysis.riskScore") == null) continue;
    sites.add(domain);
    if (d.get("gscConnectedAt")) withGsc.add(domain);
  }
  for (const d of deeps.docs) {
    const domain = d.get("domain") as string | undefined;
    if (!domain || d.get("status") !== "done") continue;
    sites.add(domain);
    if (d.get("gsc.importedAt")) withGsc.add(domain);
  }
  const answered = new Set(answers.docs.map((d) => d.get("domain") as string).filter((x) => x && sites.has(x)));
  return { sites: sites.size, answered: answered.size, withGsc: withGsc.size };
}
