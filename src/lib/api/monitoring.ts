import "server-only";
import { publicDrop } from "@/lib/traffic-drop/analyze";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { humanize } from "@/lib/check/labels";
import { actionId } from "@/lib/deep/actions";
import { reviewOf } from "@/lib/deep/review";
import { tracesOf } from "@/lib/deep/traces";
import { publicStatus } from "@/lib/deep/status";
import type { DeepReport } from "@/lib/deep/types";
import { db } from "@/lib/firebase-admin";
import { addCustomerSite, AddSiteError, roomLeft } from "@/lib/monitoring/add-site";
import { verificationOf } from "@/lib/monitoring/check-view";
import { checkViews } from "@/lib/monitoring/check-views";
import { checksFor } from "@/lib/monitoring/checks";
import { autoChecksEnabled, monitoringEnabled } from "@/lib/monitoring/config";
import { reviewedPages } from "@/lib/monitoring/dashboard";
import { lastPasses, siteHistory } from "@/lib/monitoring/history";
import { MAX_REASON, type Mark, type MarkStatus } from "@/lib/monitoring/mark-types";
import { allMarks, marksFor, setMark, UnknownMarkTarget } from "@/lib/monitoring/marks";
import { getMonitoringPlan } from "@/lib/monitoring/plans";
import { deepIdOf, isLive, sitesCol, sitesFor, subscriptionsFor, type MonitoredSite, type MonitoringSubscription } from "@/lib/monitoring/store";
import { site as brand } from "@/lib/site";
import { today, track } from "@/lib/stats";
import { apiError, type ApiContext } from "./http";

// Monitoring through the API and the MCP server. Included in the Monitoring subscription: nothing is
// charged to the API balance. The API key sees the subscription of the same email as its account
// (both come from a Google sign-in), with exactly the rights of the dashboard:
//   - the plan's sites only (1, 3, or 1 XL), paused ones listed but closed;
//   - adding a site uses a place in the plan, like the dashboard (the add-site rules, limits and costs);
//   - marking an action done queues it for the automatic checks, which keep to each site's monthly budget;
//   - no check on demand: nothing here runs Claude by itself.
// Public copy rule: never say how often sites are checked, never promise a result.

/** Mark changes per site per day through the API: an agent looping on a plan stops here, a person never gets close. */
const MARKS_PER_DAY = () => Number(process.env.API_MONITORING_MARKS_PER_DAY ?? 200);
/** Pages listed under each action unless the caller asks for one action or all pages. */
const PAGES_PER_ACTION = 10;
/** Most pages listed in one answer (an XL site has up to 2,500). */
const MAX_PAGES_LISTED = 500;

type Sub = MonitoringSubscription & { id: string };
type Site = MonitoredSite & { id: string };

const iso = (t: Timestamp | null | undefined) => t?.toDate?.().toISOString() ?? null;
const isoMs = (ms: number | null) => (ms ? new Date(ms).toISOString() : null);
const dashboardUrl = (id: string) => `${brand.url}/monitor?site=${id}`;
const reportUrl = (id: string) => `${brand.url}/deep/${id}`;

/** The live subscription of the key's email, or the error to send. */
async function liveSubscription(ctx: ApiContext): Promise<Sub | Response> {
  if (!monitoringEnabled()) return apiError(404, "not_found", "Unknown endpoint. See https://spamlyze.com/docs/api");
  const subs = await subscriptionsFor(ctx.account.email);
  const live = subs.find((s) => isLive(s.status));
  if (live) return live;
  if (subs.some((s) => s.startedAt)) {
    return apiError(
      403,
      "monitoring_ended",
      `The Monitoring subscription of ${ctx.account.email} has ended, so its sites are paused. Subscribe again at ${brand.url}/monitoring`,
    );
  }
  return apiError(
    403,
    "no_monitoring_subscription",
    `There is no Monitoring subscription for ${ctx.account.email}, the email of this API key's account. Monitoring tools are included in the subscription: ${brand.url}/monitoring (sign in with the same Google account).`,
  );
}

function serializeSubscription(sub: Sub, sites: Site[]) {
  const plan = getMonitoringPlan(sub.plan);
  const active = sites.filter((s) => s.status === "active").length;
  return {
    plan: sub.plan,
    planName: plan?.name ?? sub.plan,
    status: sub.status,
    sites: { included: sub.sites, active, roomLeft: roomLeft(sub, sites) },
    pagesPerSite: sub.pagesPerSite,
    renewsAt: sub.cancelAtPeriodEnd ? null : iso(sub.currentPeriodEnd),
    endsAt: sub.cancelAtPeriodEnd ? iso(sub.currentPeriodEnd) : null,
    notice:
      sub.status === "past_due"
        ? `The last payment failed. The sites stay under watch while the card is retried: update it at ${brand.url}/monitoring/subscribe`
        : sub.cancelAtPeriodEnd
          ? "The subscription is cancelled and ends at endsAt: the sites are paused then."
          : null,
    manageUrl: `${brand.url}/monitoring/subscribe`,
  };
}

