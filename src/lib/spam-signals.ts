// What the Quick Check and the Deep Report look for, one entry per spam policy. Shown on the home page and on the
// spam update risk checker page.

/** The free checker's landing page (the old /check redirects here). */
export const CHECKER_PATH = "/spam-update-risk-checker";
/** Same tool, for people who search for a "Google penalty checker": manual action or algorithmic drop? */
export const PENALTY_PATH = "/google-penalty-checker";
/** When did Google clicks fall, and with what? Reads a Search Console export in the browser. */
export const TRAFFIC_DROP_PATH = "/traffic-drop-checker";

export const SPAM_SIGNALS = [
  {
    title: "Scaled content",
    body: "Large batches of near-identical or AI-generated pages that add little beyond what already ranks.",
  },
  {
    title: "Thin and doorway pages",
    body: "Pages built to catch a keyword variant, with little original value for the visitor.",
  },
  {
    title: "Site reputation abuse",
    body: "Third-party sections that piggyback on your domain's authority, like coupon or casino directories.",
  },
  {
    title: "Link schemes",
    body: "Outbound link patterns that look paid or exchanged, and anchor text that looks engineered.",
  },
  {
    title: "Expired domain signals",
    body: "Content that has nothing to do with the domain's history, a classic expired-domain pattern.",
  },
  {
    title: "Traffic drops around updates",
    body: "Connect Search Console and we line up 16 months of your clicks with every spam and core update.",
  },
];
