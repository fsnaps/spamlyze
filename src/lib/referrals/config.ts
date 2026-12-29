// Referral program settings, all from the environment. No secrets here.
// The Stripe coupons are created by the app itself (stripe.ts), so changing a percentage is enough:
// codes already handed out keep the value they had.

const num = (name: string, fallback: number) => {
  const n = Number(process.env[name] ?? fallback);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
const percent = (name: string, fallback: number) => Math.min(90, Math.round(num(name, fallback)));

/** Kill switch: "false" stops new codes, discounts, rewards and emails. */
export const referralsEnabled = () => process.env.REFERRALS_ENABLED === "true";
/** What the friend gets on their first purchase. */
export const friendPercentOff = () => percent("REFERRAL_FRIEND_PERCENT_OFF", 20);
/** Second and third rewards: a percentage off one purchase. */
export const secondPercentOff = () => percent("REFERRAL_SECOND_PERCENT_OFF", 30);
export const thirdPercentOff = () => percent("REFERRAL_THIRD_PERCENT_OFF", 50);
/**
 * A purchase counts once it is this old and wasn't refunded. Longer for Monitoring: a consumer in the EU
 * can withdraw and be refunded for 14 days.
 */
export const confirmDays = (kind: "deep" | "monitoring") => (kind === "deep" ? num("REFERRAL_CONFIRM_DAYS", 7) : num("REFERRAL_CONFIRM_DAYS_MONITORING", 15));
/** Reward codes expire after this. */
export const REWARD_DAYS = 180;

/** Remembers the referral link that was opened. Readable by the page (the banner), holds only the public code. */
export const REFERRAL_COOKIE = "sl_ref";
/** The reward a customer chose to use ("2-30": tier, then the percentage for the banner). Useless without their own sign-in. */
export const REWARD_COOKIE = "sl_reward";
/** Set after a purchase: this browser belongs to a customer, a friend's discount is for new ones. */
export const BOUGHT_COOKIE = "sl_bought";
export const REFERRAL_COOKIE_DAYS = 60;

export const CODE_PATTERN = /^[A-Z0-9]{7}$/;
export const parseCode = (v: unknown): string | null => {
  const code = typeof v === "string" ? v.trim().toUpperCase() : "";
  return CODE_PATTERN.test(code) ? code : null;
};
