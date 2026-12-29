"use client";

import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { BOUGHT_COOKIE, REFERRAL_COOKIE } from "@/lib/referrals/config";

const has = (name: string) => document.cookie.split("; ").some((c) => c.startsWith(`${name}=`));
const never = () => () => {};
// Where there is something to buy, or something that leads to it.
const SHOWN = /^\/($|report\/|monitoring$|spam-update-risk-checker|google-updates|ai-agents)/;

/** Slim line at the top for visitors who came through a referral link: their discount is waiting. */
export function ReferralBanner({ percentOff }: { percentOff: number }) {
  const path = usePathname();
  const referred = useSyncExternalStore(
    never,
    () => has(REFERRAL_COOKIE) && !has(BOUGHT_COOKIE),
    () => false,
  );
  if (!referred || !SHOWN.test(path)) return null;
  return (
    <p data-testid="referral-banner" className="border-b border-accent/20 bg-accent/10 px-4 py-2.5 text-center text-sm print:hidden">
      <span className="font-semibold">A friend sent you: {percentOff}% off your first purchase.</span>{" "}
      <span className="text-muted">New customers only. It&apos;s applied for you at checkout.</span>
    </p>
  );
}
