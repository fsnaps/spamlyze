// Pure checks of the traffic drop checker: reading a Search Console export and finding the drop.
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import type { DailyPoint } from "../src/lib/gsc/daily";
import { SEED_UPDATES, type RankingUpdate } from "../src/lib/gsc/updates";
import { analyzeDrop, type Analysis } from "../src/lib/traffic-drop/analyze";
import { ExportError, parseExport, readExport } from "../src/lib/traffic-drop/export-file";
import { sampleDaily } from "../src/lib/traffic-drop/sample";

const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const TODAY = "2026-12-31";
const END = "2026-12-28";
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
/** Poisson-like noise around the level, with quieter weekends. */
function series(days: number, at: (d: string, k: number) => { c: number; i?: number; p?: number }): DailyPoint[] {
  const start = Date.parse(`${END}T00:00:00Z`) - (days - 1) * DAY;
  return Array.from({ length: days }, (_, k) => {
    const d = iso(start + k * DAY);
    const v = at(d, k);
    const w = [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()) ? 0.7 : 1.12;
    const m = v.c * w;
    const c = Math.max(0, Math.round(m + Math.sqrt(m) * (rnd() + rnd() + rnd() + rnd() - 2) * 1.7));
    return { d, c, i: Math.round((v.i ?? v.c * 40) * w), p: v.p ?? 12 };
  });
}
const run = (p: DailyPoint[]) => analyzeDrop(p, SEED_UPDATES, TODAY);
const drop = (a: Analysis) => {
  assert.equal(a.kind, "drop");
  return (a as Extract<Analysis, { kind: "drop" }>).drop;
};
const near = (d: string, want: string, days: number) => assert.ok(Math.abs(Date.parse(d) - Date.parse(want)) <= days * DAY, `${d} not near ${want}`);

// A drop during the September 2026 spam update, on rankings.
let d = drop(run(series(480, (x) => (x < "2026-09-27" ? { c: 300, p: 9 } : { c: 160, i: 9000, p: 14 }))));
near(d.start, "2026-09-27", 3);
assert.deepEqual(d.updates.map((u) => u.name), ["September 2026 spam update"]);
assert.equal(d.fell, "rankings");
assert.equal(d.strength, "clear");
assert.equal(d.gradual, false);
assert.ok(Math.abs(d.change + 0.47) < 0.06);
assert.ok(d.now && Math.abs(d.now.change + 0.47) < 0.06);

// Outside any update, impressions fell at the same position.
d = drop(run(series(480, (x) => (x < "2026-07-20" ? { c: 200 } : { c: 100 }))));
assert.deepEqual(d.updates, []);
assert.equal(d.fell, "visibility");

// Same impressions and position, fewer clicks.
d = drop(run(series(480, (x) => (x < "2026-07-20" ? { c: 200, i: 8000 } : { c: 120, i: 8000 }))));
assert.equal(d.fell, "ctr");

// Dropped, then fully back.
d = drop(run(series(480, (x) => ({ c: x >= "2026-05-24" && x < "2026-08-10" ? 90 : 200 }))));
near(d.start, "2026-05-24", 3);
assert.ok(d.now!.change > -0.1);

// The same dip a year earlier.
d = drop(run(series(480, (x) => ({ c: (x >= "2025-11-28" && x < "2026-02-01") || x >= "2026-11-27" ? 100 : 200 }))));
near(d.start, "2026-11-27", 3);
assert.equal(d.seasonal, true);

// Drop too recent to compare with "now".
d = drop(run(series(300, (x) => ({ c: x >= "2026-12-09" ? 80 : 200 }))));
assert.equal(d.now, null);
assert.deepEqual(d.updates.map((u) => u.name), ["December 2026 spam update"]);

// Steady sites, small and large: no false alarm, whatever the noise.
let alarms = 0;
for (let k = 0; k < 150; k++) {
  const level = [2, 5, 20, 100, 1000][k % 5];
  if (run(series(480, () => ({ c: level }))).kind === "drop") alarms++;
}
assert.ok(alarms <= 6, `${alarms} false alarms out of 150`);
assert.equal(run(series(480, (_, k) => ({ c: 100 + k / 4 }))).kind, "no_drop");

// A slow slide has no start date.
const slow = run(series(480, (_, k) => ({ c: 400 * Math.exp(-k / 420) })));
assert.equal(slow.kind, "slow_decline");
assert.equal(run(series(40, () => ({ c: 50 }))).kind, "too_short");
assert.equal(run(series(200, (_, k) => ({ c: k % 9 ? 0 : 1 }))).kind, "too_few_clicks");
// Days Google is still counting are ignored.
assert.equal(analyzeDrop(series(200, (x) => ({ c: x > "2026-12-25" ? 5 : 200 })), SEED_UPDATES, "2026-12-28").kind, "no_drop");

