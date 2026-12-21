import "server-only";
import { checksFor } from "./checks";
import { monitoringEnabled } from "./config";
import { reportHistory } from "./follow-up";
import { allMarks } from "./marks";
import { sitesCol, type MonitoredSite } from "./store";
import { draftUpdate, sendUpdate, sentUpdates, UpdateError } from "./update-email";

// Sends the update email of a followed site on its own, exactly as drafted (no Claude call), when there
// is something new to tell: a fix confirmed, an action whose result changed, or a new full report.
// Off until MONITORING_AUTO_EMAILS is "true"; runs after the automatic checks, in the same scheduled call.
// Held back while the site still has checks waiting or a full analysis running, so that one email says
// it all, and never sooner than MONITORING_EMAIL_MIN_HOURS after the previous one.
// Public copy rule: the email never says how often we check and never promises a result.

export const AUTO_SENDER = "auto";

export const autoEmailsEnabled = () => monitoringEnabled() && process.env.MONITORING_AUTO_EMAILS === "true";

export const emailMinHours = () => {
  const n = Number(process.env.MONITORING_EMAIL_MIN_HOURS);
  return process.env.MONITORING_EMAIL_MIN_HOURS && Number.isFinite(n) && n >= 0 ? n : 24;
};

export type AutoUpdateResult = { sent: { siteId: string; subject: string }[]; held: { siteId: string; reason: string }[] };

/** Sends what is due. `waiting`: sites with checks still to run, whose email waits for them. */
export async function sendDueUpdates(waiting: Set<string>, now = Date.now()): Promise<AutoUpdateResult> {
  const result: AutoUpdateResult = { sent: [], held: [] };
  if (!autoEmailsEnabled()) return result;
  const sites = (await sitesCol().where("status", "==", "active").get()).docs.map((d) => ({ id: d.id, ...(d.data() as MonitoredSite) }));
  const gap = emailMinHours() * 3_600_000;
  for (const site of sites) {
    const [marks, history, sent] = await Promise.all([allMarks(site.id), reportHistory(site.id, site.startDeepId), sentUpdates(site.id)]);
    const draft = draftUpdate(site, [...(await checksFor(site.id, marks)).values()], history, sent);
    if (!draft) continue;
    const hold = (reason: string) => result.held.push({ siteId: site.id, reason });
    if (waiting.has(site.id)) {
      hold("checks still to run");
      continue;
    }
    if (history.some((r) => r.status === "running" || r.status === "awaiting_payment")) {
      hold("full analysis running");
      continue;
    }
    const last = sent.at(-1)?.sentAt?.toMillis();
    if (last && now - last < gap) {
      hold("previous email too recent");
      continue;
    }
    try {
      await sendUpdate(site.id, draft.facts, draft.subject, draft.body, AUTO_SENDER);
      result.sent.push({ siteId: site.id, subject: draft.subject });
    } catch (err) {
      // An admin sent this one meanwhile, or Brevo refused it: the next call tries again.
      hold(err instanceof UpdateError ? err.message : "send failed");
      if (!(err instanceof UpdateError)) console.error("monitoring auto update failed", site.id, err instanceof Error ? err.message : err);
    }
  }
  return result;
}
