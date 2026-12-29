import { NextResponse } from "next/server";
import { parseCode, REFERRAL_COOKIE, REFERRAL_COOKIE_DAYS, referralsEnabled } from "@/lib/referrals/config";
import { referrerByCode } from "@/lib/referrals/program";
import { isCustomerBrowser } from "@/lib/referrals/visitor";
import { site } from "@/lib/site";

/** A referral link: remembers who sent the visitor (the discount is applied at checkout), then opens the home page. */
export async function GET(_request: Request, ctx: RouteContext<"/r/[code]">) {
  const res = NextResponse.redirect(site.url);
  res.headers.set("cache-control", "no-store");
  res.headers.set("x-robots-tag", "noindex");
  const code = parseCode((await ctx.params).code);
  if (!code || !referralsEnabled()) return res;
  try {
    if (!(await referrerByCode(code)) || (await isCustomerBrowser())) return res;
  } catch (err) {
    console.error("referral link failed", err instanceof Error ? err.message : err);
    return res;
  }
  // Readable by the page (the banner). It holds the public code and nothing about the visitor.
  res.cookies.set(REFERRAL_COOKIE, code, { path: "/", maxAge: REFERRAL_COOKIE_DAYS * 86_400, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
  return res;
}
