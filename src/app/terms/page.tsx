import { confirmDays, friendPercentOff, referralsEnabled, REWARD_DAYS, secondPercentOff, thirdPercentOff } from "@/lib/referrals/config";
import type { Metadata } from "next";
import { site } from "@/lib/site";
import { monitoringEnabled } from "@/lib/monitoring/config";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "Terms of use of Spamlyze reports, the API and the MCP server.",
};

export default function TermsPage() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-12 sm:px-6">
      <h1 className="text-4xl font-semibold tracking-tight">Terms of Service</h1>
      <p className="mt-2 text-sm text-muted">Last updated: {site.policyUpdated}</p>

      <div className="prose-legal">
        <h2>The service</h2>
        <p>
          {site.name}, operated by {site.legalEntity}, analyzes websites for patterns that
          search engine spam policies target and suggests fixes. It is an independent tool and is
          not affiliated with or endorsed by Google.
        </p>

        <h2>No guarantee of results</h2>
        <p>
          Our scores and reports are estimates based on public information. We do not guarantee
          that following them will prevent a ranking drop, lift a manual action or restore
          traffic. You remain responsible for the changes you make to your site.
        </p>

        <h2>Your use</h2>
        <ul>
          <li>Only analyze sites you own, manage, or have permission to audit.</li>
          <li>Only connect Search Console properties you are authorized to access.</li>
          <li>Do not use {site.name} to overload, attack or scrape third-party sites.</li>
        </ul>

        <h2>Payments and refunds</h2>
        <p>
          Paid reports are charged in US dollars through Stripe. If a paid report fails to
          generate, we refund it in full.
        </p>

        <h2 id="api">API and MCP server</h2>
        <p>
          These terms also apply to the {site.name} API and MCP server (see the{" "}
          <a href="/docs/api">documentation</a>). In addition:
        </p>
        <ul>
          <li>
            Your API keys are personal to your account. Keep them secret and revoke a key you think is
            exposed. You are responsible for every request made with your keys until you revoke them.
          </li>
          <li>
            Requests are paid from a prepaid balance in US dollars, at the prices shown in the
            documentation and on your account page when you make the request. Reading results is free.
            A request that fails on our side, or that we cannot analyze, is not charged or is refunded
            to your balance automatically.
          </li>
          <li>
            Credits are not cash and cannot be transferred. They do not expire while your account is
            open. Credits are non-refundable, including when you close your account, with two
            exceptions: if we discontinue the API or close your account (other than for abuse or a
            breach of these terms), we refund the unused paid balance; and if you buy as a consumer,
            you keep your legal right to withdraw within 14 days of a purchase for the credits of that
            purchase you have not used. Bonus credits are never refunded.
          </li>
          <li>
            If you turn on automatic top-up, you authorize us to charge your saved card for the chosen
            pack when your balance falls below your threshold, at most twice a day. You can turn it off
            at any time on your account page.
          </li>
          <li>
            We apply rate limits, a daily spend cap per account and a cooldown per domain. We may pause
            new paid requests during exceptional load, and we may suspend keys or accounts used for abuse
            (for example analyzing sites at a volume or pace meant to harm them, or reselling access to
            the API as such).
          </li>
          <li>
            You may build the results into your own products and reports for your clients. Do not
            present them as coming from Google, and keep the coverage information of Quick Checks (a
            Quick Check only looks at a sample of pages).
          </li>
          <li>
            We may change prices or the API with 30 days&apos; notice by email. New prices apply only to
            requests made after the change: your balance keeps its value in US dollars.
          </li>
        </ul>

        {monitoringEnabled() && (
          <>
            <h2 id="monitoring">Monitoring subscription</h2>
            <ul>
              <li>
                Monitoring is a monthly subscription in US dollars, charged through Stripe at the start of
                each monthly period. It renews automatically until you cancel it. Each plan covers a number
                of sites and of pages per site, shown when you subscribe.
              </li>
              <li>
                While your subscription is active, we re-check the actions you mark as done and run new
                analyses of your sites, at times we choose (for example when Google rolls out an update).
              </li>
              <li>
                Your sites and action plans can also be read and updated through the Spamlyze API and MCP
                server, with an API key of the same email as the subscription. This access is included in the
                subscription, is subject to the API and MCP terms below, and may be limited to protect the
                service. You stay responsible for what your agents mark on your behalf.
              </li>
              <li>
                <strong>No guarantee.</strong> Monitoring suggests preventive actions. It cannot guarantee that
                your site won&apos;t be affected by a Google update, nor that it will keep or recover its
                rankings or traffic. You confirm this by ticking the box before paying.
              </li>
              <li>
                You can cancel at any time from &ldquo;Manage billing&rdquo;. The cancellation takes effect at the
                end of the period already paid, which is not refunded. Plan changes are prorated by Stripe.
              </li>
              <li>
                If you subscribe as a consumer in the European Union, you have 14 days to withdraw. By ticking
                the box before paying, you ask for the service to start right away: if you withdraw within
                the 14 days, we refund the price minus the share of the period already used.
              </li>
              <li>
                A first month discount may be offered after a Deep Report. It applies once, to the first
                month of a new subscription, within the time shown with the offer.
              </li>
              <li>
                If a renewal payment fails, Stripe retries it and we may pause the follow-up of your sites
                until it is paid. We may change prices with 30 days&apos; notice by email; a new price applies
                from your next period after that notice.
              </li>
            </ul>
          </>
        )}

        {referralsEnabled() && (
          <>
            <h2 id="referrals">Referral program</h2>
            <ul>
              <li>
                Customers who bought a Deep Report, a Monitoring subscription or API credits get a personal link. A new customer who
                buys through it gets {friendPercentOff()}% off a first Deep Report or a first month of Monitoring. The discount is for
                people who never bought from us, for a site that has no paid Deep Report yet, and doesn&apos;t add up with another offer:
                the better one applies.
              </li>
              <li>
                A purchase counts for the referrer {confirmDays("deep")} days after a Deep Report and {confirmDays("monitoring")} days
                after the start of a Monitoring subscription, if it was paid and not refunded or disputed. API credits don&apos;t count.
                Each new customer counts once.
              </li>
              <li>
                The first counted friend earns one month of Monitoring for one site, the second {secondPercentOff()}% off one purchase, the
                third {thirdPercentOff()}% off another. Percentages apply to a Deep Report or a month of Monitoring, including the next invoice of a running subscription, one reward per invoice. They don&apos;t apply to API credits. Rewards work once, for {REWARD_DAYS} days, have no cash value and can&apos;t be sold. A
                subscription started with a free month renews at its regular price until you cancel it.
              </li>
              <li>
                When you share your link, say clearly that you get a reward. Don&apos;t send unsolicited messages, don&apos;t post it on
                coupon sites, don&apos;t buy ads on our name, and don&apos;t promise results.
              </li>
              <li>
                Referring yourself, another address of yours or fake customers doesn&apos;t count. We can cancel rewards obtained that
                way. We can change or end the program; rewards already earned stay valid until they expire.
              </li>
            </ul>
          </>
        )}

        <h2>Liability</h2>
        <p>
          To the extent permitted by law, our total liability is limited to the amount you paid
          us in the 12 months before the claim.
        </p>

        <h2>Contact</h2>
        <p>
          <a href={`mailto:${site.contactEmail}`}>{site.contactEmail}</a>
        </p>
      </div>
    </main>
  );
}
