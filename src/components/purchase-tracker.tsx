"use client";

import { useEffect } from "react";
import { trackEvent } from "@/lib/analytics";

const DEEP_REPORT = { id: "deep_report", name: "Deep Report" };

/**
 * Sends one GA "purchase" event after Stripe redirects back. GA dedupes on transaction_id. Imported
 * into Google Ads as the main conversion, so every paid product sends one.
 */
export function PurchaseTracker({ id, value, item = DEEP_REPORT }: { id: string; value: number; item?: { id: string; name: string } }) {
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
