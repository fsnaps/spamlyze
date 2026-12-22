import "server-only";
import { createHash } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { db } from "@/lib/firebase-admin";
import { getMonitoringPlan, type MonitoringPlanId } from "./plans";

// Firestore model of the Monitoring subscription. Stripe is the source of truth for billing:
// subscriptions are mirrored from its webhooks (doc id = Stripe subscription id). Sites belong
// to a subscription and are capped by its plan.
//   monitoringCustomers/{sha256(email)}  one Stripe customer per signed-in email
//   monitoringSubscriptions/{sub_...}    plan, status, period, "no guarantee" acceptance
//   monitoredSites/{auto id}             domain followed, page cap, starting Deep Report

export const customersCol = () => db().collection("monitoringCustomers");
export const subscriptionsCol = () => db().collection("monitoringSubscriptions");
export const sitesCol = () => db().collection("monitoredSites");

export const emailKey = (email: string) => createHash("sha256").update(email.trim().toLowerCase()).digest("hex");

/** Stripe statuses that keep the service on. past_due: Stripe is still retrying the card. */
export const LIVE_STATUSES = ["active", "trialing", "past_due"] as const;
export const isLive = (status: string) => (LIVE_STATUSES as readonly string[]).includes(status);

export type MonitoringSubscription = {
  email: string;
  stripeCustomerId: string;
  plan: MonitoringPlanId;
  /** Stripe subscription status: active, past_due, canceled, incomplete... */
  status: string;
  sites: number;
  pagesPerSite: number;
  currentPeriodEnd: Timestamp | null;
  cancelAtPeriodEnd: boolean;
  /** The "no guarantee" checkbox ticked before paying (text version and time). */
  noGuarantee: { version: string; acceptedAt: Timestamp } | null;
  /** Deep Report the first month discount came from, if any. */
  fromDeepId: string | null;
  firstMonthPercentOff: number;
  /** Set once, the first time the subscription is live: guards the one-time side effects. */
  startedAt?: Timestamp;
  createdAt: Timestamp;
  updatedAt: Timestamp;
};

export type MonitoredSite = {
  subscriptionId: string;
  email: string;
  domain: string;
  /** Pages followed, homepage included (from the plan). */
  maxPages: number;
  /** paused: the subscription ended, or the plan no longer has room for it. */
  status: "active" | "paused";
  pausedReason?: "subscription_ended" | "plan_limit" | null;
  /** Deep Report the site starts from (the one bought before subscribing, or the first one we run). */
  startDeepId: string | null;
  /** Latest finished follow-up report: the one on the dashboard. Absent until there is one. */
  currentDeepId?: string | null;
  /** Last follow-up started, finished or not. */
  followUpDeepId?: string | null;
  /** Our team's note about the site, sent to Claude with each new analysis (memory.ts). */
  memoryNote?: string | null;
  addedAt: Timestamp;
};

/** What we mirror from a Stripe subscription. */
export type SubscriptionSnapshot = {
  id: string;
  customerId: string;
  status: string;
  plan: MonitoringPlanId;
  currentPeriodEnd: number | null;
  cancelAtPeriodEnd: boolean;
  /** When a scheduled cancellation takes effect (seconds). Null when none is scheduled. */
  endsAt: number | null;
  metadata: Record<string, string>;
};

/**
 * Creates or updates the subscription doc, then pauses or resumes its sites to match the status
 * and the plan. `firstStart` is true only the first time the subscription becomes live, so the caller
 * runs the one-time side effects (first site, admin email) exactly once. `ending` is set once per
 * cancellation: "scheduled" for the end of the period, "ended" when it stops without having been scheduled.
 */
