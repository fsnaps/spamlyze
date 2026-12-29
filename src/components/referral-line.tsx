import Link from "next/link";
import { friendPercentOff, referralsEnabled } from "@/lib/referrals/config";

/** One discreet line on the customer pages: the referral program and where to follow it. */
export function ReferralLine() {
  if (!referralsEnabled()) return null;
  return (
    <p className="mt-3 text-sm text-muted">
      Give a friend {friendPercentOff()}% off and earn a month of Monitoring.{" "}
      <Link href="/referrals" className="font-medium text-foreground underline underline-offset-4">
        Refer a friend
      </Link>
    </p>
  );
}
