import "server-only";
import { createHash } from "node:crypto";
import nodemailer from "nodemailer";
import { db } from "@/lib/firebase-admin";
import { signTask, verifySignedTask } from "@/lib/deep/tasks";
import { checkEmail, emailCheckConfigured } from "./verify";
import { cleanDomain, dataForSeoConfigured, DEFAULT_PROSPECT_OPTIONS, fromDataForSeo, inspectProspect, outreachBody, outreachSubject, type Prospect } from "./prospect";

/**
 * Cold outreach queue. One doc per domain in `outreach`, so a domain is never contacted twice:
 *   candidate → (inspected) ready | skipped → sent | failed, or removed by an admin.
 * Cloud Scheduler calls /api/internal/outreach: "inspect" hourly, "send" once a day on weekdays.
 * Emails go out through the SMTP mailbox in OUTREACH_SMTP_* (not Brevo: its terms forbid
 * contacts who did not opt in).
 */

const COLLECTION = "outreach";
const settingsDoc = () => db().collection("aggregates").doc("outreach");
const col = () => db().collection(COLLECTION);

export type OutreachStatus = "candidate" | "ready" | "skipped" | "sending" | "sent" | "failed" | "removed";

export type OutreachItem = Partial<Prospect> & {
  domain: string;
  status: OutreachStatus;
  addedAt: string;
  inspectedAt?: string;
  subject?: string;
  body?: string;
  /** Result of the mailbox check just before sending (Reoon status). */
  emailCheck?: string;
  sentAt?: string;
  sentDay?: string;
  messageId?: string;
  error?: string;
  /** One-off emails written by hand on /admin/outreach, keyed by recipient + subject. */
  oneOffs?: Record<string, OneOffEmail>;
};

export type OneOffEmail = { to: string; subject: string; body: string; status: "sending" | "sent" | "failed"; at: string; messageId?: string; error?: string };

export type OutreachSettings = {
  paused?: boolean;
  lastInspectAt?: string;
  lastSendAt?: string;
  lastResult?: string;
  /** Automatic discovery (DataForSEO): where the next page starts, and the last run. */
  discoverOffset?: number;
  lastDiscoverAt?: string;
  lastDiscover?: string;
  discoverCostUsd?: number;
};

const CRON_SCOPE = "cron:outreach";
export const outreachCronToken = () => signTask(CRON_SCOPE);
export const verifyOutreachCron = (given: string | null) => verifySignedTask(CRON_SCOPE, given);

export const dailyLimit = () => Math.max(0, Number(process.env.OUTREACH_DAILY ?? 1));

export function smtpConfigured(): boolean {
  return Boolean(process.env.OUTREACH_SMTP_USER && process.env.OUTREACH_SMTP_PASSWORD);
}

/** Day in Brussels (YYYY-MM-DD) and whether it is a weekday there. */
function brussels(now = new Date()): { day: string; weekday: boolean } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { day: `${get("year")}-${get("month")}-${get("day")}`, weekday: !["Sat", "Sun"].includes(get("weekday")) };
}

export async function getSettings(): Promise<OutreachSettings> {
  return ((await settingsDoc().get()).data() as OutreachSettings | undefined) ?? {};
}

export async function setPaused(paused: boolean) {
  await settingsDoc().set({ paused }, { merge: true });
}

export async function listItems(): Promise<OutreachItem[]> {
  const snap = await col().get();
  return snap.docs.map((d) => d.data() as OutreachItem);
}

/** Adds domains as candidates. Domains already in the queue, whatever their status, are left alone. */
export async function addCandidates(raw: string[]): Promise<{ added: number; existing: number; invalid: number }> {
  const domains = new Set<string>();
  let invalid = 0;
  for (const line of raw) {
    if (!line.trim()) continue;
    const d = cleanDomain(line);
    if (d && d.includes(".")) domains.add(d);
    else invalid++;
  }
  let added = 0;
  let existing = 0;
  const now = new Date().toISOString();
  for (const domain of domains) {
    const ref = col().doc(domain);
    const created = await db().runTransaction(async (tx) => {
      if ((await tx.get(ref)).exists) return false;
      tx.set(ref, { domain, status: "candidate", addedAt: now } satisfies OutreachItem);
      return true;
    });
    if (created) added++;
    else existing++;
  }
  return { added, existing, invalid };
}

