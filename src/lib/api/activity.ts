import "server-only";
import { Timestamp } from "firebase-admin/firestore";
import { accounts } from "./accounts";
import { keys } from "./keys";

const DAY = 86_400_000;

/**
 * Sign-ins and keys for the admin dashboard, read from the documents themselves (not the daily
 * counters), so accounts created before the counters existed are counted too. Beta accounts are left out.
 */
export async function apiActivity(days: number) {
  const since = Timestamp.fromMillis(Date.now() - days * DAY);
  const [accts, ks] = await Promise.all([
    accounts().where("createdAt", ">=", since).select("createdAt", "email", "beta").get(),
    keys().where("createdAt", ">=", since).select("createdAt").get(),
  ]);
  const list = accts.docs
    .filter((d) => !d.get("beta"))
    .map((d) => ({ at: (d.get("createdAt") as Timestamp | null)?.toMillis() ?? Date.now(), email: d.get("email") as string }))
    .sort((a, b) => b.at - a.at);
  const now = Date.now();
  const ago = (ms: number) => (ms < 3_600_000 ? `${Math.max(1, Math.round(ms / 60_000))} min ago` : ms < 2 * DAY ? `${Math.round(ms / 3_600_000)} h ago` : `${Math.round(ms / DAY)} d ago`);
  return {
    accounts: list.length,
    accounts7: list.filter((a) => now - a.at < 7 * DAY).length,
    keys: ks.size,
    /** Someone signed in during the last 2 days: highlight the tile. */
    recent: list.some((a) => now - a.at < 2 * DAY),
    last: list[0] ? `${list[0].email.split("@")[0]}, ${ago(now - list[0].at)}` : null,
  };
}
