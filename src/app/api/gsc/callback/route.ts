import { randomBytes } from "node:crypto";
import { Timestamp, FieldValue } from "firebase-admin/firestore";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/firebase-admin";
import { getCheck } from "@/lib/check/run";
import { attachSearchConsole, getDeepReport, sitemapUrlsFor } from "@/lib/deep/job";
import { noteGsc } from "@/lib/gsc/activity";
import { allSitesDaily, findProperty, GscError, importSearchData } from "@/lib/gsc/data";
import { importSearchSignals, inspectionCandidates, inspectUrls } from "@/lib/gsc/signals";
import { getRankingUpdates } from "@/lib/gsc/update-feed";
import { exchangeCode, GSC_SCOPE, NONCE_COOKIE, readState, revoke } from "@/lib/gsc/oauth";
import { refreshSearchConsole } from "@/lib/monitoring/search-console";
import { site } from "@/lib/site";
import { TRAFFIC_DROP_PATH } from "@/lib/spam-signals";
import { HANDOFF_KEY, type Handoff } from "@/lib/traffic-drop/handoff";
import { track } from "@/lib/stats";
import { gscSummary } from "@/lib/check/calibration";

const QUICK_IMPORT_DAYS = 30;

/** Google redirects here after consent: import the data once, then forget the token. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const target = readState(params.get("state"), request.cookies.get(NONCE_COOKIE)?.value);
  // A third part: started from the Monitoring dashboard, for this site (ownership checked by /api/gsc/connect, state signed).
  const [kind, id, siteId] = target?.split("~") ?? [];
  if (kind === "t") return trafficDrop(params);
  if (!id || (kind !== "d" && kind !== "c")) return NextResponse.redirect(`${site.url}/?gsc=expired`);

  const page = siteId ? "/monitor" : kind === "d" ? `/deep/${id}` : `/report/${id}`;
  // A report ordered through the API: the site owner only connects Search Console. They get a
  // confirmation page, not the progress page meant for the buyer.
  const apiReport = !siteId && kind === "d" && (await getDeepReport(id))?.source === "api";
  const back = async (result: "connected" | "figures" | "denied" | "no_property" | "error", extra = siteId ? `&site=${siteId}` : "") => {
    if (result !== "connected" && result !== "figures") await Promise.all([noteGsc(kind, id, result), track({ gscFailed: 1 })]);
    const res = NextResponse.redirect(
      apiReport && result === "connected" ? `${site.url}/deep/${id}/connected` : `${site.url}${page}?gsc=${result}${extra}#search-console`,
    );
    res.cookies.delete({ name: NONCE_COOKIE, path: "/api/gsc" });
    return res;
  };

  const code = params.get("code");
  if (params.get("error") || !code) return back("denied");
  const domain = kind === "d" ? (await getDeepReport(id))?.domain : (await getCheck(id))?.domain;
  if (!domain) return back("error");

  let token: string | null = null;
  try {
    const t = await exchangeCode(code);
    token = t.accessToken;
    if (!t.scope.split(" ").includes(GSC_SCOPE)) return back("denied");
    const property = await findProperty(token, domain);
    const { data: gsc, losses } = await importSearchData(token, property, await getRankingUpdates(), { details: kind === "d" });
    await track({ gscConnected: 1 });
    if (kind === "d") {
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
      if (siteId) return back(await refreshSearchConsole(siteId, id, data, losses, extra?.pages));
      await attachSearchConsole(id, data, losses, extra?.pages);
      return back("connected");
    }
    // Quick Checks are shared by everyone who checks the same domain, so the
    // imported figures live under their own private id, given only to this visitor.
    // The free version keeps the page count but not the list of pages.
    const importId = randomBytes(16).toString("base64url");
    await db()
      .collection("gscImports")
      .doc(importId)
      .set({
        checkId: id,
        gsc: { ...gsc, losers: gsc.losers ? { update: gsc.losers.update, pages: [] } : null },
        expiresAt: Timestamp.fromMillis(Date.now() + QUICK_IMPORT_DAYS * 86_400_000),
      });
    // Admin only: shows which Quick Checks had Search Console connected. gscSummary (verdict and
    // relative change per update, no figures) outlives the 30-day import, to calibrate the score.
    await db()
      .collection("checks")
      .doc(id)
      .update({ gscConnectedAt: FieldValue.serverTimestamp(), gscSummary: gscSummary(gsc) })
      .catch(() => {});
    return back("connected", `&g=${importId}`);
  } catch (err) {
    console.error("gsc import failed", target, err instanceof Error ? err.message : err);
    return back(err instanceof GscError && err.code === "no_property" ? "no_property" : "error");
  } finally {
    if (token) await revoke(token);
  }
}

/**
 * The traffic drop checker: the figures go to the visitor's browser and nowhere else. This answers with
 * a page that leaves them in the tab's own storage, then opens the checker. Nothing is stored here.
 */
async function trafficDrop(params: URLSearchParams) {
  const page = `${site.url}${TRAFFIC_DROP_PATH}`;
  const finish = (res: NextResponse) => {
    res.cookies.delete({ name: NONCE_COOKIE, path: "/api/gsc" });
    return res;
  };
  const back = (result: "denied" | "no_property" | "error") => finish(NextResponse.redirect(`${page}?gsc=${result}`));
  const code = params.get("code");
  if (params.get("error") || !code) return back("denied");
  let token: string | null = null;
  try {
    const t = await exchangeCode(code);
    token = t.accessToken;
    if (!t.scope.split(" ").includes(GSC_SCOPE)) return back("denied");
    const data: Handoff = await allSitesDaily(token);
    await track({ dropConnected: 1 });
    // Inside a script: "<" can't close it, and the two line separators are valid JSON but not always valid JavaScript.
    const json = JSON.stringify(JSON.stringify(data)).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Opening your results</title></head><body><script>
var to=${JSON.stringify(TRAFFIC_DROP_PATH)};try{sessionStorage.setItem(${JSON.stringify(HANDOFF_KEY)},${json});to+="?gsc=connected"}catch(e){to+="?gsc=storage"}location.replace(to)
</script><noscript>Turn on JavaScript to see your results.</noscript></body></html>`;
    return finish(new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } }));
  } catch (err) {
    console.error("traffic drop import failed", err instanceof Error ? err.message : err);
    return back(err instanceof GscError && err.code === "no_property" ? "no_property" : "error");
  } finally {
    if (token) await revoke(token);
  }
}
