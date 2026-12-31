"use client";

import { useRef, useState } from "react";
import { adSource, trackEvent } from "@/lib/analytics";
import { formatPages, formatUsd, LARGE_TIER_MAX_PAGES, SMALL_TIER_MAX_PAGES, XL_TIER_MAX_PAGES } from "@/lib/pricing";

/** One size the buyer can pay for, with its Stripe session. */
export type Offer = {
  url: string;
  cents: number;
  regularCents: number;
  promo: { label: string; percentOff: number } | null;
  tier: "small" | "large" | "xl";
  maxPages: number;
};

/** What /api/deep/checkout answers: a Stripe session priced for the size it counted. */
/** What /api/deep/access-test answers. */
type AccessCheck = { ok: boolean; blocked?: string; error?: string };

export type Quote = Offer & {
  sitemapUrlCount: number | null;
  domain: string;
  /** Every size the buyer can pick, smallest first. The top-level offer is the recommended one. */
  options?: Offer[];
  /** The site already has a Deep Report: the card suggests Monitoring, without blocking the purchase. */
  monitoringSuggested?: boolean;
};

/**
 * Starts a Stripe Checkout for the Deep Report. With `url`, the site is already known.
 * The server counts the site's pages and recommends the size that covers them. Before paying, the
 * buyer sees every size up to that one, the recommended one pre-selected, and can pick a smaller one.
 * When there is a single size and the page already showed its exact price (`expectedCents`), we go
 * straight to Stripe.
 */
