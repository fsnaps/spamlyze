import "server-only";
import { sendEmail } from "@/lib/brevo";
import { layout } from "@/lib/deep/emails";
import { site } from "@/lib/site";
import { confirmDays, friendPercentOff, secondPercentOff, thirdPercentOff } from "./config";
import type { Referrer, Reward, Tier } from "./program";

// Emails of the referral program. They never say who the friend is, nor which site they checked.

const p = (html: string) => `<p style="margin:0 0 12px;line-height:1.6;color:#57534e">${html}</p>`;
const strong = (s: string) => `<strong style="color:#1c1917">${s}</strong>`;
const share = (r: Referrer) => `${site.url}/r/${r.code}`;
const track = (r: Referrer) => `${site.url}/api/referrals/open?k=${r.token}`;
const percentOf = (r: Referrer) => r.friendPercentOff ?? friendPercentOff();

const shareBox = (r: Referrer) => `<div style="margin:0 0 16px;padding:14px 16px;border:1px solid #e7e5e4;border-radius:12px;background:#fafaf9">
<p style="margin:0 0 6px;font-size:13px;color:#57534e">Your link (the discount applies by itself)</p>
<p style="margin:0;font-weight:600"><a href="${share(r)}" style="color:#dc2626">${share(r)}</a></p>
</div>`;

const ladder = () => `<ul style="margin:0 0 16px;padding-left:20px;line-height:1.8;color:#57534e">
<li>${strong("1 friend:")} one month of Monitoring for one site</li>
<li>${strong("2 friends:")} ${secondPercentOff()}% off your next purchase</li>
<li>${strong("3 friends:")} ${thirdPercentOff()}% off another purchase, and an invitation to our partner program when it opens</li>
</ul>`;

const rules = () =>
  `<p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#57534e">A friend counts ${confirmDays("deep")} days after buying their first Deep Report, or ${confirmDays("monitoring")} days after starting Monitoring, if it wasn't refunded. When you share your link, say that you get a reward. <a href="${site.url}/terms#referrals" style="color:#57534e">Terms</a>.</p>`;

/** Under the main button of the "report ready" and Monitoring welcome emails. */
export function referralBlock(r: Referrer | null): string {
  if (!r) return "";
  return `<div style="margin:20px 0 0;padding:16px 18px;border:1px solid #e7e5e4;border-radius:12px;background:#fafaf9">
<p style="margin:0 0 6px;font-size:12px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:#dc2626">Refer a friend</p>
<p style="margin:0 0 8px;line-height:1.6;font-weight:600">Give ${percentOf(r)}% off, get a month of Monitoring</p>
<p style="margin:0 0 8px;line-height:1.6;color:#57534e">Share your link: friends get ${percentOf(r)}% off their first purchase. Your first friend earns you a month of Monitoring, the second ${secondPercentOff()}% off, the third ${thirdPercentOff()}% off.</p>
<p style="margin:0 0 8px;line-height:1.6"><a href="${share(r)}" style="color:#dc2626;font-weight:600">${share(r)}</a></p>
<p style="margin:0"><a href="${track(r)}" style="color:#dc2626;font-weight:600">Follow your referrals</a> <span style="font-size:13px;color:#57534e">(no account needed)</span></p>
</div>`;
}

export const inviteSubject = (r: Pick<Referrer, "friendPercentOff">) => `Give ${r.friendPercentOff ?? friendPercentOff()}% off Spamlyze, get a month of Monitoring`;

const stopLine = (r: Referrer) =>
  `<p style="margin:20px 0 0;font-size:12px;color:#57534e">You get this email because you bought from Spamlyze. <a href="${track(r)}&amp;stop=1" style="color:#57534e">Stop referral emails</a>.</p>`;

