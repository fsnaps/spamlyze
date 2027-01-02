/** One line per traffic drop check, for /admin: no site, date range or figure (see api/traffic-drop). */
export const DROP_CHECKS = "dropChecks";
export const DROP_CHECK_DAYS = 90;
export const DROP_KINDS = ["too_short", "too_few_clicks", "no_drop", "slow_decline", "drop"] as const;
export type DropKind = (typeof DROP_KINDS)[number];

export const DROP_KIND_LABELS: Record<DropKind, string> = {
  drop: "drop found",
  slow_decline: "slow decline",
  no_drop: "no drop",
  too_few_clicks: "too few clicks",
  too_short: "too little data",
};
