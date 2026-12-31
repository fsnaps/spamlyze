import "server-only";
import { createHash } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { db } from "@/lib/firebase-admin";

export class GuardError extends Error {}

const PER_IP_DAILY = Number(process.env.QUICK_CHECK_PER_IP_DAILY ?? 3);
const GLOBAL_DAILY = Number(process.env.QUICK_CHECK_GLOBAL_DAILY ?? 200);
const CACHE_HOURS = 24;

/** reCAPTCHA v3: fails closed in production when not configured. */
export async function verifyCaptcha(token: string | undefined, ip: string): Promise<void> {
  const secret = process.env.RECAPTCHA_SECRET_KEY;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      console.error("RECAPTCHA_SECRET_KEY is not set; refusing quick checks");
      throw new GuardError("The free check is temporarily unavailable.");
    }
    return; // local development
  }
  if (!token) throw new GuardError("Please reload the page and try again.");
  const res = await fetch("https://www.google.com/recaptcha/api/siteverify", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ secret, response: token, remoteip: ip }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => null);
  const data = (await res?.json().catch(() => null)) as
    | { success?: boolean; score?: number; action?: string }
    | null;
  if (!data?.success || data.action !== "quick_check" || (data.score ?? 0) < 0.5) {
    throw new GuardError("We couldn't verify you're human. Please try again.");
  }
}

export function clientIp(headers: Headers): string {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

/**
 * Temporary (added 2026-12-31): tells, without logging any address, whether App Hosting's own
 * x-fah-client-ip header exists and which X-Forwarded-For entry it matches. The first entry, used by
 * clientIp, can be written by the visitor; once the logs show x-fah-client-ip is the real one, switch to it.
 */
export function logIpHeaders(headers: Headers): void {
  const fah = headers.get("x-fah-client-ip")?.trim() || null;
  const xff = (headers.get("x-forwarded-for") ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  const at = fah ? xff.indexOf(fah) : -1;
  console.log("ip headers", JSON.stringify({ fah: Boolean(fah), xffEntries: xff.length, fahAtXff: at, fahIsFirst: at === 0, fahIsLastButOne: at >= 0 && at === xff.length - 2 }));
}

/** An IP address as stored: salted hash, never the address itself (see the privacy policy). */
export function ipHash(ip: string): string {
  const salt = process.env.IP_HASH_SALT ?? "spamlyze";
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 32);
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Atomically takes one unit from the IP's and the global daily quota, or throws. Returns a function that
 * gives it back: a check that fails (site down, firewall) shouldn't cost the visitor one of their tries.
 */
export async function takeQuota(ip: string): Promise<() => Promise<void>> {
  const day = today();
  const ipRef = db().collection("rateLimits").doc(`ip_${ipHash(ip)}_${day}`);
  const globalRef = db().collection("rateLimits").doc(`global_${day}`);
  const expiresAt = Timestamp.fromMillis(Date.now() + 2 * 86_400_000);

  await db().runTransaction(async (tx) => {
    const [ipSnap, globalSnap] = await Promise.all([tx.get(ipRef), tx.get(globalRef)]);
    if ((ipSnap.get("count") ?? 0) >= PER_IP_DAILY) {
      throw new GuardError(`You've used your ${PER_IP_DAILY} free checks for today. Come back tomorrow.`);
    }
    if ((globalSnap.get("count") ?? 0) >= GLOBAL_DAILY) {
      throw new GuardError("We've reached today's limit of free checks. Please come back tomorrow.");
    }
    tx.set(ipRef, { count: FieldValue.increment(1), expiresAt }, { merge: true });
    tx.set(globalRef, { count: FieldValue.increment(1), expiresAt }, { merge: true });
  });
  return async () => {
    const batch = db().batch();
    batch.set(ipRef, { count: FieldValue.increment(-1) }, { merge: true });
    batch.set(globalRef, { count: FieldValue.increment(-1) }, { merge: true });
    await batch.commit().catch((err) => console.error("quota give back failed", err instanceof Error ? err.message : err));
  };
}

/** Returns the id of a check of this domain from the last 24 hours, if any. */
export async function cachedCheck(domain: string): Promise<string | null> {
  const snap = await db().collection("checkCache").doc(domain).get();
  if (!snap.exists) return null;
  const at = snap.get("createdAt") as Timestamp | undefined;
  if (!at || Date.now() - at.toMillis() > CACHE_HOURS * 3_600_000) return null;
  return (snap.get("checkId") as string) ?? null;
}

const ACCESS_TESTS_PER_IP_DAILY = Number(process.env.ACCESS_TESTS_PER_IP_DAILY ?? 20);
const ACCESS_TESTS_PER_DOMAIN_DAILY = Number(process.env.ACCESS_TESTS_PER_DOMAIN_DAILY ?? 12);

/**
 * The access test sends up to ~100 requests to a site: capped per visitor and per site so nobody can
 * use it to flood a site. Returns false once a cap is reached (the caller falls back to a lighter check).
 */
export async function takeAccessTestQuota(ip: string, domain: string): Promise<boolean> {
  const ipKey = ipHash(ip);
  const domainKey = createHash("sha256").update(domain.toLowerCase().replace(/^www\./, "")).digest("hex").slice(0, 32);
  const day = today();
  const ipRef = db().collection("rateLimits").doc(`access_ip_${ipKey}_${day}`);
  const domainRef = db().collection("rateLimits").doc(`access_site_${domainKey}_${day}`);
  const expiresAt = Timestamp.fromMillis(Date.now() + 2 * 86_400_000);
  try {
    return await db().runTransaction(async (tx) => {
      const [ipSnap, domainSnap] = await Promise.all([tx.get(ipRef), tx.get(domainRef)]);
      if ((ipSnap.get("count") ?? 0) >= ACCESS_TESTS_PER_IP_DAILY) return false;
      if ((domainSnap.get("count") ?? 0) >= ACCESS_TESTS_PER_DOMAIN_DAILY) return false;
      tx.set(ipRef, { count: FieldValue.increment(1), expiresAt }, { merge: true });
      tx.set(domainRef, { count: FieldValue.increment(1), expiresAt }, { merge: true });
      return true;
    });
  } catch (err) {
    console.error("access test quota", err instanceof Error ? err.message : err);
    return true;
  }
}
