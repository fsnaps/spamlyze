// Pure checks of the Google Ads helpers: landing detection, request parsing, campaign window and alerts.
import assert from "node:assert/strict";
import { isAdLanding } from "../src/lib/analytics";
import { parseAcquisition } from "../src/lib/ads/source";
import { adsAlertFor, adsWindowUpdate, windowKey } from "../src/lib/ads/window";
import type { RankingUpdate } from "../src/lib/gsc/updates";

// Landing URLs
assert.equal(isAdLanding("?gclid=abc"), true);
assert.equal(isAdLanding("?gbraid=x"), true);
assert.equal(isAdLanding("?utm_source=google&utm_medium=cpc&utm_campaign=search-test"), true);
assert.equal(isAdLanding("?utm_source=outreach&utm_medium=email"), false);
assert.equal(isAdLanding("?utm_source=google&utm_medium=organic"), false);
assert.equal(isAdLanding(""), false);

// Only the exact value is accepted from a request body.
assert.equal(parseAcquisition("google-ads"), "google-ads");
assert.equal(parseAcquisition("google"), undefined);
assert.equal(parseAcquisition({}), undefined);
assert.equal(parseAcquisition(undefined), undefined);

const spamRolling: RankingUpdate = { id: "s1", name: "December 2026 spam update", kind: "spam", start: "2026-12-08", end: null, status: "rolling" };
const spamDone: RankingUpdate = { ...spamRolling, end: "2026-12-15", status: "done" };
const coreAnnounced: RankingUpdate = { id: "c1", name: "December 2026 core update", kind: "core", start: "2026-12-20", end: null, status: "announced" };
const coreRolling: RankingUpdate = { ...coreAnnounced, status: "rolling" };
const other: RankingUpdate = { id: "o1", name: "Some ranking incident", kind: "other", start: "2026-12-20", end: null, status: "rolling" };

// Window: rolling, then 14 days after the end, announced and "other" never count.
assert.equal(adsWindowUpdate([spamRolling], "2026-12-10")?.id, "s1");
assert.equal(adsWindowUpdate([spamDone], "2026-12-29")?.id, "s1");
assert.equal(adsWindowUpdate([spamDone], "2026-12-30"), null);
assert.equal(adsWindowUpdate([coreAnnounced, other], "2026-12-21"), null);
assert.equal(adsWindowUpdate([coreRolling, spamDone], "2026-12-21")?.id, "c1", "a rolling update wins over a finished one");

// Alerts: silent on the first run, one email per change.
assert.equal(adsAlertFor(undefined, spamRolling, null), null);
assert.equal(adsAlertFor("s1", spamRolling, spamRolling), null);
assert.deepEqual(adsAlertFor(null, spamRolling, null), { kind: "start", update: spamRolling });
assert.deepEqual(adsAlertFor("s1", null, spamDone), { kind: "pause", update: spamDone });
assert.deepEqual(adsAlertFor("s1", coreRolling, spamDone), { kind: "start", update: coreRolling });
assert.equal(adsAlertFor(null, null, null), null);
assert.equal(windowKey({ ...spamRolling, id: undefined }), spamRolling.name);

console.log("ads: all checks passed");
