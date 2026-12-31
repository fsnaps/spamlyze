"use client";

import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { BOUGHT_COOKIE, REFERRAL_COOKIE, REWARD_COOKIE } from "@/lib/referrals/config";

const read = (name: string) => document.cookie.split("; ").find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
const never = () => () => {};
// Where there is something to buy, or something that leads to it.
const SHOWN = /^\/($|report\/|monitoring$|spam-update-risk-checker|google-penalty-checker|traffic-drop-checker|google-updates|ai-agents)/;

/** Slim line at the top: the discount of a referral link, or the reward a customer has just activated, is waiting. */
export function ReferralBanner({ percentOff }: { percentOff: number }) {
  const path = usePathname();
  // "friend", the percentage of an activated reward, or nothing.
  const shown = useSyncExternalStore(
    never,
    () => {
      const reward = Number(read(REWARD_COOKIE)?.split("-")[1]);
      if (reward > 0) return String(reward);
      return read(REFERRAL_COOKIE) && !read(BOUGHT_COOKIE) ? "friend" : "";
    },
    () => "",
  );
  if (!shown || !SHOWN.test(path)) return null;
  return (
    <p data-testid="referral-banner" className="border-b border-accent/20 bg-accent/10 px-4 py-2.5 text-center text-sm print:hidden">
      <span className="font-semibold">{shown === "friend" ? `A friend sent you: ${percentOff}% off your first purchase.` : `Your ${shown}% reward is on.`}</span>{" "}
      <span className="text-muted">{shown === "friend" ? "New customers only. It's applied for you at checkout." : "It's applied for you at checkout."}</span>
    </p>
  );
}