export function DeepCheckout({ url, defaultUrl, trafficDrop, price, expectedCents }: { url?: string; /** Pre-fills the address, which the buyer can still change. */ defaultUrl?: string; /** On the traffic drop checker: the report opens on the drop. */ trafficDrop?: boolean; price?: string; expectedCents?: number }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  // A firewall challenged SpamlyzeBot during the access test: how to let it in, and a free test again.
  const [blocked, setBlocked] = useState<string | null>(null);

  // The full access test runs alongside the quote, so the buyer reads the price while it runs.
  const access = useRef<{ target: string; result: Promise<AccessCheck> } | null>(null);

  function startAccessTest(target: string): Promise<AccessCheck> {
    const result = fetch("/api/deep/access-test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: target }),
    })
      .then((res) => res.json() as Promise<AccessCheck>)
      // The test is a safety net: if it can't run, the payment isn't held back (refund stays automatic).
      .catch(() => ({ ok: true }) as AccessCheck);
    access.current = { target, result };
    // Blocked while the buyer is still reading the price: show how to fix it right away.
    void result.then((r) => {
      if (access.current?.result !== result || r.ok || r.blocked !== "challenge") return;
      setQuote(null);
      setBlocked(target);
      setError(r.error ?? "");
      setPending(false);
    });
    return result;
  }

  async function requestQuote(target: string, large = false) {
    setPending(true);
    setError("");
    setBlocked(null);
    // "Analyze up to 500 instead" asks for a new quote of the same site: the test already ran.
    const accessCheck = access.current?.target === target ? access.current.result : startAccessTest(target);
    try {
      const res = await fetch("/api/deep/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: target, large, source: adSource(), trafficDrop }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<Quote> & { error?: string; blocked?: string };
      if (data.url && typeof data.cents === "number") {
        const q = data as Quote;
        const counted = typeof q.sitemapUrlCount === "number" && q.sitemapUrlCount > 0;
        if (!large && counted && (q.options?.length ?? 1) === 1 && !q.monitoringSuggested && expectedCents === q.cents) {
          await payAfterAccess(q, accessCheck);
          return;
        }
        setQuote(q);
        setPending(false);
        return;
      }
      // The checkout refused (site down, robots.txt, firewall seen by its quick probe): the test is moot.
      access.current = null;
      if (data.blocked === "challenge") {
        setBlocked(target);
        setError(data.error ?? "");
        setPending(false);
        return;
      }
      setError(data.error ?? "Something went wrong. Please try again.");
    } catch {
      setError("We couldn't reach our server. Check your connection and try again.");
    }
    setPending(false);
  }

  /** Pay, once the access test says our crawler gets in (it has usually ended while the buyer read the price). */
  async function payAfterAccess(q: Offer, accessCheck = access.current?.result) {
    setPending(true);
    const r = accessCheck ? await accessCheck : { ok: true };
    if (!r.ok) return; // The blocked card replaces the quote (see startAccessTest).
    goToStripe(q);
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

  if (blocked && !pending) {
    return (
      <FirewallBlocked
        message={error}
        pending={pending}
        onRetest={() => {
          access.current = null;
          void requestQuote(blocked);
        }}
        onChange={url ? undefined : () => {
          access.current = null;
          setBlocked(null);
          setError("");
        }}
      />
    );
  }

  if (quote) {
    return (
      <QuoteCard
        quote={quote}
        pending={pending}
        error={error}
        onPay={(o) => void payAfterAccess(o)}
        onLarger={() => void requestQuote(url ?? quote.domain, true)}
        onChange={url ? undefined : () => {
          access.current = null;
          setQuote(null);
        }}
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
            defaultValue={defaultUrl}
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
      {pending ? (
        <p className="-mt-1 text-sm text-muted">
          We count your pages to show your exact price.
        </p>
      ) : (
        !url && <p className="-mt-1 text-sm text-muted">We count your pages and show your price before you pay.</p>
      )}
      <p aria-live="polite" className="min-h-5 text-sm text-red-600 dark:text-red-400">
        {error}
      </p>
    </form>
  );
}

/**
 * The free access test found a firewall challenging SpamlyzeBot: nothing was charged. How to let it in,
 * then the same test again, as often as needed (within the daily caps).
 */
export function FirewallBlocked({
  message,
  pending,
  onRetest,
  onChange,
  retestLabel = "Test access again",
}: {
  message: string;
  pending: boolean;
  onRetest: () => void;
  onChange?: () => void;
  retestLabel?: string;
}) {
  return (
    <div className="flex w-full flex-col gap-3" aria-live="polite">
      <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-sm leading-relaxed">
        <p className="font-semibold">Your firewall is blocking our crawler</p>
        {message && <p className="mt-1 text-muted">{message}</p>}
        <FirewallHowTo />
      </div>
      <button
        type="button"
        onClick={onRetest}
        disabled={pending}
        className="h-12 rounded-xl bg-accent px-6 font-semibold text-white transition hover:bg-accent-strong disabled:opacity-60"
      >
        {pending ? "Testing access… (up to 30 seconds)" : retestLabel}
      </button>
      <p className="-mt-1 text-sm text-muted">
        Free, nothing is charged. We load up to 100 of your pages the way our crawler will. A firewall that only reacts
        later in a big crawl can still stop us: if that happens, you get a full refund automatically.
      </p>
      {onChange && (
        <button type="button" onClick={onChange} className="self-start text-sm text-muted underline underline-offset-4 hover:text-foreground">
          Check another site
        </button>
      )}
    </div>
  );
}

/** Short how-to for the firewalls we meet most. */
export function FirewallHowTo() {
  return (
    <details className="mt-2">
      <summary className="cursor-pointer font-medium text-foreground">How to let SpamlyzeBot in</summary>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-muted">
        <li>
          Our crawler identifies itself with the user agent <code className="text-foreground">SpamlyzeBot/0.1 (+https://spamlyze.com)</code>.
        </li>
        <li>
          <span className="text-foreground">Vercel:</span> Firewall → add a custom rule “User Agent contains SpamlyzeBot” with the action
          Bypass. Attack Mode lets only known bots through: turn it off while the report runs.
        </li>
        <li>
          <span className="text-foreground">Cloudflare:</span> Security → WAF → custom rule “User Agent contains SpamlyzeBot” with the action
          Skip (rate limiting rules and Super Bot Fight Mode). Bot Fight Mode can&apos;t be skipped: turn it off while the report runs.
        </li>
        <li>Other firewalls: allow that user agent, or raise the rate limit for it.</li>
      </ul>
    </details>
  );
}

/** What we found and what it costs, with one button to pay. Bigger sites choose a size, the right one pre-selected. */
export function QuoteCard({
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
  const counted = typeof q.sitemapUrlCount === "number" && q.sitemapUrlCount > 0;
  // Biggest first when we counted (the recommended size leads), smallest first when we couldn't.
  const options = [...(q.options?.length ? q.options : [q])].sort((a, b) =>
    counted ? b.maxPages - a.maxPages : a.maxPages - b.maxPages,
  );
  // The size that fits the site stays the default: a smaller one is the buyer's explicit choice.
  const [tier, setTier] = useState<Offer["tier"]>(q.tier);
  const chosen: Offer = options.find((o) => o.tier === tier) ?? q;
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
        {options.length > 1 ? (
          <fieldset className="mt-3 flex flex-col gap-2 border-t border-line pt-3">
            <legend className="sr-only">Report size</legend>
            {options.map((o) => (
              <SizeOption
                key={o.tier}
                offer={o}
                checked={o.tier === chosen.tier}
                onSelect={() => setTier(o.tier)}
                title={`Up to ${formatPages(o.maxPages)} pages`}
                badge={counted && o.tier === q.tier ? "Recommended" : undefined}
                note={sizeNote(o, pages, o.tier === q.tier)}
                warn={pages !== null && pages > o.maxPages && o.tier !== q.tier}
              />
            ))}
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
        {!counted && options.length === 1 && q.tier === "small" && (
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

/** What a size covers of this site: "Covers all 1,201 of your pages", "Covers only 100 of your 1,201 pages…". */
function sizeNote(o: Offer, pages: number | null, recommended: boolean) {
  if (pages === null) {
    return o.tier === "small"
      ? `For sites up to ${formatPages(o.maxPages)} pages.`
      : `For bigger sites: pages found by following your links.`;
  }
  if (pages <= o.maxPages) return `Covers all ${formatPages(pages)} of your pages, one by one.`;
  if (recommended) return `Covers ${formatPages(o.maxPages)} of your ${formatPages(pages)} pages, picked across all your sections.`;
  return `Covers only ${formatPages(o.maxPages)} of your ${formatPages(pages)} pages: those losing clicks in Search Console first, then a sample.`;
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
  warn = false,
}: {
  offer: Offer;
  checked: boolean;
  onSelect: () => void;
  title: string;
  note: string;
  badge?: string;
  /** Doesn't cover the whole site: the note stands out once picked. */
  warn?: boolean;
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
        <span className={`mt-1 block text-sm ${warn && checked ? "font-medium text-amber-800 dark:text-amber-300" : "text-muted"}`}>{note}</span>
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

/**
 * On a Deep Report that failed behind a firewall: "Test access again" (free, no Claude call). When our
 * crawler gets through, the price card for the same site appears, to run the Deep Report again. Nothing
 * restarts on its own: the failed report was refunded, the new one is a new payment.
 */
export function RetestAccess({ id, domain }: { id: string; domain: string }) {
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; error?: string; quote?: Quote } | null>(null);

  async function retest() {
    setPending(true);
    try {
      const res = await fetch(`/api/deep/${id}/retest`, { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; quote?: Quote };
      setResult({ ok: data.ok === true, error: data.error ?? (data.ok ? undefined : "Something went wrong. Please try again."), quote: data.quote });
    } catch {
      setResult({ ok: false, error: "We couldn't reach our server. Check your connection and try again." });
    }
    setPending(false);
  }

  function pay(offer: Offer) {
    setPending(true);
    trackEvent("begin_checkout", { currency: "USD", value: offer.cents / 100 });
    window.location.href = offer.url;
  }

  if (result?.ok && result.quote) {
    return (
      <div className="flex flex-col gap-3">
        <p className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 px-4 py-3 text-sm font-medium">
          Good news: our crawler can read {domain.replace(/^www\./, "")} now. Run the Deep Report again:
        </p>
        <QuoteCard quote={result.quote} pending={pending} error="" onPay={pay} onLarger={() => {}} />
      </div>
    );
  }
  if (result?.ok) {
    return <p className="text-sm text-muted">Our crawler can read your site now. {result.error}</p>;
  }
  return (
    <FirewallBlocked
      message={result ? `Still blocked. ${result.error ?? ""}` : ""}
      pending={pending}
      onRetest={() => void retest()}
    />
  );
}