/** Marks domains as already contacted (outside this queue), so they are never emailed. */
export async function markContacted(raw: string[]): Promise<number> {
  let n = 0;
  const now = new Date().toISOString();
  for (const line of raw) {
    const domain = cleanDomain(line);
    if (!domain) continue;
    await col().doc(domain).set({ domain, status: "sent", addedAt: now, sentAt: now, error: "contacted before the queue" }, { merge: true });
    n++;
  }
  return n;
}

export async function removeItem(domain: string) {
  const ref = col().doc(domain);
  await db().runTransaction(async (tx) => {
    const item = (await tx.get(ref)).data() as OutreachItem | undefined;
    if (item && item.status !== "sent" && item.status !== "sending") tx.update(ref, { status: "removed" });
  });
}

/** Candidates fetched per discovery run, and the pool size below which a run fetches more. */
const DISCOVER_BATCH = () => Math.max(10, Number(process.env.OUTREACH_DISCOVER_BATCH ?? 50));
const MIN_POOL = 10;

/**
 * Tops up the candidates from DataForSEO when fewer than MIN_POOL are waiting or ready,
 * at most once every 20 hours unless forced. Returns how many new domains were added.
 */
export async function discoverCandidates({ force = false } = {}): Promise<{ added: number; note: string }> {
  if (!dataForSeoConfigured()) return { added: 0, note: "DataForSEO not configured." };
  const settings = await getSettings();
  if (!force) {
    if (settings.lastDiscoverAt && Date.now() - Date.parse(settings.lastDiscoverAt) < 20 * 3600_000) return { added: 0, note: "Already ran today." };
    const waiting = (await col().where("status", "in", ["candidate", "ready"]).limit(MIN_POOL).get()).size;
    if (waiting >= MIN_POOL) return { added: 0, note: "Enough candidates." };
  }
  let offset = settings.discoverOffset ?? 0;
  let note: string;
  let added = 0;
  try {
    let r = await fromDataForSeo(DISCOVER_BATCH(), { ...DEFAULT_PROSPECT_OPTIONS, offset });
    // Past the end of the list: start again from the newest domains.
    if (!r.domains.length && offset > 0) {
      offset = 0;
      const spent = r.cost;
      r = await fromDataForSeo(DISCOVER_BATCH(), { ...DEFAULT_PROSPECT_OPTIONS, offset });
      r.cost += spent;
    }
    added = (await addCandidates(r.domains)).added;
    offset += r.domains.length;
    note = `${r.domains.length} domains from DataForSEO, ${added} new ($${r.cost.toFixed(2)}).`;
    await settingsDoc().set(
      { discoverOffset: offset, lastDiscoverAt: new Date().toISOString(), lastDiscover: note, discoverCostUsd: (settings.discoverCostUsd ?? 0) + r.cost },
      { merge: true },
    );
  } catch (err) {
    note = `DataForSEO failed: ${err instanceof Error ? err.message : err}`;
    await settingsDoc().set({ lastDiscoverAt: new Date().toISOString(), lastDiscover: note }, { merge: true });
  }
  return { added, note };
}

/** Puts every skipped domain back as a candidate (after a fix to the checks). */
export async function requeueSkipped(status: "skipped" | "ready" = "skipped"): Promise<number> {
  const snap = await col().where("status", "==", status).get();
  const batch = db().batch();
  for (const d of snap.docs) batch.update(d.ref, { status: "candidate", reason: "" });
  await batch.commit();
  return snap.size;
}

/** Inspects candidates (oldest first) until the time budget runs out. */
export async function inspectCandidates(budgetMs = 40_000): Promise<{ inspected: number; ready: number; remaining: number }> {
  const started = Date.now();
  const snap = await col().where("status", "==", "candidate").limit(50).get();
  const queue = snap.docs.map((d) => d.data() as OutreachItem).sort((a, b) => a.addedAt.localeCompare(b.addedAt));
  let inspected = 0;
  let ready = 0;
  // Three at a time: each one is a few seconds of network calls.
  while (queue.length && Date.now() - started < budgetMs) {
    const batch = queue.splice(0, 3);
    await Promise.all(
      batch.map(async (item) => {
        let update: Partial<OutreachItem>;
        try {
          const p = await inspectProspect(item.domain);
          update = p.keep
            ? { ...p, status: "ready", subject: outreachSubject(p), body: outreachBody(p) }
            : { ...p, status: "skipped" };
        } catch (err) {
          update = { status: "skipped", reason: err instanceof Error ? err.message : "inspection failed" };
        }
        await col().doc(item.domain).update({ ...update, inspectedAt: new Date().toISOString() });
        inspected++;
        if (update.status === "ready") ready++;
      }),
    );
  }
  await settingsDoc().set({ lastInspectAt: new Date().toISOString() }, { merge: true });
  const remaining = (await col().where("status", "==", "candidate").count().get()).data().count;
  return { inspected, ready, remaining };
}