type Counts = { total: number; todo: number; done: number; verified: number; notApplicable: number };

/** One site as listed: its latest analysis and how far the plan is. */
async function siteSummary(s: Site, report: DeepReport | null) {
  const deepId = deepIdOf(s);
  const a = report?.status === "done" ? report.analysis : undefined;
  let counts: Counts | null = null;
  let passes: { last: number | null; lastFull: number | null } = { last: null, lastFull: null };
  if (s.status === "active") {
    passes = lastPasses(await siteHistory(s));
    if (a && report) {
      const ids = a.actions.map(actionId);
      const every = await allMarks(s.id);
      const { actions: marks } = await marksFor(s.id, ids, []);
      const views = checkViews(every, await checksFor(s.id, every), report);
      counts = {
        total: ids.length,
        todo: ids.filter((id) => !marks[id] || views[id]?.foundAgain).length,
        done: ids.filter((id) => marks[id]?.status === "done" && !views[id]?.foundAgain).length,
        verified: ids.filter((id) => marks[id]?.status === "done" && views[id]?.status === "confirmed" && !views[id]?.foundAgain).length,
        notApplicable: ids.filter((id) => marks[id]?.status === "not_applicable").length,
      };
    }
  }
  return {
    id: s.id,
    domain: s.domain,
    status: s.status,
    pausedReason: s.status === "paused" ? (s.pausedReason ?? null) : null,
    maxPages: s.maxPages,
    analysis: !report ? null : { status: report.status, reportId: deepId, finishedAt: iso(report.finishedAt) },
    riskScore: s.status === "active" ? (a?.riskScore ?? null) : null,
    riskLevel: s.status === "active" ? (a?.riskLevel ?? null) : null,
    actions: counts,
    lastCheckAt: isoMs(passes.last),
    lastFullCheckAt: isoMs(passes.lastFull),
    dashboardUrl: dashboardUrl(s.id),
  };
}

async function reportOf(s: Site): Promise<DeepReport | null> {
  const id = deepIdOf(s);
  if (!id) return null;
  const snap = await db().collection("deepReports").doc(id).get();
  return snap.exists ? (snap.data() as DeepReport) : null;
}

/** GET /v1/monitoring/sites: the subscription and its sites. */
export async function listMonitoredSites(ctx: ApiContext): Promise<Response> {
  const sub = await liveSubscription(ctx);
  if (sub instanceof Response) return sub;
  const sites = (await sitesFor(sub.id)).sort((x, y) => (x.addedAt?.toMillis() ?? 0) - (y.addedAt?.toMillis() ?? 0));
  const list = await Promise.all(sites.map(async (s) => siteSummary(s, await reportOf(s))));
  await track({ apiMonitoringCalls: 1 });
  return Response.json({
    object: "monitoring",
    subscription: serializeSubscription(sub, sites),
    sites: list,
    next:
      list.length === 0
        ? "No site yet: add one with POST /v1/monitoring/sites (MCP: add_monitored_site). Ask the user which site first: a site can't be removed or swapped afterwards."
        : "Read a site's action plan with GET /v1/monitoring/sites/{id} (MCP: get_action_plan).",
  });
}

/**
 * The site a request names: its id or its domain ("example.com", "https://www.example.com/" too).
 * Without one, the subscription's only active site. Paused sites are refused like on the dashboard.
 */
async function resolveSite(ctx: ApiContext, ref: unknown): Promise<{ sub: Sub; site: Site; sites: Site[] } | Response> {
  const sub = await liveSubscription(ctx);
  if (sub instanceof Response) return sub;
  const sites = await sitesFor(sub.id);
  const active = sites.filter((s) => s.status === "active");
  let site: Site | undefined;
  if (ref == null || ref === "") {
    if (active.length !== 1) {
      return apiError(
        400,
        "site_required",
        active.length
          ? `This subscription follows ${active.length} sites (${active.map((s) => s.domain).join(", ")}): say which one with its id or domain.`
          : "This subscription has no active site yet. Add one first (POST /v1/monitoring/sites, MCP: add_monitored_site).",
      );
    }
    site = active[0];
  } else if (typeof ref === "string" && ref.length <= 300) {
    const raw = ref.trim();
    const domain = raw.toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "").replace(/^www\./, "");
    site = sites.find((s) => s.id === raw) ?? sites.find((s) => s.domain === domain);
  }
  if (!site) {
    return apiError(404, "site_not_found", `This subscription doesn't follow that site. Followed: ${sites.map((s) => s.domain).join(", ") || "none yet"}.`);
  }
  if (site.status !== "active") {
    return apiError(
      409,
      "site_paused",
      site.pausedReason === "plan_limit"
        ? `${site.domain} is paused: the current plan has no room for it. Change plan at ${brand.url}/monitoring/subscribe`
        : `${site.domain} is paused because the subscription ended.`,
    );
  }
  return { sub, site, sites };
}

