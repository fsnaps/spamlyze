// A readable, non-secret cookie that only tells the header "this browser has signed in before",
// so it can show a Dashboard link without making every page read the session. It grants nothing:
// /dashboard checks the real, signed session (sl_account) and asks to sign in again when it's gone.
export const SIGNED_IN_HINT = "sl_signed_in";

/** Client side: has this browser signed in to an API or Monitoring account? */
export const hasSignedInHint = () =>
  typeof document !== "undefined" && document.cookie.split("; ").some((c) => c.startsWith(`${SIGNED_IN_HINT}=`));
