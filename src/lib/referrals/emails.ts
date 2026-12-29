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
<p style="margin:0"><a href="${track(r)}" style="color:#dc2626;font-weight:600">Follow your referrals</a></p>
</div>`;
}

export const inviteSubject = (r: Pick<Referrer, "friendPercentOff">) => `Give ${r.friendPercentOff ?? friendPercentOff()}% off Spamlyze, get a month of Monitoring`;

export function inviteHtml(r: Referrer): string {
  return layout(
    "Know someone whose site could be at risk?",
    `${p(`Thanks for being a Spamlyze customer. You can now share it: anyone who uses your link gets ${strong(`${percentOf(r)}% off`)} their first Deep Report or first month of Monitoring, and you earn a reward for each of your first three friends.`)}
${shareBox(r)}
${ladder()}
${rules()}`,
    track(r),
    "Follow my referrals",
    `<p style="margin:20px 0 0;font-size:12px;color:#57534e">You get this email because you bought from Spamlyze. <a href="${track(r)}&amp;stop=1" style="color:#57534e">Stop referral emails</a>.</p>`,
  );
}
export const sendInvite = (r: Referrer, to = r.email) => sendEmail(to, inviteSubject(r), inviteHtml(r));

const until = (reward: Reward) => reward.expiresAt!.toDate().toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });
const codeBox = (reward: Reward) => `<div style="margin:0 0 16px;padding:14px 16px;border:2px solid #dc2626;border-radius:12px;text-align:center">
<p style="margin:0 0 4px;font-size:13px;color:#57534e">Your code</p>
<p style="margin:0 0 4px;font-size:20px;font-weight:700;letter-spacing:.04em">${reward.code}</p>
<p style="margin:0;font-size:13px;color:#57534e">One use, until ${until(reward)}</p>
</div>`;

export function rewardEmail(r: Referrer, tier: Tier, reward: Reward): { subject: string; html: string } {
  const link = `${site.url}/monitoring/subscribe?plan=solo`;
  if (tier === 1) {
    const next = p(`Next: a second friend gets you ${strong(`${secondPercentOff()}% off`)} your next purchase. Your link is still <a href="${share(r)}" style="color:#dc2626">${share(r)}</a>.`);
    if (!reward.code) {
      return {
        subject: "Your first referral earned you a free month",
        html: layout(
          "Your next month is on us",
          `${p("Someone you referred bought from Spamlyze. Thank you!")}${p("We take one month of the one-site Monitoring plan off your next invoice. There is nothing to do.")}${next}`,
          track(r),
          "Follow my referrals",
        ),
      };
    }
    return {
      subject: "Your first referral earned you a free month of Monitoring",
      html: layout(
        "You earned a month of Monitoring",
        `${p("Someone you referred bought from Spamlyze. Thank you! Here is your free month of Monitoring for one site: enter this code at checkout.")}
${codeBox(reward)}
${p("The subscription needs a card and renews at the regular price after the free month. You can cancel anytime before that from “Manage billing”.")}${next}`,
        link,
        "Start my free month",
      ),
    };
  }
  const next =
    tier === 2
      ? p(`Next: a third friend gets you ${strong(`${thirdPercentOff()}% off`)} another purchase. Your link is still <a href="${share(r)}" style="color:#dc2626">${share(r)}</a>.`)
      : p("You also reached the last step: we're preparing a partner program that pays a share of the sales you bring. You're on the list, and we'll write to you when it opens.");
  return {
    subject: `Your ${tier === 2 ? "second" : "third"} referral earned you ${reward.percentOff}% off`,
    html: layout(
      `${reward.percentOff}% off your next purchase`,
      `${p(`${tier === 2 ? "A second" : "A third"} friend bought from Spamlyze thanks to you. Enter this code at checkout, for a Deep Report or for one month of a new Monitoring subscription.`)}
${codeBox(reward)}
${next}`,
      `${site.url}/#deep-report`,
      "Use my code",
      `<p style="margin:16px 0 0;font-size:13px"><a href="${track(r)}" style="color:#dc2626">Follow my referrals</a></p>`,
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