export const PAST_BUYER_SUBJECT = "300 reports later, we have something for you";
/** Sent once, from the admin page, to those who bought a Deep Report before the program existed. */
export function pastBuyerHtml(r: Referrer): string {
  return layout(
    "We're launching our referral program, and you're first in line",
    `${p("Hi,")}
${p(`Spamlyze has now run ${strong("more than 300 reports")}. You're one of the first customers who trusted us with a Deep Report, and we wanted to say it properly: thank you.`)}
${p("We're a bit excited about what comes next. We'd like to build a community of site owners who help each other stay on the right side of Google's spam updates, and it starts with the people who already know us.")}
${p(`So here is your own link. Anyone who uses it gets ${strong(`${percentOf(r)}% off`)} their first Deep Report or first month of Monitoring, and you earn a reward for each of your first three friends:`)}
${shareBox(r)}
${ladder()}
${p("And if there's something you'd like Spamlyze to do better, just reply to this email. We read everything.")}
${p("Thank you for being here early,<br>The Spamlyze team")}
${rules()}`,
    track(r),
    "Follow my referrals",
    `${noAccount}
${stopLine(r)}`,
  );
}
export const sendPastBuyer = (r: Referrer, to = r.email) => sendEmail(to, PAST_BUYER_SUBJECT, pastBuyerHtml(r));

export function inviteHtml(r: Referrer): string {
  return layout(
    "Know someone whose site could be at risk?",
    `${p(`Thanks for being a Spamlyze customer. You can now share it: anyone who uses your link gets ${strong(`${percentOf(r)}% off`)} their first Deep Report or first month of Monitoring, and you earn a reward for each of your first three friends.`)}
${shareBox(r)}
${ladder()}
${rules()}`,
    track(r),
    "Follow my referrals",
    `${noAccount}
${stopLine(r)}`,
  );
}
export const sendInvite = (r: Referrer, to = r.email) => sendEmail(to, inviteSubject(r), inviteHtml(r));

const until = (reward: Reward) => reward.expiresAt!.toDate().toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });
const noAccount = `<p style="margin:16px 0 0;font-size:13px;color:#57534e">No account needed: this private link opens your page. Keep it to yourself.</p>`;

export function rewardEmail(r: Referrer, tier: Tier, reward: Reward): { subject: string; html: string } {
  const still = `Your link is still <a href="${share(r)}" style="color:#dc2626">${share(r)}</a>.`;
  const next = [
    p(`Next: a second friend gets you ${strong(`${secondPercentOff()}% off`)} your next purchase. ${still}`),
    p(`Next: a third friend gets you ${strong(`${thirdPercentOff()}% off`)} another purchase. ${still}`),
    p("You also reached the last step: we're preparing a partner program that pays a share of the sales you bring. You're on the list, and we'll write to you when it opens."),
  ][tier - 1];
  if (!reward.code) {
    return {
      subject: "Your first referral earned you a free month",
      html: layout(
        "Your next month is on us",
        `${p("Someone you referred bought from Spamlyze. Thank you!")}${p("We take one month of the one-site Monitoring plan off your next invoice. There is nothing to do.")}${next}`,
        track(r),
        "Follow my referrals",
        noAccount,
      ),
    };
  }
  if (tier === 1) {
    return {
      subject: "Your first referral earned you a free month of Monitoring",
      html: layout(
        "You earned a month of Monitoring",
        `${p(`Someone you referred bought from Spamlyze. Thank you! Your free month of Monitoring, for one site, is ready: activate it in one click until ${until(reward)}.`)}
${p("The subscription needs a card and renews at the regular price after the free month. You can cancel anytime before that from “Manage billing”.")}${next}`,
        track(r),
        "Activate my free month",
        noAccount,
      ),
    };
  }
  return {
    subject: `Your ${tier === 2 ? "second" : "third"} referral earned you ${reward.percentOff}% off`,
    html: layout(
      `You earned ${reward.percentOff}% off`,
      `${p(`${tier === 2 ? "A second" : "A third"} friend bought from Spamlyze thanks to you. Use your ${strong(`${reward.percentOff}% off`)} in one click, until ${until(reward)}: on a Deep Report, or on a month of Monitoring, including your next invoice if you're already subscribed.`)}
${next}`,
      track(r),
      "Use my reward",
      noAccount,
    ),
  };
}
export function sendReward(r: Referrer, tier: Tier, reward: Reward) {
  const { subject, html } = rewardEmail(r, tier, reward);
  return sendEmail(r.email, subject, html);
}

export const thanksHtml = (r: Referrer) =>
  layout(
    `${r.confirmed} friends and counting`,
    `${p("Another person you referred bought from Spamlyze. Thank you!")}${p("You're on the list for our partner program, which will pay a share of the sales you bring. We'll write to you when it opens.")}`,
    track(r),
    "Follow my referrals",
    `<p style="margin:20px 0 0;font-size:12px;color:#57534e"><a href="${track(r)}&amp;stop=1" style="color:#57534e">Stop referral emails</a></p>`,
  );
export const sendThanks = (r: Referrer) => sendEmail(r.email, `Thank you: ${r.confirmed} friends referred`, thanksHtml(r));
