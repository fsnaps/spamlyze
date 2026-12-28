import { connection, NextResponse } from "next/server";
import { SIGNED_IN_HINT } from "@/lib/account/hint";
import { ACCOUNT_COOKIE } from "@/lib/account/session";
import { site } from "@/lib/site";

export async function GET() {
  await connection();
  const res = NextResponse.redirect(site.url);
  res.cookies.delete(ACCOUNT_COOKIE);
  res.cookies.delete(SIGNED_IN_HINT);
  return res;
}
