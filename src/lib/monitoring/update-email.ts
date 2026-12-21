import "server-only";
import { FieldValue, type Timestamp } from "firebase-admin/firestore";
import { layout } from "@/lib/deep/emails";
import { actionId } from "@/lib/deep/actions";
import type { DeepReport } from "@/lib/deep/types";
import { sendEmail } from "@/lib/brevo";
import { site as spamlyze } from "@/lib/site";
import type { ActionCheck } from "./checks";
import { deepIdOf, sitesCol, type MonitoredSite } from "./store";
import type { UpdateFacts } from "./update-types";

// The update email of a followed site: drafted from what we stored (no Claude call). An admin can read,
// edit and send it; with MONITORING_AUTO_EMAILS on, auto-updates.ts sends it as drafted.
//   monitoredSites/{site}/updates/{n}   the emails sent, so that the next draft only holds what is new
// Public copy rule: never say how often we check, never promise a result.

export class UpdateError extends Error {}

type SentUpdate = UpdateFacts & { to: string; subject: string; body: string; status: "sending" | "sent"; sentBy: string; sentAt: Timestamp };

const updatesCol = (siteId: string) => sitesCol().doc(siteId).collection("updates");

export async function sentUpdates(siteId: string): Promise<SentUpdate[]> {
  return (await updatesCol(siteId).orderBy("n").get()).docs.map((d) => d.data() as SentUpdate);
}

const pageCount = (n: number) => `${n} ${n === 1 ? "page" : "pages"}`;
const pathOf = (url: string) => {
  const u = new URL(url);
  return `${u.pathname}${u.search}`;
};
const checkKey = (c: ActionCheck) => `${c.deepId}:${c.ref}`;
const fixedCount = (c: ActionCheck) => c.pages.filter((p) => p.result === "fixed").length;
/** One check result as the customer would hear it: the same action with the same result isn't news. */
const resultKey = (c: ActionCheck) => `${checkKey(c)}|${c.status}|${fixedCount(c)}`;

