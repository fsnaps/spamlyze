// Outreach queue against the Firestore emulator, with fake sites and a fake SMTP transport:
//   npx firebase-tools emulators:start --only firestore --project demo-spamlyze
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npm run test:outreach
import assert from "node:assert/strict";
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.log("skipped: set FIRESTORE_EMULATOR_HOST to run the outreach test");
  process.exit(0);
}
process.env.GOOGLE_CLOUD_PROJECT ??= "demo-spamlyze";
await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${process.env.GOOGLE_CLOUD_PROJECT}/databases/(default)/documents`, { method: "DELETE" });
const realFetch = globalThis.fetch;
const dfsCalls: Record<string, unknown>[] = [];

dns.promises.lookup = (async () => [{ address: "93.184.216.34", family: 4 }]) as never;
syncBuiltinESMExports();

const now = Date.now();
const iso = (daysAgo: number) => new Date(now - daysAgo * 86_400_000).toISOString();
const urls = (host: string, n: number) => Array.from({ length: n }, (_, i) => `<url><loc>https://${host}/best-${i}/</loc><lastmod>${iso(i % 60)}</lastmod></url>`).join("");
const pages: Record<string, string> = {
  "https://young-aff.com/sitemap.xml": `<urlset>${urls("young-aff.com", 1800)}</urlset>`,
  "https://young-aff.com/": `<html lang="en"><body><a href="/contact/">Contact</a> As an Amazon Associate I earn from qualifying purchases.</body></html>`,
  "https://young-aff.com/contact/": `<html><body><a href="mailto:contact@young-aff.com">Email us</a></body></html>`,
  "https://no-email.com/sitemap.xml": `<urlset>${urls("no-email.com", 900)}</urlset>`,
  "https://no-email.com/": `<html lang="en"><body><a href="https://amzn.to/x">Buy</a></body></html>`,
  "https://busy-old.com/sitemap.xml": `<urlset>${urls("busy-old.com", 2500)}</urlset>`,
  "https://busy-old.com/": `<html lang="en"><body>We may earn a commission. <a href="mailto:contact@busy-old.com">Mail</a></body></html>`,
  "https://no-rdap.com/sitemap.xml": `<urlset>${urls("no-rdap.com", 800)}</urlset>`,
  "https://slow.com/sitemap.xml": `<urlset>${urls("slow.com", 400)}</urlset>`,
  "https://nofollow-aff.com/sitemap.xml": `<urlset>${urls("nofollow-aff.com", 1000)}</urlset>`,
  "https://nofollow-aff.com/": `<html lang="en"><body><a href="https://www.walmart.com/ip/123" rel="nofollow noopener">See price</a> <a href="mailto:hi@nofollow-aff.com">Mail</a></body></html>`,
  "https://old-site.com/sitemap.xml": `<urlset>${urls("old-site.com", 900)}</urlset>`,
};
const rdap: Record<string, string> = { "nofollow-aff.com": iso(300), "young-aff.com": iso(90), "no-email.com": iso(40), "old-site.com": iso(4000), "slow.com": iso(170), "busy-old.com": iso(5000) };
globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
  const url = input.toString();
  if (url.startsWith("http://127.0.0.1") || url.includes("googleapis")) return realFetch(input, init);
  if (url.startsWith("https://emailverifier.reoon.com/")) {
    const email = new URL(url).searchParams.get("email")!;
    checked.push(email);
    return Response.json(email.startsWith("bounce@") ? { status: "invalid", is_deliverable: false } : { status: "role_account", is_deliverable: true });
  }
  if (url.startsWith("https://api.dataforseo.com/")) {
    dfsCalls.push(JSON.parse(String(init?.body))[0]);
    const offset = dfsCalls.at(-1)!.offset as number;
    const all = ["young-aff2.com", "young-aff.com", "found-1.com"];
    return Response.json({ cost: 0.18, tasks: [{ status_code: 20000, status_message: "Ok.", result: [{ items: all.slice(offset).map((domain) => ({ domain })) }] }] });
  }
  // Registry RDAP found through IANA's bootstrap; rdap.org refuses cloud servers (as in production).
  if (url === "https://data.iana.org/rdap/dns.json") return Response.json({ services: [[["com", "net"], ["https://rdap.verisign.com/com/v1/"]]] });
  if (url.startsWith("https://rdap.org/")) return new Response("rate limited", { status: 429 });
  const r = /^https:\/\/rdap\.verisign\.com\/com\/v1\/domain\/(.+)$/.exec(url);
  if (r) return rdap[r[1]] ? Response.json({ events: [{ eventAction: "registration", eventDate: rdap[r[1]] }] }) : new Response("nf", { status: 404 });
  const body = pages[url];
  return body === undefined ? new Response("nf", { status: 404 }) : new Response(body, { status: 200 });
}) as typeof fetch;

