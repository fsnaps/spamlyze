import "server-only";
import { sendEmail, sendEmailDetailed } from "@/lib/brevo";
import { gscEnabled } from "@/lib/gsc/oauth";
import { site } from "@/lib/site";
import { offerEnds, usd, type MonitoringUpsell } from "@/lib/monitoring/upsell";

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** `after`: a block under the main button (an offer that must not get in the way of the report). */
export function layout(title: string, body: string, link: string, cta: string, after = "") {
  return `<!doctype html><html><body style="margin:0;background:#fafaf9;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1c1917">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e7e5e4;border-radius:16px">
<tr><td style="padding:32px">
<p style="margin:0 0 24px;font-weight:600;font-size:16px"><span style="display:inline-block;background:#dc2626;color:#fff;border-radius:6px;width:24px;height:24px;line-height:24px;text-align:center;margin-right:8px">S</span>Spamlyze</p>
<h1 style="margin:0 0 12px;font-size:22px">${title}</h1>
${body}
<p style="margin:28px 0"><a href="${link}" style="background:#dc2626;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:10px;display:inline-block">${cta}</a></p>
<p style="margin:0;font-size:13px;color:#57534e">Or copy this link: <a href="${link}" style="color:#dc2626">${link}</a></p>
${after}
</td></tr></table>
<p style="font-size:12px;color:#57534e;margin-top:16px">Spamlyze · ${escape(site.contactEmail)} · Not affiliated with Google.</p>
</td></tr></table></body></html>`;
}

export function reportLink(id: string) {
  return `${site.url}/deep/${id}`;
}

/** The case for Search Console, for reports that don't have it yet. */
function gscBlock(id: string, intro: string) {
  if (!gscEnabled()) return "";
  return `<div style="margin:20px 0 0;padding:16px 18px;border:2px solid #dc2626;border-radius:12px">
<p style="margin:0 0 6px;font-size:12px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:#dc2626">Strongly recommended</p>
<p style="margin:0 0 8px;line-height:1.6;font-weight:600">Connect Google Search Console</p>
<p style="margin:0 0 8px;line-height:1.6;color:#57534e">${intro} With your clicks before and after each spam and core update, the report tells you whether you were actually hit, and reviews the pages that lost traffic first. Without it, it can only estimate your exposure from public pages.</p>
<p style="margin:0 0 12px;line-height:1.6;color:#57534e;font-size:13px">Read-only access: we import your clicks once, revoke the access right away and can't change anything in your account.</p>
<p style="margin:0"><a href="${reportLink(id)}#search-console" style="color:#dc2626;font-weight:600">Connect Search Console from your report</a></p>
</div>`;
}

export function sendDeepStarted(
  to: string,
  id: string,
  domain: string,
  maxPages = 500,
  hasGsc = false,
  waitsForGsc = false,
) {
  const d = escape(domain);
  if (waitsForGsc && !hasGsc && gscEnabled()) {
    return sendEmail(
      to,
      `Your Deep Report for ${domain}: one step before we start`,
      layout(
        `Thanks! Connect Search Console before we start`,
        `<p style="margin:0 0 12px;line-height:1.6;color:#57534e">Your payment for the Deep Report of ${d} is confirmed. Before we review up to ${maxPages.toLocaleString("en-US")} pages, connect Google Search Console: the report starts as soon as it's connected, and is built on your real traffic.</p>
<p style="margin:0;line-height:1.6;color:#57534e">You can also start it without Search Console from the report page. If you do nothing, it starts on its own within a few minutes, and you can still add Search Console later. Keep this email to find your report again.</p>
${gscBlock(id, "It takes a minute.")}`,
        reportLink(id),
        "Open my report",
      ),
    );
  }
  return sendEmail(
    to,
    `Your Deep Report for ${domain} is on its way`,
    layout(
      `Thanks! Your Deep Report for ${d} is starting`,
      `<p style="margin:0 0 12px;line-height:1.6;color:#57534e">We're reviewing up to ${maxPages.toLocaleString("en-US")} pages of ${d} one by one. ${maxPages > 500 ? "On a site this size it takes 30 to 60 minutes." : "It takes 5 to 15 minutes while the report page is open."}</p>
<p style="margin:0;line-height:1.6;color:#57534e">If you closed the page, open the link below: the analysis picks up where it left off. Keep this email to find your report again.</p>
${hasGsc ? "" : gscBlock(id, "Do it while the analysis runs: it takes a minute.")}`,
      reportLink(id),
      "Follow your report",
    ),
  );
}

