import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { ACCOUNT_COOKIE, readAccountSession } from "@/lib/account/session";
import { BOUGHT_COOKIE, REFERRAL_COOKIE, REWARD_COOKIE } from "./config";
import { friendDiscount, referrerByEmail, rewardForCheckout, type CheckoutReward, type FriendDiscount, type Tier } from "./program";

// Who is browsing, for the referral program: a referrer who opened the private link of our emails
// (signed cookie), or a customer signed in with Google.

export const REFERRER_COOKIE = "sl_referrer";
export const REFERRER_COOKIE_DAYS = 60;

const key = () => process.env.API_KEY_PEPPER || process.env.GOOGLE_OAUTH_CLIENT_SECRET || null;
const mac = (secret: string, body: string) => createHmac("sha256", secret).update(`referrer:${body}`).digest("base64url");

export function referrerCookieValue(email: string): string | null {
  const secret = key();
  if (!secret) return null;
  const body = `${Buffer.from(email).toString("base64url")}.${Date.now() + REFERRER_COOKIE_DAYS * 86_400_000}`;
  return `${body}.${mac(secret, body)}`;
}

function readReferrer(value: string | undefined): string | null {
  const secret = key();
  const [b64, exp, sig] = value?.split(".") ?? [];
  if (!secret || !b64 || !exp || !sig || !(Number(exp) > Date.now())) return null;
  const expected = Buffer.from(mac(secret, `${b64}.${exp}`));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given) ? Buffer.from(b64, "base64url").toString() : null;
}

/** Addresses this browser is known by: the Google sign-in first, then the private link of an email. */
export async function knownEmails(): Promise<string[]> {
  const jar = await cookies();
  const found = [readAccountSession(jar.get(ACCOUNT_COOKIE)?.value), readReferrer(jar.get(REFERRER_COOKIE)?.value)];
  return [...new Set(found.filter((e): e is string => Boolean(e)))];
}

/** The friend's discount for this visitor, or null (no link opened, already a customer, site already analyzed). */
export async function visitorDiscount(domain: string | null, email?: string): Promise<FriendDiscount | null> {
  const jar = await cookies();
  const code = jar.get(REFERRAL_COOKIE)?.value;
  if (!code || jar.has(BOUGHT_COOKIE)) return null;
  const emails = await knownEmails();
  return friendDiscount(code, { emails: email ? [...new Set([email, ...emails])] : emails, domain });
}

/** The reward this customer activated for a checkout, or null. The cookie only says which: it takes their own sign-in or private link. */
export async function visitorReward(product: "deep" | "monitoring"): Promise<CheckoutReward | null> {
  const tier = Number((await cookies()).get(REWARD_COOKIE)?.value.split("-")[0]);
  if (![1, 2, 3].includes(tier)) return null;
  return rewardForCheckout(await knownEmails(), tier as Tier, product);
}

/** Whether a referral link should do nothing here: this browser is a customer's, or the referrer's own. */
export async function isCustomerBrowser(): Promise<boolean> {
  if ((await cookies()).has(BOUGHT_COOKIE)) return true;
  for (const e of await knownEmails()) if (await referrerByEmail(e)) return true;
  return false;
}
