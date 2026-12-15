import { NextResponse, type NextRequest } from "next/server";
import { authUrl, gscEnabled, makeState } from "@/lib/gsc/oauth";
import { ACCOUNT_NEXT, ACCOUNT_NONCE, accountRedirect, safeNext } from "@/lib/account/session";

/** Google sign-in for the API account page (email only, no other Google data). */
export async function GET(request: NextRequest) {
  if (!gscEnabled()) return new NextResponse("Google sign-in is not configured", { status: 503 });
  const { state, nonce } = makeState("account");
  const res = NextResponse.redirect(authUrl(state, "openid email", accountRedirect()));
  res.cookies.set(ACCOUNT_NONCE, nonce, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 600, path: "/api/account" });
  // Where to land after sign-in (only our own pages on an allow-list, never an outside URL).
  const next = safeNext(request.nextUrl.searchParams.get("next"));
  if (next) res.cookies.set(ACCOUNT_NEXT, next, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 600, path: "/api/account" });
  return res;
}
