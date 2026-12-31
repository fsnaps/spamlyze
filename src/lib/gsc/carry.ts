import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { gscEnabled, sign } from "@/lib/gsc/oauth";

/**
 * Search Console connected on the traffic drop checker, then a Deep Report ordered within the hour: the
 * buyer shouldn't have to connect twice. Google's access token waits in their own browser, encrypted, in
 * a cookie page scripts can't read. It is never stored on our side, and Google ends it within an hour.
 *
 * Only a report ordered from that same browser may use it: the order keeps a fingerprint of the token
 * (carryMark). Otherwise a link to someone else's report could make a visitor hand over their figures.
 */
export const CARRY_COOKIE = "gsc_carry";
const MAX_AGE_S = 3600;

const key = () => createHash("sha256").update(`gsc-carry:${process.env.GOOGLE_OAUTH_CLIENT_SECRET}`).digest();

export const carryCookie = (token: string, expiresIn = MAX_AGE_S) => {
  // A minute less than Google's own limit, so an import doesn't start with a dying token.
  const maxAge = Math.max(0, Math.min(MAX_AGE_S, expiresIn) - 60);
  return { name: CARRY_COOKIE, value: seal(token, Date.now() + maxAge * 1000), httpOnly: true, secure: true, sameSite: "lax", maxAge, path: "/" } as const;
};

function seal(token: string, until: number) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(`${until}.${token}`, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}

/** The token waiting in this browser, or null (none, expired or tampered with). */
export function readCarry(value: string | undefined): string | null {
  if (!value || !gscEnabled()) return null;
  try {
    const raw = Buffer.from(value, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(raw.subarray(12, 28));
    const text = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
    const dot = text.indexOf(".");
    return Number(text.slice(0, dot)) > Date.now() ? text.slice(dot + 1) : null;
  } catch {
    return null;
  }
}

/** What an order keeps to recognise the browser it came from. Says nothing about the token. */
export const carryMark = (token: string) => sign(`carry:${token}`);
