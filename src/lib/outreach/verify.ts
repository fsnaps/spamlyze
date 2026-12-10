import "server-only";

/**
 * Checks a mailbox exists before we email it (Reoon Email Verifier, "power" mode: it talks to the
 * recipient's mail server, which our Cloud Run servers can't do since port 25 is blocked).
 * Free plan: 20 checks a day; we only check the address we are about to send to.
 * Without REOON_API_KEY, nothing is checked (same behaviour as before).
 */

export const emailCheckConfigured = () => Boolean(process.env.REOON_API_KEY);

export type EmailCheck = { ok: boolean; status: string };

/** Statuses we send to. catch_all servers accept any address, so they rarely bounce. */
const SENDABLE = new Set(["safe", "valid", "role_account", "catch_all"]);

export async function checkEmail(email: string): Promise<EmailCheck> {
  const url = new URL("https://emailverifier.reoon.com/api/v1/verify");
  url.searchParams.set("email", email);
  url.searchParams.set("key", process.env.REOON_API_KEY ?? "");
  url.searchParams.set("mode", "power");
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  const data = (await res.json().catch(() => null)) as { status?: string; is_deliverable?: boolean; is_disabled?: boolean; reason?: string } | null;
  if (!res.ok || !data?.status) throw new Error(`email check failed (${res.status}${data?.reason ? `: ${data.reason}` : ""})`);
  const ok = SENDABLE.has(data.status) && data.is_deliverable !== false && !data.is_disabled;
  return { ok, status: data.status };
}
