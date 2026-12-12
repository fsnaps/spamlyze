// Pure checks of the Search Status Dashboard parser (incidents.json shape as of 2026-11-26).
import assert from "node:assert/strict";
import { announcedDuration, factsFor, findBySlug, gscWindows, slugFor } from "../src/lib/gsc/update-pages";
import { mergeUpdates, overlapping, parseStatusFeed, SEED_UPDATES } from "../src/lib/gsc/updates";

const R = { service_key: "rGHU1u87FJnkP6W2GwMi", service_name: "Ranking", affected_products: [{ title: "Ranking", id: "rGHU1u87FJnkP6W2GwMi" }] };
const feed = [
  {
    ...R,
    id: "AXrqxXXdtSjj3672ux7X",
    begin: "2026-11-24T15:02:00+00:00",
    external_desc: "December 2026 core update",
    updates: [{ when: "2026-11-24T15:03:11+00:00", status: "SERVICE_INFORMATION", text: "Preannounced the December 2026 core update, which focuses on multiple improvements." }],
  },
  {
    ...R,
    id: "WLxcJyC6jMWMfryxsKMc",
    begin: "2026-11-10T18:06:00+00:00",
    end: "2026-11-24T14:03:00+00:00",
    external_desc: "November 2026 core update",
    updates: [
      { when: "2026-11-24T14:03:26+00:00", status: "AVAILABLE", text: "The rollout was complete as of November 24, 2026." },
      { when: "2026-11-10T18:07:10+00:00", status: "SERVICE_INFORMATION", text: "Released the November 2026 core update <https://developers.google.com/search/docs/appearance/core-updates>." },
    ],
  },
  {
    ...R,
    id: "XhUDXP7A67iHCD2kmbVu",
    begin: "2026-09-24T16:15:00+00:00",
    end: "2026-10-08T08:00:00+00:00",
    external_desc: "September 2026 spam update",
    updates: [{ when: "2026-09-24T16:15:47+00:00", status: "SERVICE_INFORMATION", text: "Released the September 2026 spam update." }],
  },
  {
    ...R,
    id: "mYbNTqV1ytDc2fA8hUz4",
    begin: "2026-02-05T17:00:00+00:00",
    end: "2026-02-27T10:00:00+00:00",
    external_desc: "February 2026 Discover core update",
    updates: [],
  },
  {
    id: "TZF4pLmbzFdoBPP6o3iv",
    service_key: "pKUD9XkLn3TBLquSpQMD",
    service_name: "Serving",
    begin: "2026-02-25T03:55:00+00:00",
    end: "2026-02-25T04:10:00+00:00",
    external_desc: "Serving issue",
  },
  { ...R, id: "broken", external_desc: "No begin" },
];

const december = feed[0] as { updates: object[] };
const parsed = parseStatusFeed(feed);
assert.deepEqual(
  parsed.map((u) => [u.name, u.kind, u.start, u.end, u.status]),
  [
    ["December 2026 core update", "core", "2026-11-24", null, "announced"],
    ["November 2026 core update", "core", "2026-11-10", "2026-11-24", "done"],
    ["September 2026 spam update", "spam", "2026-09-24", "2026-10-08", "done"],
    ["February 2026 Discover core update", "other", "2026-02-05", "2026-02-27", "done"],
  ],
);

// Once released, a preannounced update starts at the release, not at the announcement.
const released = parseStatusFeed([
  {
    ...december,
    updates: [
      { when: "2026-12-08T17:00:00+00:00", status: "SERVICE_INFORMATION", text: "Released the December 2026 core update. The rollout may take up to 2 weeks." },
      ...december.updates,
    ],
  },
])[0];
assert.equal(released.status, "rolling");
assert.equal(released.start, "2026-12-08");

assert.throws(() => parseStatusFeed({}));

// The feed wins over the seed; older seed entries stay.
const merged = mergeUpdates([{ ...parsed[1], end: "2026-11-25" }], SEED_UPDATES);
assert.equal(merged.filter((u) => u.name === "November 2026 core update").length, 1);
assert.equal(merged.find((u) => u.name === "November 2026 core update")!.end, "2026-11-25");
assert.ok(merged.some((u) => u.name === "March 2025 core update"));
// Newest start first (the seed has the December 2026 spam update, started Dec 8).
assert.equal(merged[0].name, "December 2026 spam update");

// The seed matches what the feed says for the entries above.
for (const u of parsed) {
  const seed = SEED_UPDATES.find((s) => s.id === u.id)!;
  const fromFeed = { ...u };
  delete fromFeed.log;
  assert.deepEqual({ ...seed }, fromFeed, u.name);
}

// March 2026: spam (24–25) and core (27 → Apr 8) are too close to tell apart.
const march = SEED_UPDATES.find((u) => u.name === "March 2026 spam update")!;
assert.deepEqual(overlapping(march, SEED_UPDATES), ["March 2026 core update"]);
assert.deepEqual(overlapping(SEED_UPDATES.find((u) => u.name === "June 2026 spam update")!, SEED_UPDATES), []);
// Google's messages are kept, oldest first, without the <url> markup.
assert.deepEqual(parsed[1].log, [
  { when: "2026-11-10T18:07:10.000Z", text: "Released the November 2026 core update." },
  { when: "2026-11-24T14:03:26.000Z", text: "The rollout was complete as of November 24, 2026." },
]);
// One page per spam/core update, with the Search Console windows of the Deep Report.
const nov = SEED_UPDATES.find((u) => u.name === "November 2026 core update")!;
assert.equal(slugFor(nov), "november-2026-core-update");
assert.equal(findBySlug(SEED_UPDATES, "december-2026-spam-update")?.name, "December 2026 spam update");
assert.equal(findBySlug(SEED_UPDATES, "february-2026-discover-core-update"), null);
assert.deepEqual(gscWindows(nov), {
  before: { from: "2026-10-13", to: "2026-11-09" },
  after: { from: "2026-11-25", to: "2026-12-22" },
  readyOn: "2026-12-25",
  earlyOn: "2026-12-11",
});
const dec = SEED_UPDATES.find((u) => u.name === "December 2026 spam update")!;
assert.equal(gscWindows(dec), null);
assert.equal(factsFor(dec, "2026-12-12").statusLine, "Rolling out since Dec 8 (day 5)");
assert.equal(factsFor(nov, "2026-12-12").days, 15);
assert.equal(
  announcedDuration({ ...dec, log: [{ when: "2026-12-08T08:29:00.000Z", text: "Released the December 2026 spam update. The rollout may take up to 1 week to complete." }] }),
  "up to 1 week",
);
console.log("ranking updates: ok");
