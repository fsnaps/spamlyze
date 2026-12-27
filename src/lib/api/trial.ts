import "server-only";
import { createHash } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { db } from "@/lib/firebase-admin";
import { accounts, type ApiAccount } from "./accounts";
import { track } from "@/lib/stats";
import { addCredits } from "./credits";
import { TRIAL_CREDIT_CENTS, TRIAL_CREDITS_PER_DAY } from "./packs";

// A free $1 with the first API key, so people can make a real call before paying.
// Once per verified Google email (apiTrials/{sha256(email)}), and at most TRIAL_CREDITS_PER_DAY a day overall.
// $1 only pays for Quick Checks (a Deep Report costs $12), which cost us about $0.002 each in Claude.

const trials = () => db().collection("apiTrials");

/**
 * Gives the trial credit if this email never had one and today's quota isn't used up.
 * Returns the new balance, or null when nothing was given. Never throws.
 */
export async function grantTrialCredit(accountId: string, account: ApiAccount): Promise<number | null> {
  try {
    if (account.trialCreditAt || account.stripeCustomerId || account.beta) return null;
    const emailId = createHash("sha256").update(account.email.trim().toLowerCase()).digest("hex");
    const day = new Date().toISOString().slice(0, 10);
    const dayRef = trials().doc(`day_${day}`);
    const emailRef = trials().doc(emailId);
    const granted = await db().runTransaction(async (tx) => {
      const [mine, today] = await Promise.all([tx.get(emailRef), tx.get(dayRef)]);
      if (mine.exists || ((today.get("count") as number) ?? 0) >= TRIAL_CREDITS_PER_DAY) return false;
      tx.create(emailRef, { accountId, createdAt: FieldValue.serverTimestamp() });
      tx.set(dayRef, { count: FieldValue.increment(1) }, { merge: true });
      tx.update(accounts().doc(accountId), { trialCreditAt: FieldValue.serverTimestamp() });
      return true;
    });
    if (!granted) return null;
    const { balanceCents } = await addCredits(accountId, TRIAL_CREDIT_CENTS, "trial", `trial_${emailId.slice(0, 32)}`, "Free trial credit");
    await track({ apiTrialCredits: 1 });
    return balanceCents;
  } catch (err) {
    console.error("trial credit failed", err);
    return null;
  }
}
