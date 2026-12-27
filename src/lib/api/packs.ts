import "server-only";

// Prepaid credit packs sold through Stripe. Bonus credits reward larger top-ups: the customer
// pays `priceCents` and the balance goes up by `priceCents + bonusCents`.
export type CreditPack = {
  id: string;
  priceCents: number;
  bonusCents: number;
  label: string;
};

export const CREDIT_PACKS: CreditPack[] = [
  // Small first purchase, to try the API without committing $50. Can be bought again, no bonus.
  { id: "mini", priceCents: 1_500, bonusCents: 0, label: "Try" },
  { id: "starter", priceCents: 5_000, bonusCents: 0, label: "Starter" },
  { id: "growth", priceCents: 20_000, bonusCents: 2_000, label: "Growth" },
  { id: "scale", priceCents: 50_000, bonusCents: 10_000, label: "Scale" },
];

export const getPack = (id: unknown): CreditPack | undefined =>
  typeof id === "string" ? CREDIT_PACKS.find((p) => p.id === id) : undefined;

/** Packs that automatic top-up can buy: not the $15 one, two top-ups a day of $15 would stop real integrations. */
export const TOP_UP_PACKS = CREDIT_PACKS.filter((p) => p.priceCents >= 5_000);
export const getTopUpPack = (id: unknown): CreditPack | undefined => TOP_UP_PACKS.find((p) => p.id === getPack(id)?.id);

/** Free credit given once per Google account with its first API key (Quick Checks only in practice: a Deep Report costs more). */
export const TRIAL_CREDIT_CENTS = 100;
/** At most this many free trial credits a day, all accounts together (abuse guard). */
export const TRIAL_CREDITS_PER_DAY = 20;

/** Total credits added to the balance for a pack (price + bonus). */
export const packCreditCents = (p: CreditPack) => p.priceCents + p.bonusCents;

/** Balances under which an automatic top-up can be set to trigger, in cents. */
export const TOP_UP_THRESHOLDS = [1_200, 2_500, 5_000, 10_000];