const checked: string[] = [];
const sent: { to: string; subject: string; text: string; from: unknown; headers: unknown }[] = [];
const q = await import("../src/lib/outreach/queue");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
q.smtp.create = (() => ({ sendMail: async (m: (typeof sent)[number]) => (sent.push(m), { messageId: `<m${sent.length}@test>` }) })) as any;

// Not configured: nothing sent.
delete process.env.OUTREACH_SMTP_PASSWORD;
assert.match((await q.sendNext({ force: true })).note, /SMTP not configured/);
process.env.OUTREACH_SMTP_USER = "mike@spamlyze.com";
process.env.OUTREACH_SMTP_PASSWORD = "x";

const added = await q.addCandidates(["young-aff.com", "https://www.no-email.com/", "old-site.com", "young-aff.com", "not a domain", "slow.com", "nofollow-aff.com", "busy-old.com", "www.no-rdap.com"]);
assert.deepEqual(added, { added: 7, existing: 0, invalid: 1 });
assert.equal((await q.addCandidates(["young-aff.com"])).existing, 1);
await q.markContacted(["already.com"]);

const r = await q.inspectCandidates();
assert.deepEqual(r, { inspected: 7, ready: 3, remaining: 0 });
const items = new Map((await q.listItems()).map((i) => [i.domain, i]));
assert.equal(items.get("young-aff.com")!.status, "ready");
assert.equal(items.get("young-aff.com")!.email, "contact@young-aff.com");
assert.match(items.get("young-aff.com")!.body!, /about 1,800 pages since .+, so roughly 20 a day/);
assert.equal(items.get("no-email.com")!.status, "skipped");
assert.match(items.get("no-email.com")!.reason!, /no published email/);
assert.match(items.get("old-site.com")!.reason!, /old domain, only 900 pages/);
assert.equal(items.get("already.com")!.status, "sent");
assert.match(items.get("no-rdap.com")!.reason!, /old domain, only 800 pages/);
assert.match(items.get("slow.com")!.reason!, /only 2\.4 pages a day/);
assert.equal(items.get("nofollow-aff.com")!.status, "ready");
assert.equal(items.get("nofollow-aff.com")!.signals, "nofollow shop links");
await q.removeItem("nofollow-aff.com");
assert.equal(items.get("busy-old.com")!.status, "ready");
assert.match(items.get("busy-old.com")!.body!, /It has about 2,500 pages, and about 1,2\d0 of them were published or updated in the last 30 days\./);
await q.removeItem("busy-old.com");

// Paused: nothing sent.
await q.setPaused(true);
assert.equal((await q.sendNext({ force: true })).note, "Paused.");
await q.setPaused(false);

// Mailbox check: a ready address that doesn't exist is skipped, and the next one is sent.
process.env.REOON_API_KEY = "k";
const { db } = await import("../src/lib/firebase-admin");
await db().collection("outreach").doc("bad-mail.com").set({ domain: "bad-mail.com", status: "ready", email: "bounce@bad-mail.com", subject: "s", body: "b", addedAt: "0", inspectedAt: "0" });
const s = await q.sendNext({ force: true });
assert.equal(s.sent, "young-aff.com", s.note);
assert.match(s.note, /Skipped bad addresses: bounce@bad-mail\.com \(invalid\)/);
assert.deepEqual(checked, ["bounce@bad-mail.com", "contact@young-aff.com"]);
const bad = (await q.listItems()).find((i) => i.domain === "bad-mail.com")!;
assert.equal(bad.status, "skipped");
assert.equal(bad.emailCheck, "invalid");
assert.equal(sent.length, 1);
assert.equal(sent[0].to, "contact@young-aff.com");
assert.equal(sent[0].subject, "young-aff.com and the December spam update");
assert.match(sent[0].text, /^Hi,\n/);
assert.match(sent[0].text, /utm_source=outreach/);
assert.deepEqual(sent[0].from, { name: "Mike from Spamlyze", address: "mike@spamlyze.com" });

