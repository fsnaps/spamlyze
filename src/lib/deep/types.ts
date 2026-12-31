import type { PageData } from "@/lib/check/crawl";
import type { Metrics } from "@/lib/check/metrics";
import type { DeepAnalysis, PageVerdict } from "./analyze";
import type { GscData, PageLoss } from "@/lib/gsc/data";
import type { IndexCoverage } from "@/lib/gsc/signals";
import type { DomainHistory } from "@/lib/check/domain-history";
import type { PublishingPace } from "./publishing";
import type { HitAnswer } from "@/lib/hit-answers";
import type { Acquisition } from "@/lib/ads/source";

export type DeepPhase = "discover" | "crawl" | "analyze" | "synthesize" | "done";
/** waiting_for_search_console: an API report that starts once the owner connects Search Console. */
export type DeepStatus = "awaiting_payment" | "waiting_for_search_console" | "running" | "done" | "failed";

/** Why a follow-up started on its own. */
export type FollowUpReason = "monthly" | "update" | "actions";

export type DeepReport = {
  status: DeepStatus;
  phase: DeepPhase;
  inputUrl: string;
  domain: string;
  /** Size tier paid for, and the page cap it buys (homepage included). Absent on reports before tiers: 500 pages. */
  tier?: "small" | "large" | "xl";
  maxPages?: number;
  /** What the buyer was charged, in cents, before any Stripe promotion code. */
  priceCents?: number;
  /** URLs counted in the sitemap at checkout, null when there was none. */
  sitemapUrlCountAtCheckout?: number | null;
  /** "google-ads" when the checkout followed a Google Ads click (lib/ads/source.ts). */
  acquisition?: Acquisition;
  /** Bought from the traffic drop checker: the report opens on the drop. */
  fromTrafficDrop?: boolean;
  /** Ordered from a browser where Search Console was just connected on the checker: which connection (lib/gsc/carry). */
  gscCarry?: string;
  /** Bought again with "Test access again" after this earlier report failed behind a firewall. */
  retryOf?: string;
  createdAt: FirebaseFirestore.Timestamp;
  paidAt?: FirebaseFirestore.Timestamp;
  /** Hours after paidAt the Monitoring first month offer lasts. Absent on reports paid before 2026-12-18: 5 days. */
  monitoringOfferHours?: number;
  /** When a report that waited for Search Console started. */
  startedAt?: FirebaseFirestore.Timestamp;
  finishedAt?: FirebaseFirestore.Timestamp;
  email?: string;
  /** Set by the buyer: only browsers with the access cookie (or an admin) can open it. */
  private?: boolean;
  /** Last sign-in link sent for a private report, to throttle requests. */
  accessEmailAt?: FirebaseFirestore.Timestamp;
  stripeSessionId?: string;
  origin?: string;
  sitemapUrlCount?: number | null;
  /** "unreadable": a sitemap exists but we couldn't read it (firewall, timeout...). */
  sitemapStatus?: "found" | "none" | "unreadable";
  sitemapErrors?: string[];
  sitemapChallenged?: boolean;
  /** Why pages couldn't be loaded, by code (timeout, challenge, http_429...). */
  crawlErrors?: Record<string, number>;
  /** Pages that timed out or were rate-limited, tried once more after the main crawl. */
  retryIndexes?: number[];
  /** Set when an admin ran the report again: no "report ready" email. */
  rerunAt?: FirebaseFirestore.Timestamp;
  /** Paths from the full sitemap, sampled, for pattern analysis. */
  sitemapSample?: string[];
  /** URLs selected for crawling (homepage first). */
  urls?: string[];
  crawlCursor?: number;
  pagesCrawled?: number;
  analyzeCursor?: number;
  pagesAnalyzed?: number;
  /** Follow-up of a followed site: pages that read as in the previous report and kept its verdict. */
  pagesUnchanged?: number;
  robotsBlocked?: boolean;
  /**
   * Set once the plan is written, while its flagged pages are matched to its actions: how many are done.
   * Part of the "synthesize" phase, so that the public API keeps its list of phases.
   */
  matchCursor?: number;
  metrics?: Metrics;
  analysis?: DeepAnalysis;
  error?: string;
  failures?: number;
  refunded?: boolean;
  /** When the Stripe refund went out, and how much (absent on refunds before 2026-12-27: count priceCents). */
  refundedAt?: FirebaseFirestore.Timestamp;
  refundedCents?: number;
  /**
   * api: paid through the public API, with the account charged and the ledger ref to refund.
   * monitoring: first report of a subscriber's site, included in the subscription (nothing to refund).
   */
  source?: "site" | "api" | "monitoring";
  /** Follow-up report of a Monitoring site: the site, the report it follows, and that report's plan (keeps action ids). */
  siteId?: string;
  previousDeepId?: string;
  previousActions?: DeepAnalysis["actions"];
  /** Set when the follow-up started on its own (monitoring/auto-follow-ups.ts). Absent: an admin started it. */
  followUp?: {
    reason: FollowUpReason;
    /** For the admin: the update's name, or how many fixes were confirmed. */
    detail: string;
    /** The crawl was compared with the previous report, and the analysis is worth its cost. */
    cleared?: boolean;
  };
  /** Automatic follow-up that found every page as it was: it ends there, with no analysis and no Claude call. */
  unchanged?: boolean;
  accountId?: string;
  chargeRef?: string;
  /** Free test report started from /admin: no payment, nothing to refund. */
  test?: boolean;
  leaseUntil?: number;
  /** Claude API out of credits or overloaded: no step runs before this time (ms). */
  retryAt?: number;
  /** When the current Claude outage started for this report, and how many times it paused since. */
  outageSince?: number;
  outagePauses?: number;
  usage?: { input: number; output: number };
  /** Search Console figures, imported once when the buyer connects their property. */
  gsc?: GscData;
  /** What the Internet Archive kept of the homepage, read at discover (reports since 2026-12-29). */
  domainHistory?: DomainHistory;
  /** Sitemap <lastmod> dates per month and the busiest 30 days, read at discover. Null when too few dates. */
  publishingPace?: PublishingPace | null;
  /** Sitemap pages against the pages Google showed lately (needs Search Console and a sitemap), set with the analysis. */
  indexCoverage?: IndexCoverage;
  /** Pages that lost clicks around the worst update: crawled first, cross-referenced in the plan. */
  gscLosses?: PageLoss[];
  /** Set when Search Console was just connected: the next step folds the losing pages into the job. */
  gscPending?: boolean;
  /** The losing pages were folded in once. A later refresh only updates the figures. */
  gscMerged?: boolean;
  /** Search Console read again from the Monitoring dashboard: the last time it rewrote the plan (monitoring/search-console.ts). */
  gscRefresh?: {
    siteId: string;
    at: number;
    /** The rewrite is under way. */
    running: boolean;
    /** Tokens used before it, to count only what it cost toward the site's budget. */
    usageBefore: { input: number; output: number };
  };
  /** API option: wait for Search Console until `until` (ms), then run without it or cancel (credits go back to the balance). */
  gscWait?: { until: number; onTimeout: "run" | "cancel" };
  /** The owner's answer to "Did your traffic drop after a spam update?" (progress page or API). */
  hitAnswer?: HitAnswer;
};

/** One crawled page, stored in deepReports/{id}/pages/{index}. */
export type DeepPage = PageData & {
  index: number;
  verdict?: PageVerdict;
  /** The action of the plan that deals with this page. Absent when no action was matched to it. */
  actionId?: string;
};
