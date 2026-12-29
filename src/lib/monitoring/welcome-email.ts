import "server-only";
import { sendEmail } from "@/lib/brevo";
import { layout } from "@/lib/deep/emails";
import { site } from "@/lib/site";
import { autoChecksEnabled } from "./config";
import type { MonitoringPlan } from "./plans";

// Sent once, when a subscription starts: what it follows and what to do first. The receipt comes from Stripe.
// Public copy rule: never say how often we check, never promise a result.

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const p = (html: string) => `<p style="margin:0 0 12px;line-height:1.6;color:#57534e">${html}</p>`;

/** `domain`: the site of the Deep Report they subscribed from, already on their dashboard. */
export function welcomeHtml(plan: Pick<MonitoringPlan, "name" | "sites">, domain: string | null, referral = ""): string {
  const first = domain
    ? `<strong style="color:#1c1917">Your Deep Report of ${escape(domain)} is loaded.</strong> Its action plan is on your dashboard: mark actions as done ${autoChecksEnabled() ? "and we'll check them" : "as you go"}.`
    : `<strong style="color:#1c1917">Add your ${plan.sites > 1 ? "first " : ""}site from your dashboard.</strong> We start with a Deep Report of it, or with the one you already have, and turn it into an action plan you tick off.`;
  return layout(
    "Your Monitoring subscription is active",
    `${p(`Thanks for subscribing to ${escape(plan.name)}.`)}
${p(first)}
${p("We also run new analyses of your site, including when Google rolls out an update.")}
${p(`Card, invoices, plan change or cancellation: <a href="${site.url}/monitoring/subscribe" style="color:#dc2626">manage your subscription</a>. Any question? Just reply to this email.`)}
<p style="margin:20px 0 0;font-size:13px;line-height:1.6;color:#57534e">Spamlyze suggests preventive actions. It can't guarantee that a site won't be affected by a Google update.</p>`,
    `${site.url}/monitor`,
    "Open my dashboard",
    referral,
  );
}

export const sendWelcome = (to: string, plan: Pick<MonitoringPlan, "name" | "sites">, domain: string | null, referral = "") =>
  sendEmail(to, "Your Monitoring subscription is active", welcomeHtml(plan, domain, referral));