/**
 * Monitoring after the report, with the first month offer while it lasts.
 * Public copy rule: never state how often sites are re-checked, and never promise a result.
 */
function monitoringBlock(upsell: MonitoringUpsell, domain: string) {
  const { plan, percentOff, firstMonthCents, offerUntil } = upsell;
  const price = percentOff
    ? `<strong>${usd(firstMonthCents)}</strong> for your first month instead of ${usd(plan.priceCents)}, then ${usd(plan.priceCents)}/month. Cancel anytime.${offerUntil ? ` Offer ends ${offerEnds(offerUntil)}.` : ""}`
    : `${usd(plan.priceCents)}/month. Cancel anytime.`;
  return `<div style="margin:28px 0 0;padding:16px 18px;border:1px solid #e7e5e4;border-radius:12px;background:#fafaf9">
<p style="margin:0 0 6px;font-size:12px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:#dc2626">${percentOff ? `Monitoring · First month ${percentOff}% off` : "Monitoring"}</p>
<p style="margin:0 0 8px;line-height:1.6;font-weight:600">Keep ${escape(domain)} under watch</p>
<p style="margin:0 0 8px;line-height:1.6;color:#57534e">Turn this action plan into a dashboard you tick off. Spamlyze re-checks what you mark as done and runs new analyses of your site, including when Google rolls out an update.</p>
<p style="margin:0 0 12px;line-height:1.6;color:#57534e;font-size:13px">${price}</p>
<p style="margin:0"><a href="${site.url}${upsell.subscribePath}" style="color:#dc2626;font-weight:600">${percentOff ? `Start Monitoring for ${usd(firstMonthCents)}` : "Start Monitoring"}</a> <span style="color:#57534e">·</span> <a href="${site.url}${upsell.learnPath}" style="color:#57534e">How it works</a></p>
</div>`;
}

export function sendDeepReady(
  to: string,
  id: string,
  domain: string,
  score?: number,
  level?: string,
  hasGsc = false,
  upsell: MonitoringUpsell | null = null,
  /** The buyer's referral link (referrals/emails.ts), or "". */
  referral = "",
  /** Set when the site is bigger than the size bought. */
  partial: { title: string } | null = null,
) {
  const d = escape(domain);
  const verdict =
    score === undefined
      ? ""
      : `<p style="margin:0 0 12px;line-height:1.6">Risk score: <strong>${score}/100</strong> (${escape(level ?? "")}).</p>${partial ? `<p style="margin:0 0 12px;line-height:1.6;color:#57534e">${escape(partial.title)} The score rates the pages we read.</p>` : ""}`;
  return sendEmail(
    to,
    `Your Deep Report for ${domain} is ready`,
    layout(
      `Your Deep Report for ${d} is ready`,
      `${verdict}<p style="margin:0;line-height:1.6;color:#57534e">Your prioritized action plan and the list of pages to review are waiting. You can save the report as a PDF from the page.</p>
${hasGsc ? "" : gscBlock(id, "Your report doesn't include your traffic yet. Connect it and we update the report in a few minutes, at no extra cost.")}`,
      reportLink(id),
      "Open my report",
      `${upsell && !upsell.subscribed ? monitoringBlock(upsell, domain) : ""}${referral}`,
    ),
  );
}