type PageOut = {
  url: string;
  quality: string;
  problem: string;
  signals: string[];
  clicks?: { before: number; after: number };
  /** What the owner said about this page. */
  status: "todo" | "done" | "not_applicable";
  reason?: string;
};

const markOut = (m: Mark | undefined): { status: "todo" | MarkStatus; reason?: string } =>
  m ? { status: m.status, ...(m.reason ? { reason: m.reason } : {}) } : { status: "todo" };

/** GET /v1/monitoring/sites/{site}: the action plan of the site's latest analysis, with what was marked and verified. */
export async function getActionPlan(ctx: ApiContext, ref: unknown, opts: { actionId?: unknown; allPages?: boolean } = {}): Promise<Response> {
  const found = await resolveSite(ctx, ref);
  if (found instanceof Response) return found;
  const { site, sub, sites } = found;
  const report = await reportOf(site);
  const summary = await siteSummary(site, report);
  const deepId = deepIdOf(site);
  await track({ apiMonitoringCalls: 1 });
  if (!report || !deepId || report.status !== "done" || !report.analysis) {
    const running = report?.status === "running" || report?.status === "awaiting_payment";
    return Response.json({
      object: "monitoring_site",
      site: summary,
      subscription: serializeSubscription(sub, sites),
      progress: report ? publicStatus(report) : null,
      actions: [],
      pagesToReview: [],
      next: running && report?.finishedAt
        ? `The action plan of ${site.domain} is being updated with new Search Console data. Ask again in a few minutes (free).`
        : running
        ? `The first analysis of ${site.domain} is running: the action plan shows up when it is done. Ask again in a few minutes (free).`
        : `There is no finished analysis for ${site.domain}. Questions: ${brand.contactEmail}`,
    });
  }
  const a = report.analysis;
  const { byAction, update } = reviewOf(report, await reviewedPages(deepId));
  const { groups, others } = byAction();
  const ids = a.actions.map(actionId);
  if (opts.actionId != null && (typeof opts.actionId !== "string" || !ids.includes(opts.actionId))) {
    return apiError(404, "action_not_found", `No action with this id in the latest plan of ${site.domain}. Ids: ${ids.join(", ")}.`);
  }
  const allUrls = [...[...groups.values()].flat(), ...others].map((p) => p.url);
  const marks = await marksFor(site.id, ids, allUrls);
  const every = await allMarks(site.id);
  const views = checkViews(every, await checksFor(site.id, every), report);
  const verifying = autoChecksEnabled();
  let listed = 0;
  const pageOut = (p: { url: string; quality: string; note: string; signals: string[]; loss?: { before: number; after: number } }): PageOut => ({
    url: p.url,
    quality: p.quality,
    problem: p.note,
    signals: p.signals,
    ...(p.loss ? { clicks: p.loss } : {}),
    ...markOut(marks.pages[p.url]),
  });
  const take = <T,>(list: T[], max: number) => {
    const n = Math.max(0, Math.min(list.length, max, MAX_PAGES_LISTED - listed));
    listed += n;
    return list.slice(0, n);
  };

  const actions = a.actions
    .map((t, i) => ({ t, id: actionId(t, i) }))
    .filter(({ id }) => opts.actionId == null || id === opts.actionId)
    .map(({ t, id }) => {
      const pages = groups.get(id) ?? [];
      const mark = marks.actions[id];
      const view = views[id];
      const v = mark?.status === "done" ? verificationOf(pages.map((p) => p.url), marks.pages, view, verifying) : null;
      const shown = take(pages, opts.actionId != null || opts.allPages ? pages.length : PAGES_PER_ACTION);
      return {
        id,
        title: t.title,
        priority: t.priority,
        effort: t.effort,
        why: humanize(t.why),
        steps: t.steps,
        affectedPattern: t.affectedPattern || null,
        // Ticked before the latest analysis, which still finds it: back to do.
        ...(view?.foundAgain ? { status: "todo" as const, foundAgainAfterDone: true } : markOut(mark)),
        verification: v ? { state: v.state, label: v.label, detail: v.detail } : null,
        pagesTotal: pages.length,
        pages: shown.map(pageOut),
      };
    });
  const pagesToReview = opts.actionId != null ? [] : take(others, opts.allPages ? others.length : PAGES_PER_ACTION).map(pageOut);
  const truncated = actions.some((x) => x.pages.length < x.pagesTotal) || (opts.actionId == null && pagesToReview.length < others.length);
  return Response.json({
    object: "monitoring_site",
    site: summary,
    subscription: serializeSubscription(sub, sites),
    report: {
      id: deepId,
      url: reportUrl(deepId),
      finishedAt: iso(report.finishedAt),
      pagesAnalyzed: report.pagesAnalyzed ?? null,
      summary: humanize(a.summary),
      clicksMeasuredAround: update ?? null,
    },
    /** Beyond the pages: one line each, only for what the report could look at. */
    otherSpamTraces: tracesOf(report),
    searchConsole: { connected: Boolean(report.gsc), importedAt: report.gsc?.importedAt ?? null, trafficDrop: report.gsc?.trafficDrop ? publicDrop(report.gsc.trafficDrop) : null },
    /** Likely causes of a drop that is still there, and how hard it looks to win back. An estimate. */
    trafficDiagnosis: a.trafficDiagnosis ?? null,
    actions,
    pagesToReview,
    pagesToReviewTotal: others.length,
    truncated,
    next:
      (truncated ? "Some page lists are cut: ask for one action (actionId) or for all pages. " : "") +
      "Fix the site, then mark each action done (POST /v1/monitoring/sites/{site}/actions/{actionId}, MCP: mark_action): Spamlyze then reloads its pages and checks the fix. Never mark an action done that wasn't fixed.",
  });
}