// A three-week-old site that loses nearly everything overnight, two days before a core update.
const at = (from: string, clicks: number[]): DailyPoint[] => clicks.map((c, k) => ({ d: iso(Date.parse(`${from}T00:00:00Z`) + k * DAY), c, i: c * 25, p: 9 }));
const young = [0, 60, 470, 830, 810, 1070, 1440, 1540, 1180, 90, 70, 50, 20, 20, 12, 21, 13, 19, 10, 12, 10];
const december: RankingUpdate[] = [
  { name: "December 2026 spam update", kind: "spam", start: "2026-12-08", end: "2026-12-09", status: "done" },
  { name: "December 2026 core update", kind: "core", start: "2026-12-16", end: "2026-12-18", status: "done" },
];
d = drop(analyzeDrop(at("2026-12-05", young), december, "2026-12-28"));
assert.equal(d.start, "2026-12-14");
assert.ok(d.shortHistory && d.change < -0.9);
assert.deepEqual(d.updates, [], "an update that starts later isn't at that time");
assert.deepEqual(d.nearby, { name: "December 2026 core update", days: 2 });
// A young site that only wobbles still has too little data.
assert.equal(run(series(30, (_, k) => ({ c: k % 14 < 7 ? 60 : 45 }))).kind, "too_short");

// A collapse eight days ago is reported without waiting two weeks.
d = drop(run(series(300, (x) => ({ c: x >= "2026-12-20" ? 15 : 200 }))));
near(d.start, "2026-12-20", 1);
assert.equal(d.shortHistory, false);

// A shop with a yearly autumn dip that is much worse this year, then falls again during a core update.
d = drop(run(series(480, (x) => ({
  c: x < "2025-10-17" ? 690 : x < "2026-04-01" ? 480 : x < "2026-10-17" ? 600 : x < "2026-11-14" ? 340 : 190,
}))));
near(d.start, "2026-10-17", 3);
assert.equal(d.seasonal, false, "last year explains only part of it");
assert.ok(d.vsLastYear!.before > -0.2 && d.vsLastYear!.now < -0.5);
assert.equal(d.nearby?.name, "September 2026 spam update");
assert.ok(d.fellFurther!.includes("November 2026 core update"));

// The example on the page.
d = drop(run(sampleDaily()));
near(d.start, "2026-09-26", 2);
assert.equal(d.updates[0].name, "September 2026 spam update");
assert.equal(d.fell, "rankings");

// Export files: English, French headers, a spreadsheet's semicolons, compare mode, wrong files.
const rows = series(100, () => ({ c: 50 }));
const chart = (head: string, sep = ",") => `\uFEFF${head.replaceAll(",", sep)}\r\n${rows.map((p) => [p.d, p.c, p.i, "2.5%", p.p].join(sep)).join("\r\n")}\r\n`;
const pages = 'Top pages,Clicks,Impressions,CTR,Position\n"https://www.example.com/a,b",90,900,10%,3\nhttps://blog.example.com/,10,100,10%,3\n';
const en = parseExport(["Filter,Value\nSearch type,Web\n", pages, chart("Date,Clicks,Impressions,CTR,Position")]);
assert.deepEqual(en.daily, rows);
assert.equal(en.host, "www.example.com");
assert.deepEqual(parseExport([chart("Date,Clics,Impressions,CTR,Position")]).daily, rows);
assert.deepEqual(parseExport([chart("Date,Clicks,Impressions,CTR,Position", ";")]).daily, rows);
assert.throws(() => parseExport([pages]), /daily chart/);
assert.throws(() => parseExport(["Date,a,b,c,d,e,f,g,h\n2026-01-01,1,2,3,4,5,6,7,8\n"]), /two periods/);

function zip(files: Record<string, string>, deflate = true) {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text);
    const data = deflate ? deflateRawSync(raw) : raw;
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(deflate ? 8 : 0, 10);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(raw.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(at, 42);
    parts.push(local, n, data);
    central.push(c, n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return new File([Buffer.concat([...parts, dir, end])], "export.zip");
}
for (const deflate of [true, false]) {
  const z = await readExport([zip({ "Pages.csv": pages, "Chart.csv": chart("Date,Clicks,Impressions,CTR,Position") }, deflate)]);
  assert.deepEqual(z.daily, rows);
  assert.equal(z.host, "www.example.com");
}
await assert.rejects(readExport([zip({ "[Content_Types].xml": "<x/>" })]), /Excel/);
await assert.rejects(readExport([new File([Buffer.from("PK\x03\x04broken")], "x.zip")]), ExportError);

console.log("traffic drop: ok");
