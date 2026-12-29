import type { Metadata } from "next";
import { Suspense } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import { Analytics } from "@/components/analytics";
import { Footer, Header } from "@/components/site-chrome";
import { ReferralBanner } from "@/components/referral-banner";
import { friendPercentOff, referralsEnabled } from "@/lib/referrals/config";
import { site } from "@/lib/site";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: {
    default: "Spamlyze — Spam update risk checker for your website",
    template: "%s · Spamlyze",
  },
  description:
    "Find out if your site is exposed to the next spam update. Spamlyze scans for scaled content, thin pages, site reputation abuse and link schemes, checks your Search Console traffic around every Google update, then tells you what to fix first.",
  openGraph: {
    siteName: site.name,
    type: "website",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      {/* Room for the Monitoring dashboard's bottom bar, so it never hides the footer. */}
      <body className="flex min-h-full flex-col font-sans max-lg:has-[[data-site-bar]]:pb-[calc(3.5rem+env(safe-area-inset-bottom))]">
        {referralsEnabled() && (
          <Suspense fallback={null}>
            <ReferralBanner percentOff={friendPercentOff()} />
          </Suspense>
        )}
        <Header />
        {children}
        <Footer />
        <Analytics />
      </body>
    </html>
  );
}
