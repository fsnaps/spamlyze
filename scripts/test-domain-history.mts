// The domain's past from the Wayback Machine (domainHistory), against a fake archive.
import assert from "node:assert/strict";

let mode: "ok" | "blocked" | "empty" = "ok";
const urls: string[] = [];
globalThis.fetch = (async (input: string | URL) => {
  const url = String(input);
  urls.push(url);
  if (mode === "blocked") return new Response("Too many requests", { status: 429 });
  if (url.startsWith("https://web.archive.org/cdx/")) {
    assert.match(url, /url=old-dental\.es/);
    if (mode === "empty") return new Response("");
    return Response.json([
      ["timestamp", "original"],
      ["20120304101010", "http://old-dental.es/"],
      ["20130101000000", "http://old-dental.es/"],
      ["20140101000000", "http://www.old-dental.es/"],
      ["20190601000000", "https://old-dental.es/"],
      ["20200601000000", "https://old-dental.es/"],
      ["20240601000000", "https://old-dental.es/"],
    ]);
  }
  const m = url.match(/web\/(\d{4})\d+id_\//);
  assert.ok(m, url);
  const year = Number(m[1]);
  const title = year < 2019 ? "Clínica Dental Sonrisa · Madrid" : "Best VPN deals 2026";
  return new Response(`<html lang="${year < 2019 ? "es" : "en"}"><head><title>${title}</title><meta name="description" content="d${year}"></head><body><h1>${title}</h1><p>text ${year}</p></body></html>`, {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}) as typeof fetch;

const { domainHistory, gapsIn, pickYears } = await import("../src/lib/check/domain-history");

assert.deepEqual(gapsIn([2012, 2013, 2014, 2019, 2020, 2024]), [
  { from: 2015, to: 2018 },
  { from: 2021, to: 2023 },
]);
assert.deepEqual(gapsIn([2012, 2014]), []);
assert.deepEqual(pickYears([1, 2, 3, 4, 5, 6, 7]), [1, 3, 5, 7]);

const h = await domainHistory("www.old-dental.es");
assert.equal(h.status, "found");
if (h.status !== "found") throw new Error();
assert.equal(h.firstSeen, "2012-03-04");
assert.deepEqual(h.years, [2012, 2013, 2014, 2019, 2020, 2024]);
assert.equal(h.gaps.length, 2);
assert.equal(h.snapshots.length, 4);
assert.equal(h.snapshots[0].title, "Clínica Dental Sonrisa · Madrid");
assert.equal(h.snapshots[0].lang, "es");
assert.equal(h.snapshots[3].year, 2024);
assert.ok(urls.some((u) => u.includes("/web/20120304101010id_/http://old-dental.es/")), "raw capture, no toolbar");

mode = "empty";
assert.deepEqual(await domainHistory("old-dental.es"), { status: "none" });
mode = "blocked";
const blocked = await domainHistory("old-dental.es");
assert.equal(blocked.status, "unavailable");

console.log("domain history ok");
