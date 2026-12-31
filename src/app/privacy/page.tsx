import type { Metadata } from "next";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "How Spamlyze collects, uses and protects your data, including Google Search Console data.",
};

export default function PrivacyPage() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-12 sm:px-6">
      <h1 className="text-4xl font-semibold tracking-tight">Privacy Policy</h1>
      <p className="mt-2 text-sm text-muted">Last updated: {site.policyUpdated}</p>

      <div className="prose-legal">
        <p>
          This policy explains what data {site.name} ({site.url}), operated by {site.legalEntity},
          collects, why, and what control you have over it. Questions:{" "}
          <a href={`mailto:${site.contactEmail}`}>{site.contactEmail}</a>.
        </p>

        <h2>Data we collect</h2>
        <ul>
          <li>
            <strong>Waitlist:</strong> your email address and, if you give it, your website&apos;s
            domain.
          </li>
          <li>
            <strong>Report by email:</strong> if you give your email to unlock a detailed Quick Check, your email
            address and the site you checked. We email you the detailed Quick Check and alerts when Google rolls out a
            spam update. You can unsubscribe from any alert in one click.
          </li>
          <li>
            <strong>Account:</strong> when you sign in with Google, your name, email address and
            profile picture.
          </li>
          <li>
            <strong>Sites you analyze:</strong> the URL you submit, the public pages we crawl
            from it, and the report we generate. Reports are reachable by anyone who has their link, unless you make your Deep Report private.
          </li>
          <li>
            <strong>Google Search Console data</strong> (only if you connect it): the list of
            properties you can access and, for the property you choose, search performance data
            (clicks, impressions, CTR, position by page, query and date) and URL indexing status.
            An export file you open in the traffic drop checker is read in your browser and never sent to us. If you connect Search Console there instead, we read the daily clicks, impressions and position of your sites once, pass them to your browser and store none of it. If you then order a Deep Report from the same browser within the hour, we use the same access once to import the figures for your report. We only count how many sites are checked and whether a drop was found.
          </li>
          <li>
            <strong>Payments:</strong> handled by Stripe. We never see or store your card details.
          </li>
          <li>
            <strong>Technical data:</strong> server logs (IP address, browser type, pages
            requested) kept for security and debugging. To limit abuse of the free check, we store a
            salted hash of your IP address for 48 hours, never the address itself.
          </li>
        </ul>

        <h2>How we use Google user data</h2>
        <p>
          {site.name} requests read-only access to Google Search Console
          (<code>https://www.googleapis.com/auth/webmasters.readonly</code>). We use this data
          only to produce the spam risk analysis and reports you request: we compare your search
          performance with the dates of known algorithm updates and flag the pages and queries
          affected.
        </p>
        <p>
          {site.name}&apos;s use and transfer of information received from Google APIs to any
          other app will adhere to the{" "}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            target="_blank"
            rel="noopener noreferrer"
          >
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements. In particular:
        </p>
        <ul>
          <li>We only use Google user data to provide and improve the features you use.</li>
          <li>We do not sell Google user data.</li>
          <li>We do not use Google user data for advertising.</li>
          <li>
            We do not use Google user data to train generalized AI or machine learning models.
          </li>
          <li>
            No human reads your Google user data, except with your explicit consent (for example
            when you ask for support), for security purposes, or when required by law.
          </li>
        </ul>

        <h2>AI processing</h2>
        <p>
          To write your report, we send excerpts of your crawled pages and aggregated Search
          Console figures to Anthropic&apos;s Claude API. Under Anthropic&apos;s commercial terms,
          this data is not used to train their models. We do not send your name, email address or
          OAuth tokens.
        </p>

        <h2>Service providers</h2>
        <ul>
          <li>Google Cloud and Firebase (hosting, database, authentication, storage)</li>
          <li>Anthropic (AI analysis of page content)</li>
          <li>Stripe (payments)</li>
          <li>Google reCAPTCHA (bot protection on the free check, under Google&apos;s own privacy policy)</li>
          <li>Google Analytics and Google Ads (audience and ad conversion measurement, only with your consent)</li>
          <li>Our email provider (waitlist, report and account emails)</li>
        </ul>
        <p>We share data with these providers only as needed to run {site.name}.</p>

        <h2>Storage and retention</h2>
        <p>
          Data is stored on Google Cloud. We don&apos;t store your Google OAuth token: it is used once to import your Search Console figures, then revoked. If you connect in the traffic drop checker, the token waits in your own browser instead, encrypted, in a <code>gsc_carry</code> cookie that expires within an hour. We keep reports while your
          account exists. Raw Search Console data is deleted 30 days after the report it was
          used for; only the aggregated figures shown in your report are kept. For a free Quick Check,
          we also keep a short summary of how the site&apos;s Google traffic changed after each Google
          update (a change in percent and whether it looks like a drop, without clicks, pages or
          queries). We use these summaries only in aggregate, to measure and improve the accuracy of
          our risk score, and nobody reviews them site by site. Waitlist emails
          are deleted on request or 12 months after launch if you never create an account.
        </p>

        <h2>Your rights</h2>
        <p>
          You can ask us to access, correct, export or delete your data at any time by emailing{" "}
          <a href={`mailto:${site.contactEmail}`}>{site.contactEmail}</a>. You can revoke{" "}
          {site.name}&apos;s access to your Google account at any time from{" "}
          <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer">
            your Google Account permissions
          </a>
          ; we then delete the stored tokens. If you are in the EU or UK, you may also complain to
          your data protection authority.
        </p>

        <h2 id="cookies">Cookies and analytics</h2>
        <p>
          If you accept it in the cookie banner, we use Google Analytics 4 to measure how visitors use
          {" "}{site.name} (pages viewed, free checks started, checkouts opened). Google Analytics sets
          {" "}<code>_ga</code> cookies, kept up to 14 months, and Google processes this data as our
          processor, possibly in the United States under the EU-US Data Privacy Framework. We don&apos;t
          send Google your email address or the sites you check.
        </p>
        <p>
          We advertise on Google Search. With the same consent, Google Ads measures whether a visit
          that started with a click on one of our ads led to a free check or a purchase (cookies such as
          {" "}<code>_gcl_au</code>, kept up to 90 days). We don&apos;t use this for ad personalisation or
          remarketing lists. Without your consent, we only note, for the current browser tab, that the
          visit started with an ad click, and count it in our own statistics, without any identifier.
        </p>
        <p>
          Nothing is loaded before you accept. You can change your choice at any time with the
          {" "}&ldquo;Cookies&rdquo; link at the bottom of every page; declining deletes the analytics
          and advertising cookies. Your choice is stored in your browser. Apart from this, we only use
          what&apos;s needed to run the site.
        </p>
        <p>
          If you open a customer&apos;s referral link, a <code>sl_ref</code> cookie remembers that link for up to 60 days,
          to apply your discount. After a purchase, <code>sl_bought</code> notes for a year that this browser belongs to a
          customer. If you buy through a referral link, we keep the link between the two purchases, and compare the
          payment cards through an identifier provided by Stripe, to prevent abuse. The person who referred you only sees
          that a purchase was made, never your name, email or site.
        </p>

        <h2>Changes</h2>
        <p>
          If we change this policy in a meaningful way, we will update the date above and notify
          account holders by email.
        </p>
      </div>
    </main>
  );
}
