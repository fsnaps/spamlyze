// Shared with the admin's client components: no server imports here.

/** What an update email tells the customer, kept with it so that the next one doesn't repeat it. */
export type UpdateFacts = {
  /** Number of the email for this site, from 1. */
  n: number;
  /** Report on the customer's dashboard when the email was drafted. */
  deepId: string | null;
  /** Actions announced as fixed: report id and action id. */
  confirmed: string[];
  /** Every check result the email told about (report id, action id, status, pages fixed), so that the
   * next email only repeats an action when its result changed. Absent on emails sent before it existed. */
  told?: string[];
};
