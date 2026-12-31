import "server-only";
import { recordApiClaudeCost } from "@/lib/api/costs";
import { randomBytes } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { db } from "@/lib/firebase-admin";
import { analyze, type Analysis } from "./analyze";
import { crawl } from "./crawl";
import { domainHistory, type DomainHistory } from "./domain-history";
import { computeMetrics, type Metrics } from "./metrics";
import { cachedCheck, takeQuota } from "./guard";
import { priorSiteCheck } from "./history";
import { notifyAdmin } from "@/lib/notify";
import { site } from "@/lib/site";
import { track } from "@/lib/stats";
import { recordRiskScore } from "./benchmark";
import { saveCheckInput } from "./calibration";

export type StoredCheck = {
  domain: string;
  url: string;
  createdAt: FirebaseFirestore.Timestamp;
  pagesAnalyzed: number;
  robotsBlocked: boolean;
  metrics: Metrics;
  analysis: Analysis | null;
  model: string;
  source?: "site" | "api";
  accountId?: string;
  /** What the Internet Archive kept of the homepage (since 2026-12-29). */
  domainHistory?: DomainHistory;
};

const HISTORY_BUDGET_MS = 15_000;

export const domainOf = (url: URL) => url.hostname.toLowerCase().replace(/^www\./, "");

/**
 * Runs (or reuses) a quick check for the free site and returns its id. `cached` is true when an
 * earlier result is served again: any check of the domain from the last 24 h, or, after that, the
 * latest one run from the site in the last year (the free check runs once per site per year). Throws user-facing errors.
 */
export async function runQuickCheck(url: URL, ip: string): Promise<{ id: string; cached: boolean }> {
  const domain = domainOf(url);
  const cached = (await cachedCheck(domain)) ?? (await priorSiteCheck(domain));
  if (cached) {
    await track({ quickChecksCached: 1 });
    return { id: cached, cached: true };
  }
  const giveBack = await takeQuota(ip);
  try {
    return { id: await executeQuickCheck(url), cached: false };
  } catch (err) {
    // Site down, firewall, analysis failure: nothing came out of it, the try isn't counted.
    await giveBack();
    throw err;
  }
}

/**
 * Crawls, analyzes and stores a new quick check, without any quota or cache check (the caller
 * decides). `api` marks checks paid for through the public API.
 */
export async function executeQuickCheck(url: URL, api?: { accountId: string }): Promise<string> {
  const domain = domainOf(url);
  // The domain's past (Wayback Machine) is read while the site is crawled: no extra wait.
  const [result, history] = await Promise.all([crawl(url), domainHistory(domain, HISTORY_BUDGET_MS)]);
  const metrics = computeMetrics(result);
  const ai = result.robotsBlocked ? null : await analyze(result, metrics, history);

  const id = randomBytes(9).toString("base64url");
  await db()
    .collection("checks")
    .doc(id)
    .set({
      domain,
      url: result.origin,
      createdAt: FieldValue.serverTimestamp(),
      pagesAnalyzed: metrics.pagesAnalyzed,
      robotsBlocked: result.robotsBlocked,
      metrics,
      analysis: ai?.analysis ?? null,
      model: ai?.model ?? "",
      usage: ai?.usage ?? null,
      domainHistory: history,
      source: api ? "api" : "site",
      ...(api ? { accountId: api.accountId } : {}),
    });
  // A check blocked by robots.txt is not reused: once the owner fixes the file, the next check runs for real.
  if (!result.robotsBlocked) {
    await db().collection("checkCache").doc(domain).set({ checkId: id, createdAt: FieldValue.serverTimestamp() });
  }

  const opus = ai?.model.includes("opus");
  await Promise.all([
    saveCheckInput(id, result),
    api && ai ? recordApiClaudeCost(api.accountId, ai.model, ai.usage) : null,
    ai ? recordRiskScore(domain, ai.analysis.riskScore) : null,
    track({
      [api ? "apiQuickChecks" : "quickChecks"]: 1,
      [opus ? "opusInputTokens" : "haikuInputTokens"]: ai?.usage.input ?? 0,
      [opus ? "opusOutputTokens" : "haikuOutputTokens"]: ai?.usage.output ?? 0,
    }),
    notifyAdmin(
      "quick_check",
      `${api ? "API " : ""}Quick Check: ${domain}${ai ? ` · ${ai.analysis.riskScore}/100` : ""}`,
      [
        `Site: ${result.origin}`,
        ai ? `Risk: ${ai.analysis.riskScore}/100 (${ai.analysis.riskLevel})` : "Blocked by robots.txt",
        `Pages sampled: ${metrics.pagesAnalyzed}`,
        ...(api ? [`API account: ${api.accountId}`] : []),
      ],
      `${site.url}/report/${id}`,
    ),
  ]);
  return id;
}

export async function getCheck(id: string): Promise<StoredCheck | null> {
  if (!/^[A-Za-z0-9_-]{6,32}$/.test(id)) return null;
  const snap = await db().collection("checks").doc(id).get();
  return snap.exists ? (snap.data() as StoredCheck) : null;
}
