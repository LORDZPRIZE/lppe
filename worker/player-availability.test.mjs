import test from "node:test";
import assert from "node:assert/strict";
import { AVAILABILITY_LEAGUES, classifyAvailabilityStatus, normalizeInjuryPayload, csvCell, syncPlayerAvailability } from "./player-availability.js";

test("supports major North American leagues, college sports, and soccer", () => {
  assert.ok(Object.keys(AVAILABILITY_LEAGUES).length >= 10);
  assert.equal(AVAILABILITY_LEAGUES.nfl.league, "nfl");
  assert.equal(AVAILABILITY_LEAGUES.mlb.league, "mlb");
});

test("normalizes nested injury rows and preserves provider status and team", () => {
  const result = normalizeInjuryPayload({ injuries: [{ team: { id: "1", displayName: "Example FC" }, injuries: [
    { athlete: { id: "77", displayName: "Jordan Player", position: { abbreviation: "F" } },
      status: "Questionable", shortComment: "Ankle, expected to be evaluated" }
  ] }] }, "nba", "2026-12-06T12:00:00.000Z");
  assert.equal(result.length, 1);
  assert.equal(result[0].athlete, "Jordan Player");
  assert.equal(result[0].team, "Example FC");
  assert.equal(result[0].statusCategory, "questionable");
  assert.equal(result[0].observedAt, "2026-12-06T12:00:00.000Z");
});

test("unknown or missing statuses stay unknown and do not imply availability", () => {
  assert.equal(classifyAvailabilityStatus("coach decision"), "unknown");
  assert.equal(classifyAvailabilityStatus(""), "unknown");
  const result = normalizeInjuryPayload({ items: [{ athlete: { id: 8, fullName: "Casey" }, details: "Wrist" }] }, "nfl");
  assert.equal(result[0].statusCategory, "unknown");
  assert.notEqual(result[0].statusCategory, "available");
});

test("deduplicates provider rows by league and athlete id", () => {
  const athlete = { id: "88", fullName: "Taylor Example" };
  const result = normalizeInjuryPayload({ injuries: [
    { athlete, status: "Out", details: "Knee" },
    { athlete, status: "Questionable", details: "Knee" }
  ] }, "nhl");
  assert.equal(result.length, 1);
});

test("CSV cells escape delimiters, quotes, and newlines", () => {
  assert.equal(csvCell('Smith, "Jr."\nActive'), '"Smith, ""Jr.""\nActive"');
});

test("automatic ingestion stays disabled until an authorized source is configured", async () => {
  let fetchCalled = false;
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => { fetchCalled = true; throw new Error("Unexpected fetch"); };
  try {
    const result = await syncPlayerAvailability({ AVAILABILITY_DB: {} }, Date.parse("2026-12-06T12:00:00Z"));
    assert.equal(result.sourceConfigured, false);
    assert.equal(result.reason, "no_authorized_provider_configured");
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = previousFetch;
  }
});