export async function syncSubscription(s: SubscriptionSnapshot): Promise<{ firstStart: boolean; ending: "scheduled" | "ended" | null }> {
  const plan = getMonitoringPlan(s.plan);
  if (!plan) throw new Error(`unknown monitoring plan ${s.plan}`);
  const ref = subscriptionsCol().doc(s.id);
  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const prev = snap.data() as MonitoringSubscription | undefined;
    const acceptedAt = Number(s.metadata.noGuaranteeAcceptedAt);
    const base = {
      email: s.metadata.email ?? prev?.email ?? "",
      stripeCustomerId: s.customerId,
      plan: plan.id,
      status: s.status,
      sites: plan.sites,
      pagesPerSite: plan.pagesPerSite,
      currentPeriodEnd: s.currentPeriodEnd ? Timestamp.fromMillis(s.currentPeriodEnd * 1000) : null,
      cancelAtPeriodEnd: s.cancelAtPeriodEnd,
      updatedAt: FieldValue.serverTimestamp(),
    };
    const starts = isLive(s.status) && !prev?.startedAt;
    if (prev) {
      tx.update(ref, { ...base, ...(starts ? { startedAt: FieldValue.serverTimestamp() } : {}) });
    } else {
      tx.set(ref, {
        ...base,
        noGuarantee: s.metadata.noGuaranteeVersion && acceptedAt
          ? { version: s.metadata.noGuaranteeVersion, acceptedAt: Timestamp.fromMillis(acceptedAt) }
          : null,
        fromDeepId: s.metadata.fromDeepId || null,
        firstMonthPercentOff: Number(s.metadata.firstMonthPercentOff) || 0,
        createdAt: FieldValue.serverTimestamp(),
        ...(starts ? { startedAt: FieldValue.serverTimestamp() } : {}),
      });
    }
    const canceled = s.status === "canceled";
    // Never started: an abandoned checkout, nothing to confirm.
    const known = !prev?.startedAt || prev.cancelAtPeriodEnd || prev.status === "canceled";
    const ending = known ? null : canceled ? ("ended" as const) : s.cancelAtPeriodEnd ? ("scheduled" as const) : null;
    return { firstStart: starts, ending };
  });
  await fitSites(s.id, isLive(s.status) ? plan.sites : 0, plan.pagesPerSite);
  return result;
}

/**
 * Keeps the oldest `room` sites active and pauses the rest (plan downgrade or end of subscription).
 * Sites paused for those reasons come back when there is room again.
 */
async function fitSites(subscriptionId: string, room: number, maxPages: number) {
  const snap = await sitesCol().where("subscriptionId", "==", subscriptionId).get();
  const docs = snap.docs.sort((a, b) => (a.get("addedAt")?.toMillis() ?? 0) - (b.get("addedAt")?.toMillis() ?? 0));
  const batch = db().batch();
  let active = 0;
  for (const d of docs) {
    const site = d.data() as MonitoredSite;
    const keep = active < room;
    if (keep) active++;
    const reason = room === 0 ? "subscription_ended" : "plan_limit";
    if (keep && (site.status !== "active" || site.maxPages !== maxPages)) {
      batch.update(d.ref, { status: "active", pausedReason: null, maxPages });
    } else if (!keep && (site.status !== "paused" || site.pausedReason !== reason)) {
      batch.update(d.ref, { status: "paused", pausedReason: reason });
    }
  }
  await batch.commit();
}

/** The report the customer works from. */
export const deepIdOf = (site: Pick<MonitoredSite, "startDeepId" | "currentDeepId">) => site.currentDeepId ?? site.startDeepId;

export class SiteLimitReached extends Error {}

/** Normalizes "https://www.Example.com/path" to "example.com". */
export const siteDomain = (input: string) =>
  input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");

/**
 * Adds a site to a live subscription, within its plan's room. Adding a domain already followed
 * returns that site (created: false). Used when subscribing from a Deep Report, and by the dashboard.
 */
export async function addSite(subscriptionId: string, domainInput: string, startDeepId: string | null = null): Promise<{ id: string; created: boolean }> {
  const domain = siteDomain(domainInput);
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) throw new Error("invalid domain");
  const subRef = subscriptionsCol().doc(subscriptionId);
  return db().runTransaction(async (tx) => {
    const sub = (await tx.get(subRef)).data() as MonitoringSubscription | undefined;
    if (!sub || !isLive(sub.status)) throw new SiteLimitReached("subscription is not live");
    const existing = await tx.get(sitesCol().where("subscriptionId", "==", subscriptionId));
    const same = existing.docs.find((d) => d.get("domain") === domain);
    if (same) return { id: same.id, created: false };
    if (existing.docs.filter((d) => d.get("status") === "active").length >= sub.sites) throw new SiteLimitReached("no room left");
    const ref = sitesCol().doc();
    const site: Omit<MonitoredSite, "addedAt"> & { addedAt: FieldValue } = {
      subscriptionId,
      email: sub.email,
      domain,
      maxPages: sub.pagesPerSite,
      status: "active",
      pausedReason: null,
      startDeepId,
      addedAt: FieldValue.serverTimestamp(),
    };
    tx.set(ref, site);
    return { id: ref.id, created: true };
  });
}

/** The signed-in customer's subscriptions, newest first (normally one). */
export async function subscriptionsFor(email: string): Promise<(MonitoringSubscription & { id: string })[]> {
  const snap = await subscriptionsCol().where("email", "==", email.trim().toLowerCase()).limit(10).get();
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as MonitoringSubscription) }))
    .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
}

export async function sitesFor(subscriptionId: string): Promise<(MonitoredSite & { id: string })[]> {
  const snap = await sitesCol().where("subscriptionId", "==", subscriptionId).get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as MonitoredSite) }));
}
