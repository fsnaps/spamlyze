// What the dashboard says about an action the owner marked done. Shared with client components: no server imports.
// Public copy rule: never say how often or when we check, never promise a result.
import type { RunCheckStatus } from "./history-types";
import type { Marks } from "./mark-types";

/** Our last check of a ticked action, or the last full analysis when it found the problem again since. */
export type CheckView = {
  status: RunCheckStatus;
  /** Pages found fixed, pages looked at, and pages of the action. */
  fixed: number;
  checked: number;
  total: number;
  /** Paths of the pages not confirmed fixed (the first few). */
  left: string[];
  /** Ticked before the last full analysis, which still lists it. */
  foundAgain: boolean;
};
export type CheckViews = Record<string, CheckView>;

export type Verification = {
  state: "queued" | "verified" | "partial" | "still_there" | "no_page";
  label: string;
  detail: string;
  tone: "good" | "mid" | "bad" | "none";
};

const pages = (n: number) => `${n} ${n === 1 ? "page" : "pages"}`;

/** Null when there is nothing true to say: no check yet, and checks don't run on their own. */
export function verificationOf(urls: string[], pageMarks: Marks, check: CheckView | undefined, verifying: boolean): Verification | null {
  const again = verifying ? " We'll look again." : "";
  if (check?.foundAgain) {
    return {
      state: "still_there",
      label: "Still there",
      detail: "Your latest full check still found this problem. If you've worked on it since, choose “Not done”, then “Done” again.",
      tone: "bad",
    };
  }
  if (check?.status === "confirmed") {
    return {
      state: "verified",
      label: "Verified",
      detail: `The fix is in place on ${check.checked < check.total ? `the ${check.checked} pages we checked, out of ${check.total}` : check.checked === 1 ? "the page we checked" : `the ${check.checked} pages we checked`}.`,
      tone: "good",
    };
  }
  if (check?.status === "partial") {
    const more = check.checked - check.fixed - check.left.length;
    return {
      state: "partial",
      label: "Partly fixed",
      detail: `Fixed on ${check.fixed} of ${pages(check.checked)}. Not confirmed yet: ${check.left.join(", ")}${more > 0 ? ` and ${more} more` : ""}.${again}`,
      tone: "mid",
    };
  }
  if (check?.status === "not_detected") {
    return { state: "still_there", label: "Still there", detail: `We loaded its pages again and don't see the fix yet.${again}`, tone: "bad" };
  }
  // No page of its own (a sitemap, for example), or the owner set them all aside: nothing to load again.
  if (check?.status === "manual" || !urls.some((u) => pageMarks[u]?.status !== "not_applicable")) {
    return { state: "no_page", label: "Marked done", detail: "There is no single page to reload for this one. The next full check of your site takes it into account.", tone: "none" };
  }
  if (!verifying) return null;
  return {
    state: "queued",
    label: "Queued for verification",
    detail: check ? "Its pages didn't load last time. We'll try again." : "We'll load its pages again and compare them with your report.",
    tone: "none",
  };
}