export type SendResult = { sent: string | null; note: string };

/**
 * Sends the oldest ready email, within the daily limit, on weekdays (Brussels).
 * Forced (the admin button): no daily limit and no weekend pause. Manual sends still count for the day.
 * With nothing ready, inspects candidates first.
 */
export async function sendNext({ force = false } = {}): Promise<SendResult> {
  const result = await trySend(force);
  await settingsDoc().set({ lastSendAt: new Date().toISOString(), lastResult: result.note }, { merge: true });
  return result;
}

async function trySend(force: boolean): Promise<SendResult> {
  const settings = await getSettings();
  if (settings.paused) return { sent: null, note: "Paused." };
  if (!smtpConfigured()) return { sent: null, note: "SMTP not configured (OUTREACH_SMTP_USER / OUTREACH_SMTP_PASSWORD)." };
  const { day, weekday } = brussels();
  if (!weekday && !force) return { sent: null, note: "Weekend: nothing sent." };
  const sentToday = (await col().where("sentDay", "==", day).get()).size;
  if (!force && sentToday >= dailyLimit()) return { sent: null, note: `Daily limit reached (${sentToday}/${dailyLimit()}).` };

  let ready = await readyItems();
  if (!ready.length) {
    await inspectCandidates(30_000);
    ready = await readyItems();
  }
  if (!ready.length) return { sent: null, note: "Nothing ready to send." };

  // The first ready email whose mailbox exists (up to 5 tries, so one run never burns the check quota).
  let next: OutreachItem | undefined;
  const rejected: string[] = [];
  for (const item of ready.slice(0, 5)) {
    const ref = col().doc(item.domain);
    // Claim it, so two runs never send the same email.
    const claimed = await db().runTransaction(async (tx) => {
      const cur = (await tx.get(ref)).data() as OutreachItem | undefined;
      if (cur?.status !== "ready") return false;
      tx.update(ref, { status: "sending" });
      return true;
    });
    if (!claimed) continue;
    if (emailCheckConfigured()) {
      let check;
      try {
        check = await checkEmail(item.email!);
      } catch (err) {
        await ref.update({ status: "ready" });
        return { sent: null, note: `Not sent: ${err instanceof Error ? err.message : err}. Will retry next run.` };
      }
      if (!check.ok) {
        await ref.update({ status: "skipped", reason: `email rejected by the check (${check.status})`, emailCheck: check.status });
        rejected.push(`${item.email} (${check.status})`);
        continue;
      }
      await ref.update({ emailCheck: check.status });
    }
    next = item;
    break;
  }
  const rejectedNote = rejected.length ? ` Skipped bad addresses: ${rejected.join(", ")}.` : "";
  if (!next) return { sent: null, note: `Nothing sent.${rejectedNote}` };
  const ref = col().doc(next.domain);

  try {
    const messageId = await sendMail(next.email!, next.subject ?? outreachSubject(next), next.body!);
    await ref.update({ status: "sent", sentAt: new Date().toISOString(), sentDay: day, messageId });
    return { sent: next.domain, note: `Sent to ${next.email} (${next.domain}).${rejectedNote}` };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    await ref.update({ status: "failed", error });
    return { sent: null, note: `Failed for ${next.domain}: ${error}` };
  }
}

async function readyItems(): Promise<OutreachItem[]> {
  const snap = await col().where("status", "==", "ready").limit(100).get();
  return snap.docs
    .map((d) => d.data() as OutreachItem)
    .filter((i) => i.email && i.body)
    .sort((a, b) => (a.inspectedAt ?? "").localeCompare(b.inspectedAt ?? ""));
}

/** Same address line as the outreach template, added to one-off emails that do not have it yet. */
export const OUTREACH_POSTAL_LINE = "21 rue des près, Maizières-lès-Metz, France · spamlyze.com/legal";