/** A draft with what is new since the last email, or null when there is nothing to tell. */
export function draftUpdate(
  site: MonitoredSite,
  checks: ActionCheck[],
  history: (DeepReport & { id: string })[],
  sent: SentUpdate[],
): { subject: string; body: string; facts: UpdateFacts } | null {
  const last = sent.at(-1);
  const told = new Set(sent.flatMap((u) => u.confirmed));
  const confirmed = checks.filter((c) => c.status === "confirmed" && !told.has(checkKey(c)));
  const heard = new Set(sent.flatMap((u) => u.told ?? []));
  // Emails from before `told` existed: anything checked since the last one counts as new.
  const pending = checks.filter(
    (c) => !heard.has(resultKey(c)) && (!last || last.told !== undefined || c.checkedAt.toMillis() > last.sentAt.toMillis()),
  );
  const partial = pending.filter((c) => c.status === "partial");
  const missing = pending.filter((c) => c.status === "not_detected");

  const done = history.filter((r) => r.status === "done" && r.analysis);
  const current = done.find((r) => r.id === deepIdOf(site));
  const previous = done.find((r) => r.id === (last?.deepId ?? site.startDeepId));
  const newReport = current?.analysis && previous?.analysis && current.id !== previous.id ? { now: current.analysis, was: previous.analysis } : null;
  const known = new Set(newReport?.was.actions.map(actionId));
  const problems = newReport?.now.actions.filter((a, i) => !known.has(actionId(a, i))) ?? [];

  if (!confirmed.length && !partial.length && !missing.length && !newReport) return null;

  const section = (title: string, lines: string[]) => (lines.length ? [[title, ...lines.map((l) => `- ${l}`)].join("\n")] : []);
  const blocks = [
    "Hi,",
    `Here is what's new on ${site.domain}.`,
    ...section(
      "Confirmed fixed",
      confirmed.map((c) => `${c.label} (${c.totalPages > c.pages.length ? `${c.pages.length} of ${pageCount(c.totalPages)}` : pageCount(c.pages.length)} checked)`),
    ),
    ...section(
      "Partly done",
      partial.map((c) => {
        const left = c.pages.filter((p) => p.result !== "fixed" && p.result !== "unreachable");
        const fixed = c.pages.filter((p) => p.result === "fixed").length;
        const more = left.length > 3 ? ` and ${left.length - 3} more` : "";
        return `${c.label}: ${fixed} of ${pageCount(c.pages.length)} fixed.${left.length ? ` Still to look at: ${left.slice(0, 3).map((p) => pathOf(p.url)).join(", ")}${more}` : ""}`;
      }),
    ),
    ...section("Marked as done, but we don't see the change yet", missing.map((c) => c.label)),
    ...section("New problems we found", problems.map((a) => `${a.title}: ${a.why}`)),
  ];
  // Scores from two scoring versions don't compare.
  if (newReport && (newReport.now.scoreVersion ?? 1) === (newReport.was.scoreVersion ?? 1)) {
    const { now, was } = newReport;
    blocks.push(
      now.riskScore === was.riskScore
        ? `Your risk score is still ${now.riskScore}/100 (lower is better).`
        : `Your risk score went from ${was.riskScore}/100 to ${now.riskScore}/100 (lower is better).`,
    );
  } else if (newReport) {
    blocks.push(`Your risk score is now ${newReport.now.riskScore}/100 (lower is better).`);
  }
  blocks.push("Your dashboard has the details, page by page. Any question? Just reply to this email.");

  return {
    subject: confirmed.length
      ? `${site.domain}: ${confirmed.length} ${confirmed.length === 1 ? "fix" : "fixes"} confirmed`
      : problems.length
        ? `${site.domain}: new problems to look at`
        : `${site.domain}: your Monitoring update`,
    body: blocks.join("\n\n"),
    facts: {
      n: (last?.n ?? 0) + 1,
      deepId: current?.id ?? null,
      confirmed: confirmed.map(checkKey),
      told: [...confirmed, ...partial, ...missing].map(resultKey),
    },
  };
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The email as the customer gets it. Plain text in: blank lines separate blocks, "- " starts a list item. */
export function updateHtml(siteId: string, domain: string, body: string): string {
  const html = body
    .split(/\n\s*\n/)
    .map((block) => block.split("\n").map((l) => l.trim()).filter(Boolean))
    .filter((lines) => lines.length)
    .map((lines) => {
      const items = lines.filter((l) => l.startsWith("- ")).map((l) => `<li style="margin:0 0 6px">${escape(l.slice(2))}</li>`);
      const text = lines.filter((l) => !l.startsWith("- ")).map(escape).join("<br>");
      if (!items.length) return `<p style="margin:0 0 14px;line-height:1.6;color:#57534e">${text}</p>`;
      return `${text ? `<p style="margin:20px 0 6px;line-height:1.6;font-weight:600">${text}</p>` : ""}<ul style="margin:0 0 14px;padding-left:20px;line-height:1.6;color:#57534e">${items.join("")}</ul>`;
    })
    .join("\n");
  const notice = `<p style="margin:20px 0 0;font-size:13px;line-height:1.6;color:#57534e">Spamlyze suggests preventive actions. It can't guarantee that a site won't be affected by a Google update.</p>`;
  return layout(`Update on ${escape(domain)}`, `${html}\n${notice}`, `${spamlyze.url}/monitor?site=${siteId}`, "Open my dashboard");
}

/** Sends an update an admin has read. Two clicks on the same draft send one email. */
export async function sendUpdate(siteId: string, facts: UpdateFacts, subject: string, body: string, sentBy: string): Promise<string> {
  const site = (await sitesCol().doc(siteId).get()).data() as MonitoredSite | undefined;
  if (!site) throw new UpdateError("Unknown site.");
  if (site.status !== "active") throw new UpdateError("This site is paused.");
  const ref = updatesCol(siteId).doc(String(facts.n));
  const doc = { ...facts, to: site.email, subject, body, status: "sending", sentBy, sentAt: FieldValue.serverTimestamp() };
  try {
    await ref.create(doc);
  } catch (err) {
    if ((err as { code?: number }).code === 6) throw new UpdateError("This update was already sent. Reload the page.");
    throw err;
  }
  if (!(await sendEmail(site.email, subject, updateHtml(siteId, site.domain, body)))) {
    await ref.delete();
    throw new UpdateError("The email didn't go out. Nothing was sent.");
  }
  await ref.update({ status: "sent" });
  return site.email;
}