// Daily limit (1): the scheduled run sends nothing more today (or it's the weekend)...
await q.addCandidates(["young-aff2.com"]);
assert.match((await q.sendNext()).note, /Daily limit reached|Weekend/);
assert.equal(sent.length, 1);
// ...but the admin button has no daily limit.
assert.doesNotMatch((await q.sendNext({ force: true })).note, /Daily limit/);

// Removed items are never sent; sent items can't be removed.
await q.removeItem("young-aff.com");
assert.equal((await q.listItems()).find((i) => i.domain === "young-aff.com")!.status, "sent");

// Discovery: off without credentials; then adds only new domains, pages on, once a day.
assert.equal((await q.discoverCandidates()).note, "DataForSEO not configured.");
process.env.DATAFORSEO_LOGIN = "a";
process.env.DATAFORSEO_PASSWORD = "b";
const d1 = await q.discoverCandidates();
assert.equal(d1.added, 1, d1.note); // found-1.com (young-aff*.com already queued)
assert.equal(dfsCalls[0].offset, 0);
assert.deepEqual((dfsCalls[0].filters as unknown[])[4], ["tld", "in", ["com", "net", "org", "io", "co", "us", "ca", "au", "uk", "nz"]]);
assert.equal((await q.discoverCandidates()).note, "Already ran today.");
const d2 = await q.discoverCandidates({ force: true });
assert.equal(dfsCalls.at(-1)!.offset, 0, "past the end: starts again from the newest");
assert.equal(d2.added, 0);
assert.ok(Math.abs(((await q.getSettings()).discoverCostUsd ?? 0) - 0.54) < 1e-9);

// Skipped domains can be checked again.
const skippedBefore = (await q.listItems()).filter((i) => i.status === "skipped").length;
assert.equal(await q.requeueSkipped(), skippedBefore);
assert.equal((await q.listItems()).filter((i) => i.status === "skipped").length, 0);
const readyBefore = (await q.listItems()).filter((i) => i.status === "ready").length;
assert.equal(await q.requeueSkipped("ready"), readyBefore);
assert.equal((await q.listItems()).filter((i) => i.status === "ready").length, 0);

// One-off email: template sender, address line added, never twice, domain never cold-emailed after.
const before = sent.length;
await q.addCandidates(["followup.com"]);
const o1 = await q.sendOneOff({ to: " Contact@FollowUp.com ", subject: "A Spamlyze check on followup.com", body: "Hi,\r\n\nQuestion?\n\nBest,\nMike\nSpamlyze · https://spamlyze.com\n\n" });
assert.ok(o1.ok, o1.note);
assert.equal(sent.length, before + 1);
assert.equal(sent.at(-1)!.to, "contact@followup.com");
assert.equal(sent.at(-1)!.text, `Hi,\n\nQuestion?\n\nBest,\nMike\nSpamlyze · https://spamlyze.com\n${q.OUTREACH_POSTAL_LINE}\n`);
assert.deepEqual(sent.at(-1)!.from, { name: "Mike from Spamlyze", address: "mike@spamlyze.com" });
const o2 = await q.sendOneOff({ to: "contact@followup.com", subject: "a spamlyze check on followup.com", body: "again" });
assert.equal(o2.ok, false);
assert.match(o2.note, /Already sent/);
assert.equal(sent.length, before + 1);
const fu = (await q.listItems()).find((i) => i.domain === "followup.com")!;
assert.equal(fu.status, "sent");
assert.equal(Object.values(fu.oneOffs!)[0].status, "sent");
assert.equal(q.withPostalLine("x\nspamlyze.com/legal"), "x\nspamlyze.com/legal\n");
assert.match((await q.sendOneOff({ to: "nope", subject: "s", body: "b" })).note, /valid email/);

console.log("outreach queue: ok");
process.exit(0);
