import { NextResponse, type NextRequest } from "next/server";
import { getDeepReport, isDeepId } from "@/lib/deep/job";
import { noteGsc } from "@/lib/gsc/activity";
import { CARRY_COOKIE, carryMark, readCarry } from "@/lib/gsc/carry";
import { GscError } from "@/lib/gsc/data";
import { importIntoDeep } from "@/lib/gsc/import-deep";
import { revoke } from "@/lib/gsc/oauth";
import { track } from "@/lib/stats";

/**
 * A Deep Report just paid for from the traffic drop checker: uses the Search Console access waiting in this
 * browser (lib/gsc/carry), then gives it back to Google. Whatever happens, the usual connect button remains.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
  const id = typeof body?.id === "string" && isDeepId(body.id) ? body.id : null;
  const report = id ? await getDeepReport(id) : null;
  const token = readCarry(request.cookies.get(CARRY_COOKIE)?.value);
  const end = (result: string) => {
    const res = NextResponse.json({ result });
    res.cookies.delete({ name: CARRY_COOKIE, path: "/" });
    return res;
  };
  if (!id || !report || !token || report.gscCarry !== carryMark(token) || report.status === "awaiting_payment") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  // A page opened twice: the other one did it.
  if (report.gsc) return end("connected");
  try {
    await importIntoDeep(token, id, report.domain);
    await track({ dropCarried: 1 });
    return end("connected");
  } catch (err) {
    console.error("gsc carry failed", id, err instanceof Error ? err.message : err);
    const result = err instanceof GscError && err.code === "no_property" ? "no_property" : "error";
    await Promise.all([noteGsc("d", id, result), track({ gscFailed: 1 })]);
    return end(result);
  } finally {
    await revoke(token);
  }
}
