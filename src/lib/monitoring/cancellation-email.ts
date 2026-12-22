import "server-only";
import { sendEmail } from "@/lib/brevo";
import { layout } from "@/lib/deep/emails";
import { site } from "@/lib/site";

// Confirms a cancellation, once: when it is scheduled from the Stripe portal, or when the subscription
// stops without having been scheduled (refund, card that keeps failing...).
// Public copy rule: never say how often we check, never promise a result.

const p = (html: string) => `<p style="margin:0 0 12px;line-height:1.6;color:#57534e">${html}</p>`;

/** `endsAt`: end of the paid period, in seconds. Null when the subscription is already over. */
export function cancellationHtml(endsAt: number | null): string {
  const manage = `${site.url}/monitoring/subscribe`;
  const reports = "Your Deep Reports stay available at their links.";
  const question = "Any question, or something we could have done better? Just reply to this email.";
  if (endsAt === null) {
    return layout(
      "Your Monitoring subscription has ended",
      `${p("You won't be charged again. We've stopped following your sites and your dashboard is closed.")}
${p(reports)}
${p(question)}`,
      manage,
      "Subscribe again",
    );
  }
  const day = new Date(endsAt * 1000).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });
  return layout(
    "Your cancellation is confirmed",
    `${p(`Your Monitoring subscription ends on <strong style="color:#1c1917">${day}</strong>. You won't be charged for another month.`)}
${p(`Until then nothing changes: your dashboard stays open and we keep following your sites. After that, your dashboard closes. ${reports}`)}
${p(`Changed your mind? Before that date, you can undo the cancellation from "Manage billing". ${question}`)}`,
    manage,
    "Manage my subscription",
  );
}

export const sendCancellation = (to: string, endsAt: number | null) =>
  sendEmail(to, endsAt === null ? "Your Monitoring subscription has ended" : "Your Monitoring subscription is canceled", cancellationHtml(endsAt));
