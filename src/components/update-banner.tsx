import { Suspense, type ReactNode } from "react";
import { connection } from "next/server";
import { deepReportEnabled, deepTiersNow } from "@/lib/deep/config";
import { getRankingUpdates } from "@/lib/gsc/update-feed";
import { statusOf, type RankingUpdate } from "@/lib/gsc/updates";
import { formatUsd } from "@/lib/pricing";

/** How long after a spam update finishes the banner keeps asking "did it hit you?". */
const AFTER_DAYS = 14;

const fmtDay = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/**
 * The spam update to talk about on the home page: one rolling out now, or one that finished in the
 * last two weeks. Driven by the Status Dashboard sync, so it shows up (and goes away) on its own.
 */
export function pickSpamUpdate(updates: RankingUpdate[], today: string): RankingUpdate | null {
  const spam = updates.filter((u) => u.kind === "spam");
  const rolling = spam.find((u) => statusOf(u) === "rolling");
  if (rolling) return rolling;
  const limit = new Date(Date.parse(`${today}T00:00:00Z`) - AFTER_DAYS * 86_400_000).toISOString().slice(0, 10);
  return spam.find((u) => statusOf(u) === "done" && u.end && u.end >= limit) ?? null;
}

/** Red band at the top of the home page while a spam update is live, with the Deep Report as the way out. */
export function SpamUpdateBanner({ fallback }: { fallback?: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Banner fallback={fallback} />
    </Suspense>
  );
}

async function Banner({ fallback }: { fallback?: ReactNode }) {
  await connection();
  if (!deepReportEnabled()) return fallback ?? null;
  const updates = await getRankingUpdates();
  const u = pickSpamUpdate(updates, new Date().toISOString().slice(0, 10));
  if (!u) return fallback ?? null;
  const { small } = await deepTiersNow();
  const rolling = statusOf(u) === "rolling";
  return (
    <div className="bg-foreground text-background">
      <a
        href="#deep-report"
        className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-2.5 text-center text-sm sm:px-6"
      >
        <span className="flex items-center gap-2 font-semibold">
          <span aria-hidden className={`hidden h-2 w-2 shrink-0 rounded-full bg-accent sm:inline-block ${rolling ? "animate-pulse" : ""}`} />
          {rolling
            ? `The ${u.name} is rolling out now (since ${fmtDay(u.start)}).`
            : `The ${u.name} finished on ${fmtDay(u.end!)}.`}
        </span>
        <span className="opacity-80">
          {rolling ? "Find the risky pages before it settles:" : "Did it hit you? Find out which pages:"} from{" "}
          {formatUsd(small.cents)}
        </span>
        <span className="font-semibold underline underline-offset-4">Get the Deep Report →</span>
      </a>
    </div>
  );
}
