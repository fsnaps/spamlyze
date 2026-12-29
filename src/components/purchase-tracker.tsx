"use client";

import { useEffect } from "react";
import { trackEvent } from "@/lib/analytics";
import { BOUGHT_COOKIE, REFERRAL_COOKIE, REWARD_COOKIE } from "@/lib/referrals/config";

const DEEP_REPORT = { id: "deep_report", name: "Deep Report" };

/**
 * Sends one GA "purchase" event after Stripe redirects back. GA dedupes on transaction_id. Imported
 * into Google Ads as the main conversion, so every paid product sends one.
 */
export function PurchaseTracker({ id, value, item = DEEP_REPORT }: { id: string; value: number; item?: { id: string; name: string } }) {
  // A customer now: a friend's referral discount is for new ones, and would hide the promo code field.
  useEffect(() => {
    document.cookie = `${REFERRAL_COOKIE}=; Max-Age=0; path=/`;
    document.cookie = `${REWARD_COOKIE}=; Max-Age=0; path=/`;
    document.cookie = `${BOUGHT_COOKIE}=1; Max-Age=${365 * 86_400}; path=/; SameSite=Lax`;
  }, []);
  useEffect(() => {
    // gtag may load a moment after the page when consent was given earlier.
    const timer = setTimeout(() => {
      trackEvent("purchase", {
        transaction_id: id,
        currency: "USD",
        value,
        items: [{ item_id: item.id, item_name: item.name, price: value, quantity: 1 }],
      });
    }, 1500);
    return () => clearTimeout(timer);
  }, [id, value, item.id, item.name]);
  return null;
}
