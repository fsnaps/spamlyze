"use client";

import { useState } from "react";
import { trackEvent } from "@/lib/analytics";
import { formatPages, formatUsd, LARGE_TIER_MAX_PAGES, SMALL_TIER_MAX_PAGES, XL_TIER_MAX_PAGES } from "@/lib/pricing";

/** One size the buyer can pay for, with its Stripe session. */
type Offer = {
  url: string;
  cents: number;
  regularCents: number;
  promo: { label: string; percentOff: number } | null;
  tier: "small" | "large" | "xl";
  maxPages: number;
};

/** What /api/deep/checkout answers: a Stripe session priced for the size it counted. */
type Quote = Offer & {
  sitemapUrlCount: number | null;
  domain: string;
  /** Sites over 500 pages: the cheaper 500-page review, offered next to the XL tier. */
  alternative?: Offer | null;
  /** The site already has a Deep Report: the card suggests Monitoring, without blocking the purchase. */
  monitoringSuggested?: boolean;
};

/**
 * Starts a Stripe Checkout for the Deep Report. With `url`, the site is already known.
 * The server counts the site's pages and picks the size tier, so the buyer never chooses one.
 * Before paying, the buyer sees the exact price for the size we found and confirms it.
 * When the page already showed that exact price (`expectedCents`), we go straight to Stripe,
 * unless the site is big enough to choose between the XL tier and a 500-page review.
 */
export function DeepCheckout({ url, price, expectedCents }: { url?: string; price?: string; expectedCents?: number }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);

  async function requestQuote(target: string, large = false) {
    setPending(true);
    setError("");
    try {
      const res = await fetch("/api/deep/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: target, large }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<Quote> & { error?: string };
      if (data.url && typeof data.cents === "number") {
        const q = data as Quote;
        const counted = typeof q.sitemapUrlCount === "number" && q.sitemapUrlCount > 0;
        if (!large && counted && !q.alternative && !q.monitoringSuggested && expectedCents === q.cents) {
          goToStripe(q);
          return;
        }
        setQuote(q);
        setPending(false);
        return;
      }
      setError(data.error ?? "Something went wrong. Please try again.");
    } catch {
      setError("We couldn't reach our server. Check your connection and try again.");
    }
    setPending(false);
  }

  function goToStripe(q: Offer) {
    setPending(true);
    trackEvent("begin_checkout", { currency: "USD", value: q.cents / 100 });
    window.location.href = q.url;
  }

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void requestQuote(url ?? String(form.get("url") ?? ""));
  }

  if (quote) {
    return (
      <QuoteCard
        quote={quote}
        pending={pending}
        error={error}
        onPay={goToStripe}
        onLarger={() => void requestQuote(url ?? quote.domain, true)}
        onChange={url ? undefined : () => setQuote(null)}
      />
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex w-full flex-col gap-3">
      {!url && (
        <>
          <label className="sr-only" htmlFor="deep-url">
            Website address
          </label>
          <input
            id="deep-url"
            name="url"
            type="text"
            inputMode="url"
            required
            placeholder="yoursite.com"
            className="h-12 w-full min-w-0 rounded-xl border border-line bg-background px-4 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/30"
          />
        </>
      )}
      <button
        type="submit"
        disabled={pending}
        className="h-12 rounded-xl bg-accent px-6 font-semibold text-white transition hover:bg-accent-strong disabled:opacity-60"
      >
        {pending ? "Counting your pages…" : price ? `Get the Deep Report · ${price}` : "Get my exact price"}
      </button>
      {!url && !pending && (
        <p className="-mt-1 text-sm text-muted">We count your pages and show your price before you pay.</p>
      )}
      <p aria-live="polite" className="min-h-5 text-sm text-red-600 dark:text-red-400">
        {error}
      </p>
    </form>
  );
}

