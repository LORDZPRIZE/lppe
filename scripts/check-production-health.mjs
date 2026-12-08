import assert from "node:assert/strict";
import {test} from "node:test";
import {PROPLINE_SPORTS} from "../worker/player-availability.js";

const frontend = "https://lppe.pages.dev";
const backend = "https://lppe-api.lord-joseph.workers.dev";
const maximumSyncAge = 45 * 60_000;

async function read(url, contentType) {
  const response = await fetch(url, {cache:"no-store",signal:AbortSignal.timeout(15_000)});
  assert.equal(response.status, 200, url);
  assert.ok(response.headers.get("content-type")?.startsWith(contentType), url);
  return response;
}

for (const page of ["/", "/fanduel.html", "/availability.html"]) {
  test("Production Pages serves " + page, async () => {
    const response = await read(frontend + page, "text/html");
    assert.match(await response.text(), /<meta\b[^>]*name=["']viewport["']/i);
  });
}

test("Production Worker reports the running release and allows the Pages origin", async () => {
  const response = await read(backend + "/health", "application/json");
  assert.equal(response.headers.get("access-control-allow-origin"), frontend);
  const health = await response.json();
  assert.equal(health.app, "LPPE");
  assert.equal(health.status, "online");
  assert.ok(health.revision);
  if (process.env.EXPECTED_SHA) assert.equal(health.tag, process.env.EXPECTED_SHA);
});

test("Production availability serves attributed NFL records and fresh checks for every league", async () => {
  const leagues = Object.keys(PROPLINE_SPORTS);
  const reports = await Promise.all(leagues.map(async leagueKey => {
    const response = await read(backend + "/api/availability?league=" + leagueKey, "application/json");
    assert.equal(response.headers.get("access-control-allow-origin"), frontend);
    assert.match(response.headers.get("cache-control"), /no-store/);
    return [leagueKey,await response.json()];
  }));
  const issues = [];
  for (const [leagueKey,data] of reports) {
    assert.equal(data.configured, true);
    assert.equal(data.sourceConfigured, true);
    assert.deepEqual(new Set(data.configuredLeagues), new Set(leagues));
    assert.ok(Array.isArray(data.records));
    assert.ok(Array.isArray(data.syncRuns));
    assert.equal(new Set(data.records.map(row => row.athleteId)).size, data.records.length);
    for (const row of data.records) {
      assert.equal(row.leagueKey, leagueKey);
      assert.ok(row.athleteId && row.athlete && row.statusCategory);
      assert.ok(row.sourceUrl && Number.isFinite(Date.parse(row.observedAt)));
    }
    const latest = data.syncRuns.find(run => run.leagueKey === leagueKey);
    const age = Date.now() - Date.parse(latest?.completedAt);
    if (latest?.status !== "ok" || !Number.isFinite(age) || age < -60_000 || age > maximumSyncAge) {
      issues.push(leagueKey + " (" + (latest?.status ?? "missing") + ", " + (latest?.completedAt ?? "no timestamp") + ")");
    }
  }
  assert.deepEqual(issues, [], "Every configured league should have a successful check in the past 45 minutes");
});
