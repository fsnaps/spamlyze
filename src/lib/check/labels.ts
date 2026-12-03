export const SIGNAL_LABELS: Record<string, string> = {
  scaled_content: "Scaled content",
  thin_doorway: "Thin and doorway pages",
  site_reputation_abuse: "Site reputation abuse",
  link_schemes: "Link schemes",
  expired_domain: "Expired domain signals",
};

/** How a signal reads inside a sentence ("The worst issue is thin or doorway pages"). */
const IN_TEXT: Record<string, string> = {
  scaled_content: "scaled content",
  thin_doorway: "thin or doorway pages",
  site_reputation_abuse: "site reputation abuse",
  link_schemes: "link schemes",
  expired_domain: "expired domain reuse",
};

/** Internal metric keys the model sometimes copies into its prose. */
const METRIC_TERMS: Record<string, string> = {
  urlSeries: "URL patterns",
  estimatedThinPages: "estimated thin pages",
  coversWholeSite: "whole site",
  sitemapUrlCount: "sitemap URLs",
  knownPageCount: "known pages",
  sitemapPathSample: "sitemap sample",
};

/**
 * Older reports (and the odd slip from the model) name signals by their ids, e.g. "thin_doorway".
 * Swaps them for plain English so no variable name ever reaches a reader.
 */
export function humanize(text: string): string {
  if (!text) return text;
  // Capitalize a label only where it opens a sentence.
  const opens = (src: string, at: number) => at === 0 || /(?:^|[^.]\w)[.!?]\s+$/.test(src.slice(Math.max(0, at - 6), at));
  const cap = (label: string, src: string, at: number) => (opens(src, at) ? label[0].toUpperCase() + label.slice(1) : label);
  return text
    .replace(/\b(scaled_content|thin_doorway|site_reputation_abuse|link_schemes|expired_domain)\b/g, (id, _g, at: number, src: string) =>
      cap(IN_TEXT[id], src, at),
    )
    .replace(
      /\b(?:metrics\.)?(urlSeries|estimatedThinPages|coversWholeSite|sitemapUrlCount|knownPageCount|sitemapPathSample)\b/g,
      (_m, k: string, at: number, src: string) => cap(METRIC_TERMS[k], src, at),
    );
}
