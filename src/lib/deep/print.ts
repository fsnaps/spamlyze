import { createHash } from "node:crypto";
import type { PageNow } from "./analyze";

// A short fingerprint of what we read of a page: same print, same page as far as Claude would see it.
// Used to skip pages that didn't change, in action checks and follow-up Deep Reports.

export function contentPrint(page: PageNow): string {
  const seen =
    "wordCount" in page
      ? [page.title, page.metaDescription, page.h1, page.robots, page.wordCount, page.excerpt, page.internalLinks, page.externalLinks.map((l) => `${l.domain} ${l.rel}`).sort()]
      : page;
  return createHash("sha256").update(JSON.stringify(seen)).digest("hex").slice(0, 32);
}
