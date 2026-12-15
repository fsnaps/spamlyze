// Monitoring is hidden (pages 404, no checkout, no terms section) until MONITORING_ENABLED is "true".
// Read on the server only (the terms page reads it at build time, hence BUILD in apphosting.yaml).
export const monitoringEnabled = () => process.env.MONITORING_ENABLED === "true";