/** The site's robots.txt stopped the report after payment: nothing to read, the page says how to get it run again. */
export function sendDeepBlocked(to: string, id: string, domain: string) {
  const d = escape(domain);
  return sendEmail(
    to,
    `We couldn't analyze ${domain}`,
    layout(
      `We couldn't analyze ${d}`,
      `<p style="margin:0;line-height:1.6;color:#57534e">The robots.txt of ${d} blocks crawlers, so we couldn't read its pages. Allow SpamlyzeBot (or all crawlers), then reply to this email or write to ${escape(site.contactEmail)}: we'll run your report again for free.</p>`,
      reportLink(id),
      "Open my report",
    ),
  );
}

export function sendDeepSignIn(to: string, id: string, domain: string, token: string) {
  const d = escape(domain);
  return sendEmail(
    to,
    `Your sign-in link for the ${domain} Deep Report`,
    layout(
      `Open your private Deep Report`,
      `<p style="margin:0;line-height:1.6;color:#57534e">Someone (hopefully you) asked to open the private Deep Report for ${d}. This link works for one hour and keeps this browser signed in to the report. If you didn't ask for it, you can ignore this email.</p>`,
      `${site.url}/api/deep/${id}/access?k=${encodeURIComponent(token)}`,
      "Open my report",
    ),
  );
}

/** Deep Reports scoring at least this get the Monitoring reminder (decided by fs: over 40/100). */
export const monitoringReminderMinScore = () => Number(process.env.MONITORING_REMINDER_MIN_SCORE ?? 40);

/** When the reminder goes out: 12 h before the first month offer ends, else 2 days after the report. */
export function monitoringReminderAt(upsell: MonitoringUpsell, now = Date.now()): number {
  if (upsell.percentOff && upsell.offerUntil) {
    const at = upsell.offerUntil - 12 * 3_600_000;
    // Report finished late in the window: still send it, a couple of hours after the report email.
    return Math.max(at, Math.min(now + 2 * 3_600_000, upsell.offerUntil - 3_600_000));
  }
  return now + 48 * 3_600_000;
}

export function monitoringReminderHtml(id: string, domain: string, score: number, level: string, upsell: MonitoringUpsell) {
  const d = escape(domain);
  return layout(
    upsell.percentOff ? `Your Monitoring offer for ${d} ends soon` : `Keep ${d}'s action plan on track`,
    `<p style="margin:0 0 12px;line-height:1.6">Your Deep Report gave ${d} a risk score of <strong>${score}/100</strong> (${escape(level)}), so its action plan has real work in it.</p>
<p style="margin:0;line-height:1.6;color:#57534e">Monitoring starts from that report: tick each action off as you fix it, Spamlyze re-checks what you mark as done and runs new analyses of your site, including when Google rolls out an update. You see what's left on one dashboard.</p>
<p style="margin:12px 0 0;line-height:1.6;color:#57534e;font-size:14px">${
      upsell.percentOff
        ? `<strong style="color:#1c1917">${usd(upsell.firstMonthCents)}</strong> for your first month instead of ${usd(upsell.plan.priceCents)}, then ${usd(upsell.plan.priceCents)}/month. Cancel anytime.${upsell.offerUntil ? ` Offer ends ${offerEnds(upsell.offerUntil)}.` : ""}`
        : `${usd(upsell.plan.priceCents)}/month. Cancel anytime.`
    } <a href="${site.url}${upsell.learnPath}" style="color:#57534e">How it works</a></p>`,
    `${site.url}${upsell.subscribePath}`,
    upsell.percentOff ? `Start Monitoring for ${usd(upsell.firstMonthCents)}` : "Start Monitoring",
  );
}

/** Schedules the Monitoring reminder through Brevo and returns its message id (to cancel it on subscription). */
export async function scheduleMonitoringReminder(
  to: string,
  id: string,
  domain: string,
  score: number,
  level: string,
  upsell: MonitoringUpsell,
): Promise<string | undefined> {
  const subject = upsell.percentOff
    ? `Your ${upsell.percentOff}% off Monitoring for ${domain} ends soon`
    : `Keep ${domain}'s action plan on track`;
  const res = await sendEmailDetailed(to, subject, monitoringReminderHtml(id, domain, score, level, upsell), {
    scheduledAt: new Date(monitoringReminderAt(upsell)),
  });
  return res.messageId;
}
