import { NextResponse } from "next/server";
import { referrerByToken } from "@/lib/referrals/program";
import { REFERRER_COOKIE, REFERRER_COOKIE_DAYS, referrerCookieValue } from "@/lib/referrals/visitor";
import { site } from "@/lib/site";

/** The private link of our emails: remembers the referrer in a signed cookie, and keeps the token out of the page's address. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const r = await referrerByToken(params.get("k") ?? "");
  const value = r ? referrerCookieValue(r.email) : null;
  const res = NextResponse.redirect(`${site.url}/referrals${value ? (params.has("stop") ? "?stop=1" : "") : "?error=link"}`);
  res.headers.set("cache-control", "no-store");
  res.headers.set("referrer-policy", "no-referrer");
  if (value) {
    res.cookies.set(REFERRER_COOKIE, value, {
      path: "/",
      maxAge: REFERRER_COOKIE_DAYS * 86_400,
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    });
  }
  return res;
}