/** Counts one mark change of a site for today, or says it is over the daily limit. */
async function takeMarkChange(siteId: string): Promise<boolean> {
  const ref = db().collection("rateLimits").doc(`monitoring_marks_${siteId}_${today()}`);
  return db().runTransaction(async (tx) => {
    const count = ((await tx.get(ref)).get("count") as number) ?? 0;
    if (count >= MARKS_PER_DAY()) return false;
    tx.set(ref, { count: FieldValue.increment(1), expiresAt: Timestamp.fromMillis(Date.now() + 2 * 86_400_000) }, { merge: true });
    return true;
  });
}

const STATUSES = ["done", "not_applicable", "todo"] as const;
type StatusIn = (typeof STATUSES)[number];

/** The checks shared by actions and pages. Returns the parsed status, or the error to send. */
function readStatus(status: unknown, reason: unknown, kind: "action" | "page"): { status: MarkStatus | null; reason?: string } | Response {
  if (typeof status !== "string" || !(STATUSES as readonly string[]).includes(status)) {
    return apiError(400, "invalid_status", 'status must be "done", "not_applicable" or "todo" (todo clears the mark).');
  }
  if (reason != null && (typeof reason !== "string" || reason.length > MAX_REASON)) {
    return apiError(400, "invalid_reason", `reason must be a string of at most ${MAX_REASON} characters.`);
  }
  const text = typeof reason === "string" ? reason.trim() : "";
  if (kind === "action" && status === "not_applicable" && !text) {
    return apiError(400, "reason_required", "Say why the action doesn't apply to this site (reason): it is kept with the action and read by the next analysis.");
  }
  return { status: (status as StatusIn) === "todo" ? null : (status as MarkStatus), ...(text ? { reason: text } : {}) };
}

/** POST /v1/monitoring/sites/{site}/actions/{actionId} {"status": "done" | "not_applicable" | "todo", "reason"} */
export async function markAction(ctx: ApiContext, ref: unknown, id: unknown, body: { status?: unknown; reason?: unknown }): Promise<Response> {
  const found = await resolveSite(ctx, ref);
  if (found instanceof Response) return found;
  if (typeof id !== "string" || !id || id.length > 100) return apiError(400, "action_required", "Give the action's id, as get_action_plan lists it.");
  const parsed = readStatus(body.status, body.reason, "action");
  if (parsed instanceof Response) return parsed;
  if (!(await takeMarkChange(found.site.id))) {
    return apiError(429, "too_many_changes", `Too many changes on ${found.site.domain} today (${MARKS_PER_DAY()}). Please try again tomorrow.`);
  }
  try {
    await setMark(found.site, { kind: "action", ref: id, ...parsed });
  } catch (err) {
    if (err instanceof UnknownMarkTarget) return apiError(404, "action_not_found", "No action with this id in the site's latest plan. Read the plan again.");
    throw err;
  }
  await track({ apiMonitoringCalls: 1 });
  // The action as the plan now shows it, so the agent sees what happens next.
  return getActionPlan(ctx, found.site.id, { actionId: id });
}