/** What we found and what it costs, with one button to pay. Big sites choose between two sizes. */
function QuoteCard({
  quote: q,
  pending,
  error,
  onPay,
  onLarger,
  onChange,
}: {
  quote: Quote;
  pending: boolean;
  error: string;
  onPay: (offer: Offer) => void;
  onLarger: () => void;
  onChange?: () => void;
}) {
  // The XL tier stays the default: the 500-page review is the buyer's explicit choice.
  const [sample, setSample] = useState(false);
  const alt = q.alternative ?? null;
  const chosen: Offer = alt && sample ? alt : q;
  const counted = typeof q.sitemapUrlCount === "number" && q.sitemapUrlCount > 0;
  // The homepage is analyzed on top of the sitemap's URLs.
  const pages = counted ? (q.sitemapUrlCount as number) + 1 : null;
  const found = !counted
    ? q.sitemapUrlCount === 0
      ? "We couldn't read your sitemap, so we couldn't count your pages."
      : "We found no sitemap, so we couldn't count your pages."
    : `We found ${formatPages(q.sitemapUrlCount as number)} page${q.sitemapUrlCount === 1 ? "" : "s"} in your sitemap.`;
  const scope =
    pages !== null && pages <= q.maxPages
      ? `Every page of your site is analyzed (up to ${formatPages(q.maxPages)}).`
      : pages !== null && q.maxPages >= XL_TIER_MAX_PAGES
        ? `Your site is bigger than ${formatPages(XL_TIER_MAX_PAGES)} pages: we analyze ${formatPages(XL_TIER_MAX_PAGES)} of them, picked across all its sections.`
        : `We analyze up to ${formatPages(q.maxPages)} pages, found by following your links.`;

  return (
    <div className="flex w-full flex-col gap-3" aria-live="polite">
      {q.monitoringSuggested && <MonitoringHint domain={q.domain} />}
      <div className="rounded-xl border border-line bg-background p-4">
        <p className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate font-semibold">{q.domain}</span>
          {onChange && (
            <button type="button" onClick={onChange} className="shrink-0 text-sm text-muted underline underline-offset-4 hover:text-foreground">
              Change
            </button>
          )}
        </p>
        <p className="mt-1 text-sm text-muted">{found}</p>
        {alt ? (
          <fieldset className="mt-3 flex flex-col gap-2 border-t border-line pt-3">
            <legend className="sr-only">Report size</legend>
            <SizeOption
              offer={q}
              checked={!sample}
              onSelect={() => setSample(false)}
              title={`Up to ${formatPages(q.maxPages)} pages`}
              badge="Recommended"
              note={
                pages !== null && pages <= q.maxPages
                  ? "Every page of your site, reviewed one by one."
                  : `${formatPages(q.maxPages)} pages, picked across all the sections of your site.`
              }
            />
            <SizeOption
              offer={alt}
              checked={sample}
              onSelect={() => setSample(true)}
              title={`${formatPages(alt.maxPages)} pages only`}
              note="Pages losing clicks in your Search Console first, then a sample across your sections."
            />
          </fieldset>
        ) : (
          <>
            <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-line pt-3">
              <span className="text-base">Deep Report, up to {formatPages(q.maxPages)} pages</span>
              <Price offer={q} />
            </div>
            <p className="mt-1 text-sm text-muted">{scope}</p>
          </>
        )}
        {!counted && q.tier === "small" && (
          <p className="mt-2 text-sm text-muted">
            More than {SMALL_TIER_MAX_PAGES} pages?{" "}
            <button
              type="button"
              disabled={pending}
              onClick={onLarger}
              className="font-medium text-foreground underline underline-offset-4 disabled:opacity-60"
            >
              Analyze up to {LARGE_TIER_MAX_PAGES} instead
            </button>
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={() => onPay(chosen)}
        disabled={pending}
        className="h-12 rounded-xl bg-accent px-6 font-semibold text-white transition hover:bg-accent-strong disabled:opacity-60"
      >
        {pending ? "One moment…" : `Pay ${formatUsd(chosen.cents)} →`}
      </button>
      <p className="-mt-1 text-sm text-muted">One-time payment. Full refund if we can&apos;t analyze your site.</p>
      <p className="rounded-xl border border-accent/40 bg-accent/5 px-4 py-3 text-sm leading-relaxed">
        <span className="font-semibold">Next step: connect Google Search Console.</span>{" "}
        <span className="text-muted">
          Right after payment, before the report starts. Your real clicks show whether an update actually hit you
          and which pages to fix first. Optional, read-only, one minute.
        </span>
      </p>
      <p className="min-h-5 text-sm text-red-600 dark:text-red-400">{error}</p>
    </div>
  );
}

function Price({ offer, small = false }: { offer: Offer; small?: boolean }) {
  return (
    <span className={`flex items-baseline gap-2 whitespace-nowrap font-semibold ${small ? "text-xl" : "text-2xl"}`}>
      {offer.promo && <s className="text-base font-normal text-muted">{formatUsd(offer.regularCents)}</s>}
      {formatUsd(offer.cents)}
    </span>
  );
}

/** One of the two sizes a big site can pick, as a radio card. */
function SizeOption({
  offer,
  checked,
  onSelect,
  title,
  note,
  badge,
}: {
  offer: Offer;
  checked: boolean;
  onSelect: () => void;
  title: string;
  note: string;
  badge?: string;
}) {
  return (
    <label
      className={`flex cursor-pointer gap-3 rounded-lg border p-3 transition ${
        checked ? "border-accent bg-accent/5 ring-1 ring-accent" : "border-line hover:border-accent/60"
      }`}
    >
      <input type="radio" name="deep-size" checked={checked} onChange={onSelect} className="mt-1.5 shrink-0 accent-accent" />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 font-medium">{title}</span>
          <Price offer={offer} small />
        </span>
        {badge && (
          <span className="mt-0.5 inline-block rounded-full bg-accent/10 px-2 py-0.5 text-xs font-semibold text-accent">{badge}</span>
        )}
        <span className="mt-1 block text-sm text-muted">{note}</span>
      </span>
    </label>
  );
}

/**
 * Above the price when the site already has a Deep Report: Monitoring follows a site over time, a
 * second one-off report doesn't. Only a suggestion: the buyer can still pay below.
 * Public copy rule: never state how often Monitoring re-checks a site, and never promise a result.
 */
function MonitoringHint({ domain }: { domain: string }) {
  return (
    <div className="rounded-xl border border-accent/40 bg-accent/5 p-4 text-sm leading-relaxed">
      <p className="font-semibold">{domain.replace(/^www\./, "")} already has a Deep Report</p>
      <p className="mt-1 text-muted">
        To follow your site over time, Monitoring is usually the smarter choice: it starts from a Deep Report, turns its
        action plan into a dashboard you tick off, re-checks your fixes and runs new analyses of your site, including
        when Google rolls out an update.
      </p>
      <a href="/monitoring" className="mt-2 inline-block font-semibold text-accent underline-offset-4 hover:underline">
        See Monitoring →
      </a>
      <p className="mt-2 text-xs text-muted">Or get another one-off Deep Report below.</p>
    </div>
  );
}