export function withPostalLine(body: string): string {
  const text = body.replace(/\r\n/g, "\n").trimEnd();
  return text.includes("spamlyze.com/legal") ? `${text}\n` : `${text}\n${OUTREACH_POSTAL_LINE}\n`;
}

const EMAIL_RE = /^[^\s@]+@([^\s@]+\.[^\s@]+)$/;

/**
 * Sends one email written by hand (a follow-up, a reply...) from the outreach mailbox, with the
 * same sender and address line as the template. Recorded on the recipient domain's doc, so the
 * same recipient + subject is never sent twice and the domain is never cold-emailed afterwards.
 * Does not count towards the daily limit.
 */
export async function sendOneOff(input: { to: string; subject: string; body: string }): Promise<{ ok: boolean; note: string }> {
  const to = input.to.trim().toLowerCase();
  const subject = input.subject.trim();
  const m = EMAIL_RE.exec(to);
  if (!m) return { ok: false, note: "Not a valid email address." };
  if (!subject || !input.body.trim()) return { ok: false, note: "Subject and text are both needed." };
  if (!smtpConfigured()) return { ok: false, note: "SMTP not configured (OUTREACH_SMTP_USER / OUTREACH_SMTP_PASSWORD)." };
  const domain = cleanDomain(m[1]) || m[1];
  const body = withPostalLine(input.body);
  const key = createHash("sha256").update(`${to}\n${subject.toLowerCase()}`).digest("hex").slice(0, 16);
  const ref = col().doc(domain);
  const now = new Date().toISOString();

  const claimed = await db().runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() as OutreachItem | undefined;
    const prev = cur?.oneOffs?.[key];
    // A send stuck in "sending" (crashed run) can be retried after 10 minutes.
    const stuck = prev?.status === "sending" && Date.now() - Date.parse(prev.at) > 10 * 60_000;
    if (prev && prev.status !== "failed" && !stuck) return prev;
    const entry: OneOffEmail = { to, subject, body, status: "sending", at: now };
    if (!cur) tx.set(ref, { domain, status: "sending", addedAt: now, email: to, oneOffs: { [key]: entry } } satisfies OutreachItem);
    else tx.update(ref, { [`oneOffs.${key}`]: entry, ...(cur.status === "sent" ? {} : { status: "sending" }) });
    return null;
  });
  if (claimed) return { ok: false, note: `Already ${claimed.status === "sending" ? "being sent" : "sent"} to ${to} with this subject (${claimed.at.slice(0, 16).replace("T", " ")} UTC). Nothing sent.` };

  try {
    const messageId = await sendMail(to, subject, body);
    const sentAt = new Date().toISOString();
    await ref.update({ [`oneOffs.${key}.status`]: "sent", [`oneOffs.${key}.at`]: sentAt, [`oneOffs.${key}.messageId`]: messageId, status: "sent", sentAt });
    return { ok: true, note: `Sent to ${to}.` };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    // Back to "sent" so the domain is still never cold-emailed; the one-off can be retried.
    await ref.update({ [`oneOffs.${key}.status`]: "failed", [`oneOffs.${key}.error`]: error, status: "sent" });
    return { ok: false, note: `Failed: ${error}` };
  }
}

/** SMTP transport factory (replaced in tests). */
export const smtp = { create: (options: Parameters<typeof nodemailer.createTransport>[0]) => nodemailer.createTransport(options) };

async function sendMail(to: string, subject: string, text: string): Promise<string> {
  const user = process.env.OUTREACH_SMTP_USER!;
  const port = Number(process.env.OUTREACH_SMTP_PORT ?? 465);
  const transport = smtp.create({
    host: process.env.OUTREACH_SMTP_HOST ?? "ssl0.ovh.net",
    port,
    secure: port === 465,
    auth: { user, pass: process.env.OUTREACH_SMTP_PASSWORD! },
    connectionTimeout: 15_000,
    socketTimeout: 20_000,
  });
  const fromName = process.env.OUTREACH_FROM_NAME ?? "Mike from Spamlyze";
  const info = await transport.sendMail({
    from: { name: fromName, address: user },
    to,
    subject,
    text,
    headers: { "List-Unsubscribe": `<mailto:${user}?subject=unsubscribe>` },
  });
  return info.messageId;
}
