// What the customer sees of each pass of our crawler on their site, newest first.
// Shared by the dashboard (server) and the sample board on /monitoring (client): plain data only.

/** Same values as CheckStatus and PageResult in checks.ts, kept here so a client component can use them. */
export type RunCheckStatus = "confirmed" | "partial" | "not_detected" | "unreachable" | "manual";
export type RunPageResult = "fixed" | "not_fixed" | "unclear" | "unchanged" | "unreachable";

export type HistoryEntry =
  | {
      kind: "full";
      /** Report id, for its link. */
      id: string;
      at: number;
      running: boolean;
      /** Every page was as in the analysis before: no new report. */
      unchanged: boolean;
      /** The site's first analysis (usually the Deep Report the subscription started from). */
      first: boolean;
      score: number | null;
      level: string | null;
      previousScore: number | null;
      pages: number | null;
    }
  | {
      kind: "check";
      id: string;
      at: number;
      action: string;
      status: RunCheckStatus;
      pages: { url: string; result: RunPageResult; note: string }[];
      totalPages: number;
    };

export const CHECK_STATUS: Record<RunCheckStatus, { label: string; tone: "good" | "mid" | "bad" | "none" }> = {
  confirmed: { label: "Verified", tone: "good" },
  partial: { label: "Partly fixed", tone: "mid" },
  not_detected: { label: "Still there", tone: "bad" },
  unreachable: { label: "Pages didn't load this time", tone: "none" },
  manual: { label: "No page to reload for this action", tone: "none" },
};

export const PAGE_RESULT: Record<RunPageResult, string> = {
  fixed: "Fixed",
  not_fixed: "Not fixed yet",
  unclear: "Can't tell",
  unchanged: "Unchanged",
  unreachable: "Didn't load",
};
