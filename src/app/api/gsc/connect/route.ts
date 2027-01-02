import { connection, NextResponse, type NextRequest } from "next/server";
import { parseAcquisition } from "@/lib/ads/source";
import { getCheck } from "@/lib/check/run";
import { getDeepReport, isDeepId } from "@/lib/deep/job";
import { noteGsc } from "@/lib/gsc/activity";
import { authUrl, gscEnabled, makeState, NONCE_COOKIE } from "@/lib/gsc/oauth";
import { reportToConnect } from "@/lib/monitoring/search-console";
import { site } from "@/lib/site";
import { track } from "@/lib/stats";

const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });

/** Starts the Google consent flow for a Deep Report (?deep=), a site on the Monitoring dashboard (?site=), a Quick Check (?check=) or the traffic drop checker (?drop). */
export async function GET(request: NextRequest) {
  // Without this, the build prerenders this handler as a static 404: the OAuth secret only
  // exists at runtime, so gscEnabled() is false at build time and the request is never read.
  await connection();
  if (!gscEnabled()) return notFound();
  const q = request.nextUrl.searchParams;
  if (q.has("drop")) {
    // From a Google Ads visit: the signed state carries it to the callback, to count the connection too.
    const fromAds = !!parseAcquisition(q.get("source"));
    await track({ dropConnectStarts: 1, ...(fromAds && { adsDropConnectStarts: 1 }) });
    return toGoogle(fromAds ? "t~drop~ads" : "t~drop");
  }
  let target: string;
  if (q.get("site")) {
    const siteId = q.get("site")!;
    const report = await reportToConnect(siteId);
    // Signed out, or not their site: the dashboard says what to do.
    if (!report) return NextResponse.redirect(`${site.url}/monitor`);
    if (report === "busy") return NextResponse.redirect(`${site.url}/monitor?site=${siteId}&gsc=busy`);
    target = `d~${report.deepId}~${siteId}`;
  } else if (q.get("deep")) {
    const id = q.get("deep")!;
    const report = isDeepId(id) ? await getDeepReport(id) : null;
    if (!report || report.status === "awaiting_payment") return notFound();
    target = `d~${id}`;
  } else {
    const id = q.get("check") ?? "";
    if (!(await getCheck(id))) return notFound();
    target = `c~${id}`;
  }
  const [kind, id] = target.split("~") as ["c" | "d", string];
  await Promise.all([noteGsc(kind, id, "start"), track({ gscStarts: 1 })]);
  return toGoogle(target);
}

function toGoogle(target: string) {
  const { state, nonce } = makeState(target);
  const res = NextResponse.redirect(authUrl(state));
  res.cookies.set(NONCE_COOKIE, nonce, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 600, path: "/api/gsc" });
  return res;
}
