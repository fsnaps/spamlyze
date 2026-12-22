"use client";

import { useEffect, useState } from "react";
import type { HistoryEntry } from "@/lib/monitoring/history-types";
import { Badge } from "./deep-report-parts";
import { MonitorBoard, type BoardAction } from "./monitor-board";
import { groupByDay, MonitorHistory, PassDates } from "./monitor-history";
import type { ReviewPage } from "./deep-pages";

// The real dashboard board, filled with a made-up site, on the /monitoring page.
// Ticks work but are never saved (demo mode). The .example domain can't belong to anyone.

const HOST = "https://recipes.example";

const page = (path: string, quality: string, words: number, note: string, signals: string[], loss?: ReviewPage["loss"]): ReviewPage => ({
  url: `${HOST}${path}`,
  quality,
  words,
  note,
  signals,
  loss,
});

const ACTIONS: BoardAction[] = [
  {
    id: "demo-city-pages",
    title: "Merge or rewrite the near-identical city pages",
    priority: "now",
    effort: "medium",
    steps: [
      "List the city pages that only swap the city name in the same template.",
      "Keep the cities where you have something specific to say (local ingredients, shops, events) and rewrite those pages.",
      "Redirect the others to one guide page, then remove them from your sitemap.",
    ],
    why: "Dozens of pages built from one template with a city name swapped in look like content made in bulk to catch searches. Recent updates have targeted exactly this pattern.",
    affectedPattern: "/best-pizza-in-{city}/ pages",
    pages: [
      page("/best-pizza-in-leeds/", "spammy", 310, "Same text as the other city pages, only the city name changes.", ["scaled_content", "thin_doorway"], { before: 420, after: 95 }),
      page("/best-pizza-in-bristol/", "spammy", 305, "Template page with no local detail.", ["scaled_content"], { before: 260, after: 70 }),
      page("/best-pizza-in-york/", "weak", 340, "A short local paragraph, the rest is the shared template.", ["scaled_content"]),
    ],
  },
  {
    id: "demo-coupons",
    title: "Move the partner coupon section off your main site",
    priority: "now",
    effort: "low",
    steps: [
      "Check who writes and runs the /deals/ section.",
      "If it is a partner's content with no link to recipes, move it to its own domain or remove it.",
    ],
    why: "Coupon pages run by a third party, unrelated to your topic, can be read as using your site's standing for someone else's benefit.",
    affectedPattern: "Pages under /deals/",
    pages: [
      page("/deals/vpn-discount-codes/", "spammy", 520, "Coupon codes unrelated to cooking, written by a partner.", ["site_reputation_abuse"]),
      page("/deals/casino-bonus/", "spammy", 480, "Off-topic affiliate content.", ["site_reputation_abuse"]),
    ],
  },
  {
    id: "demo-thin-recipes",
    title: "Add real detail to the shortest recipe pages",
    priority: "next",
    effort: "high",
    steps: [
      "Start with the recipes that lost the most clicks.",
      "Add your own photos, timings, what can go wrong and the substitutions you tested.",
      "Merge recipes that are variations of the same dish.",
    ],
    why: "Very short recipe pages with nothing beyond the ingredient list give searchers little reason to choose them over others.",
    affectedPattern: "Recipe pages under 300 words",
    pages: [
      page("/recipes/quick-tomato-soup/", "weak", 180, "Ingredient list and three lines of method.", ["thin_doorway"], { before: 150, after: 60 }),
      page("/recipes/easy-banana-bread/", "weak", 210, "Very close to the other banana bread page.", ["thin_doorway", "scaled_content"]),
    ],
  },
  {
    id: "demo-footer-links",
    title: "Remove the paid links from the footer",
    priority: "later",
    effort: "low",
    steps: ["Remove the sitewide footer links you were paid for, or mark them rel=\"sponsored\"."],
    why: "The same paid links on every page look like a link scheme.",
    affectedPattern: "Footer, every page",
    pages: [],
  },
];

const OTHERS: ReviewPage[] = [
  page("/tag/dinner/", "weak", 40, "Tag page with no text, only a list of links.", ["thin_doorway"]),
  page("/about-our-partners/", "weak", 150, "Thin page linking out to partner shops.", ["link_schemes"]),
];

const DAY = 86_400_000;

/** Sample passes, dated from today once in the browser (the page itself is static). */
function sampleHistory(now: number): HistoryEntry[] {
  const fixed = (path: string, note: string) => ({ url: `${HOST}${path}`, result: "fixed" as const, note });
  return [
    {
      kind: "check",
      id: "c2",
      at: now - 1 * DAY,
      action: "Move the partner coupon section off your main site",
      status: "confirmed",
      pages: [fixed("/deals/vpn-discount-codes/", "The page now returns 404."), fixed("/deals/casino-bonus/", "Redirected to the homepage.")],
      totalPages: 2,
    },
    {
      kind: "check",
      id: "c1",
      at: now - 4 * DAY,
      action: "Move the partner coupon section off your main site",
      status: "partial",
      pages: [
        fixed("/deals/vpn-discount-codes/", "The page now returns 404."),
        { url: `${HOST}/deals/casino-bonus/`, result: "unchanged", note: "Nothing changed on this page." },
      ],
      totalPages: 2,
    },
    { kind: "full", id: "f2", at: now - 9 * DAY, running: false, unchanged: false, first: false, score: 48, level: "moderate", previousScore: 63, pages: 214 },
    { kind: "full", id: "f1", at: now - 23 * DAY, running: false, unchanged: false, first: true, score: 63, level: "high", previousScore: null, pages: 208 },
  ];
}

export function MonitoringDemo() {
  const [now, setNow] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- today's date only exists in the browser
  useEffect(() => setNow(Date.now()), []);
  const history = now === null ? [] : sampleHistory(now);
  const full = history.find((h) => h.kind === "full");
  return (
    <MonitorBoard
      demo
      siteId="demo"
      actions={ACTIONS}
      otherPages={OTHERS}
      verifying
      checks={{ "demo-coupons": { status: "confirmed", fixed: 2, checked: 2, total: 2, left: [], foundAgain: false } }}
      marks={{ actions: { "demo-coupons": { status: "done", reason: null } }, pages: {} }}
      header={
        <>
          <h3 className="break-words text-2xl font-semibold tracking-tight sm:text-3xl">recipes.example</h3>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <span>
              Risk score <span className="font-semibold tabular-nums text-amber-700 dark:text-amber-300">48/100</span>
            </span>
            <Badge value="moderate" />
            <span>Sample site</span>
          </p>
          {now !== null && (
            <PassDates
              last={history[0].at}
              lastFull={full?.at ?? null}
              historyLink={
                <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="cursor-pointer underline underline-offset-4 hover:text-foreground">
                  {open ? "Hide check history" : "Check history"}
                </button>
              }
            />
          )}
          {open && (
            <div className="mt-4 max-w-2xl">
              <MonitorHistory days={groupByDay(history)} demo />
            </div>
          )}
        </>
      }
    />
  );
}