/** POST /v1/monitoring/sites/{site}/pages {"url", "status", "reason"}: one page of the plan, or a page to review. */
export async function markPage(ctx: ApiContext, ref: unknown, body: { url?: unknown; status?: unknown; reason?: unknown }): Promise<Response> {
  const found = await resolveSite(ctx, ref);
  if (found instanceof Response) return found;
  if (typeof body.url !== "string" || !body.url || body.url.length > 2000) return apiError(400, "url_required", "Give the page's url, exactly as the plan lists it.");
  const parsed = readStatus(body.status, body.reason, "page");
  if (parsed instanceof Response) return parsed;
  if (!(await takeMarkChange(found.site.id))) {
    return apiError(429, "too_many_changes", `Too many changes on ${found.site.domain} today (${MARKS_PER_DAY()}). Please try again tomorrow.`);
  }
  try {
    await setMark(found.site, { kind: "page", ref: body.url, ...parsed });
  } catch (err) {
    if (err instanceof UnknownMarkTarget) return apiError(404, "page_not_found", "This page isn't in the site's latest analysis. Use the url exactly as the plan lists it.");
    throw err;
  }
  await track({ apiMonitoringCalls: 1 });
  return Response.json({ object: "page_mark", site: found.site.domain, url: body.url, ...markOut(parsed.status ? { status: parsed.status, reason: parsed.reason ?? null } : undefined) });
}

/** GET /v1/monitoring/sites/{site}/history?limit=&since=: full analyses and action checks, newest first. */
export async function getMonitoringHistory(ctx: ApiContext, ref: unknown, opts: { limit?: unknown; since?: unknown } = {}): Promise<Response> {
  const found = await resolveSite(ctx, ref);
  if (found instanceof Response) return found;
  const limit = Math.min(100, Math.max(1, Number(opts.limit) || 20));
  const since = typeof opts.since === "string" && opts.since ? Date.parse(opts.since) : NaN;
  if (typeof opts.since === "string" && opts.since && Number.isNaN(since)) return apiError(400, "invalid_since", "since must be a date, e.g. 2026-12-20T00:00:00Z.");
  const all = await siteHistory(found.site);
  const entries = all.filter((h) => Number.isNaN(since) || h.at > since).slice(0, limit);
  await track({ apiMonitoringCalls: 1 });
  return Response.json({
    object: "monitoring_history",
    site: found.site.domain,
    entries: entries.map((h) =>
      h.kind === "full"
        ? {
            type: "full_analysis",
            at: isoMs(h.at),
            reportId: h.id,
            reportUrl: reportUrl(h.id),
            running: h.running,
            unchanged: h.unchanged,
            first: h.first,
            riskScore: h.score,
            riskLevel: h.level,
            previousRiskScore: h.previousScore,
            pagesAnalyzed: h.pages,
          }
        : { type: "action_check", at: isoMs(h.at), action: h.action, result: h.status, totalPages: h.totalPages, pages: h.pages },
    ),
    hasMore: all.filter((h) => Number.isNaN(since) || h.at > since).length > entries.length,
  });
}

/** POST /v1/monitoring/sites {"url"}: adds a site to the plan, exactly as the dashboard does. */
export async function addMonitoredSite(ctx: ApiContext, url: unknown): Promise<Response> {
  const sub = await liveSubscription(ctx);
  if (sub instanceof Response) return sub;
  if (typeof url !== "string" || !url.trim()) return apiError(400, "url_required", 'Send {"url": "example.com"}.');
  let id: string;
  try {
    id = await addCustomerSite(ctx.account.email, url);
  } catch (err) {
    if (err instanceof AddSiteError) return apiError(409, "cannot_add_site", err.message);
    throw err;
  }
  const site = { ...((await sitesCol().doc(id).get()).data() as MonitoredSite), id };
  await track({ apiMonitoringCalls: 1 });
  return Response.json(
    {
      object: "monitoring_site",
      site: await siteSummary(site, await reportOf(site)),
      next: "The site's first analysis takes 5 to 30 minutes (or the Deep Report already bought for it is used). Then read its plan with get_action_plan.",
    },
    { status: 201 },
  );
}
