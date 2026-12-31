import type { DailyPoint } from "@/lib/gsc/daily";

/** What /api/gsc/callback leaves in the tab's sessionStorage for the traffic drop checker. */
export const HANDOFF_KEY = "sl-traffic-drop";
export type Handoff = { sites: { site: string; daily: DailyPoint[] }[]; more: number };

export function readHandoff(): Handoff | null {
  try {
    const data = JSON.parse(sessionStorage.getItem(HANDOFF_KEY) ?? "null") as Handoff | null;
    // Used once: a reload starts afresh.
    sessionStorage.removeItem(HANDOFF_KEY);
    return Array.isArray(data?.sites) ? data : null;
  } catch {
    return null;
  }
}
