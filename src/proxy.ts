import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_COOKIE, readSession } from "@/lib/admin/session";
import { SIGNED_IN_HINT } from "@/lib/account/hint";

const ACCOUNT_COOKIE = "sl_account";

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  // /admin requires a Google sign-in with an address listed in ADMIN_EMAILS.
  if (path === "/admin" || path.startsWith("/admin/")) {
    if (readSession(request.cookies.get(ADMIN_COOKIE)?.value)) return NextResponse.next();
    return NextResponse.redirect(new URL("/api/admin/login", request.url));
  }
  // Customer pages: keep the header's Dashboard hint in step with the session, so customers who signed
  // in before the hint existed get it on their next visit, and a stale hint goes away.
  const session = request.cookies.has(ACCOUNT_COOKIE);
  const hint = request.cookies.has(SIGNED_IN_HINT);
  const res = NextResponse.next();
  if (session && !hint) res.cookies.set(SIGNED_IN_HINT, "1", { secure: true, sameSite: "lax", maxAge: 14 * 86_400, path: "/" });
  if (!session && hint) res.cookies.delete(SIGNED_IN_HINT);
  return res;
}

export const config = {
  matcher: ["/admin", "/admin/:path*", "/account", "/monitor", "/monitor/:path*", "/monitoring/subscribe", "/dashboard"],
};
