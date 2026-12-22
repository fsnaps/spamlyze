// Monitoring is hidden (pages 404, no checkout, no terms section) until MONITORING_ENABLED is "true".
// Read on the server only (the terms page reads it at build time, hence BUILD in apphosting.yaml).
export const monitoringEnabled = () => process.env.MONITORING_ENABLED === "true";

// Automatic work on followed sites, all from the same scheduled call (/api/internal/monitoring-checks).
/** Ticked actions are checked on their own (auto-checks.ts). Without it, the scheduled call does nothing. */
export const autoChecksEnabled = () => monitoringEnabled() && process.env.MONITORING_AUTO_CHECKS === "true";
/** Update emails are sent on their own (auto-updates.ts). */
export const autoEmailsEnabled = () => monitoringEnabled() && process.env.MONITORING_AUTO_EMAILS === "true";
/** Full analyses are run again on their own (auto-follow-ups.ts). */
export const autoFollowUpsEnabled = () => monitoringEnabled() && process.env.MONITORING_AUTO_FOLLOW_UPS === "true";
