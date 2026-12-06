import test from "node:test";
import assert from "node:assert/strict";
import { AVAILABILITY_LEAGUES, classifyAvailabilityStatus, normalizeInjuryPayload, normalizeNflverseInjuryCSV, parseCSVRows, csvCell, syncPlayerAvailability, handleAvailabilityRequest } from "./player-availability.js";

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

test("parses quoted CSV cells, including commas and embedded line breaks", () => {
  const rows = parseCSVRows('name,details\r\n"Smith, Jr.","Ankle, foot"\r\n"Taylor","Line one\nline two"\r\n');
  assert.equal(rows[0].name,"Smith, Jr.");
  assert.equal(rows[0].details,"Ankle, foot");
  assert.equal(rows[1].details,"Line one\nline two");
});

test("normalizes only fresh rows from the current NFL week and prefers the latest player report", () => {
  const csv = [
    "season,season_type,week,gsis_id,full_name,team,position,report_primary_injury,report_secondary_injury,report_status,practice_primary_injury,practice_secondary_injury,practice_status,date_modified",
    '2026,REG,13,old-id,Old Player,KC,WR,Ankle,,,Ankle,,Limited,2026-11-23T15:00:00Z',
    '2026,REG,14,player-1,Jordan Example,KC,RB,Knee,Foot,Questionable,Knee,,Limited,2026-12-04T15:00:00Z',
    '2026,REG,14,player-1,Jordan Example,KC,RB,Knee,Foot,Out,Knee,,DNP,2026-12-05T15:00:00Z',
    '2026,REG,14,player-2,Casey Example,SF,WR,Shoulder,,,Shoulder,,Full,2026-12-05T15:00:00Z',
    '2025,REG,14,other,Other Season,KC,RB,Knee,,Out,,,DNP,2026-12-05T15:00:00Z'
  ].join("\r\n");
  const records = normalizeNflverseInjuryCSV(csv,{
    season:2026,observedAt:"2026-12-06T07:01:00Z",sourceUrl:"https://example.test/injuries_2026.csv"
  });
  assert.equal(records.length,2);
  const jordan = records.find(row => row.athleteId === "player-1");
  assert.equal(jordan.status,"Out");
  assert.equal(jordan.statusCategory,"out");
  assert.match(jordan.details,/Knee, Foot/);
  assert.equal(records.some(row => row.athleteId === "old-id"),false);
  assert.equal(records.some(row => row.athleteId === "other"),false);
  const playoffs = normalizeNflverseInjuryCSV([
    "season,season_type,week,gsis_id,full_name,team,position,report_primary_injury,report_secondary_injury,report_status,practice_primary_injury,practice_secondary_injury,practice_status,date_modified",
    "2025,REG,18,regular-player,Regular Season Player,KC,WR,Knee,,Out,,,DNP,2026-01-02T15:00:00Z",
    "2025,POST,1,post-player,Postseason Player,KC,WR,Ankle,,Out,,,DNP,2026-01-08T15:00:00Z"
  ].join("\r\n"),{season:2025,observedAt:"2026-01-09T07:01:00Z"});
  assert.deepEqual(playoffs.map(row => row.athleteId),["post-player"]);
});


test("normalizes the current nflverse CSV schema without per-row timestamps", () => {
  const csv = [
    "season,season_type,game_type,team,week,gsis_id,position,full_name,report_primary_injury,report_status,practice_status",
    "2026,REG,REG,SEA,12,old-player,RB,Old Player,Knee,Out,Did Not Participate In Practice",
    "2026,REG,REG,KC,13,current-player,RB,Current Player,Ankle,Out,Did Not Participate In Practice",
    "2026,REG,REG,KC,13,practice-only,WR,Practice Only,, ,Full Participation in Practice"
  ].join("\r\n");
  const rows = normalizeNflverseInjuryCSV(csv,{
    season:2026,observedAt:"2026-12-06T07:01:07Z",sourceUrl:"https://example.test/injuries_2026.csv"
  });
  assert.equal(rows.length,2);
  assert.deepEqual(rows.map(row=>row.athleteId).sort(),["current-player","practice-only"]);
  assert.equal(rows.find(row=>row.athleteId==="current-player").statusCategory,"out");
  assert.equal(rows.find(row=>row.athleteId==="practice-only").statusCategory,"unknown");
  assert.ok(rows.every(row=>row.observedAt==="2026-12-06T07:01:07.000Z"));
});

test("daily sync stores the latest nflverse report in D1 and does not refetch that day", async context => {
  const commands = [], batches = [];
  let latestRun = null, fetchCalls = 0;
  const db = {
    prepare(sql) {
      return {
        async first() { return latestRun; },
        bind(...values) {
          return {
            sql,values,
            async run() {
              commands.push({sql,values});
              if (sql.startsWith("INSERT INTO availability_sync_runs")) latestRun = {status:values[5],completedAt:values[8]};
              return {success:true};
            }
          };
        }
      };
    },
    async batch(statements) { batches.push(statements.map(statement => ({sql:statement.sql,values:statement.values}))); return []; }
  };
  const report = [
    "season,season_type,week,gsis_id,full_name,team,position,report_primary_injury,report_secondary_injury,report_status,practice_primary_injury,practice_secondary_injury,practice_status,date_modified",
    "2026,REG,14,player-1,Jordan Example,KC,RB,Knee,,Out,Knee,,DNP,2026-12-05T15:00:00Z"
  ].join("\r\n");
  const previousFetch = globalThis.fetch;
  context.after(() => { globalThis.fetch = previousFetch; });
  globalThis.fetch = async input => {
    fetchCalls++;
    assert.equal(String(input),"https://github.com/nflverse/nflverse-data/releases/download/injuries/injuries_2026.csv");
    return new Response(report,{status:200,headers:{"last-modified":"Sun, 06 Dec 2026 07:01:00 GMT"}});
  };
  const scheduledAt = Date.parse("2026-12-06T12:00:00Z");
  const result = await syncPlayerAvailability({AVAILABILITY_DB:db},scheduledAt);
  assert.equal(result.source,"nflverse");
  assert.equal(result.recordCount,1);
  assert.equal(batches.length,1);
  assert.equal(batches[0].length,2);
  assert.ok(batches[0].every(statement => statement.values.length === 2));
  assert.ok(batches[0].every(statement => statement.sql.includes("json_each(?)")));
  assert.deepEqual(JSON.parse(batches[0][0].values[1]).map(row => row.athleteId),["player-1"]);
  assert.ok(commands.some(command => command.sql.startsWith("UPDATE player_availability_current")));
  assert.ok(commands.some(command => command.sql.startsWith("INSERT INTO availability_sync_runs")));
  const second = await syncPlayerAvailability({AVAILABILITY_DB:db},scheduledAt);
  assert.equal(second.reason,"already_synced_today");
  assert.equal(fetchCalls,1);
});

test("availability API orders retries by completion time rather than source snapshot time", async () => {
  const queries = [];
  const db = {
    prepare(sql) {
      queries.push(sql);
      return {
        bind() { return {async all() { return {results:[]}; }}; },
        async all() { return {results:[]}; }
      };
    }
  };
  const response = await handleAvailabilityRequest(
    new Request("https://lppe-api.lord-joseph.workers.dev/api/availability"),
    {AVAILABILITY_DB:db}
  );
  assert.equal(response.status,200);
  const data = await response.json();
  assert.equal(data.source,"nflverse");
  const syncQuery = queries.find(sql => sql.includes("FROM availability_sync_runs"));
  assert.match(syncQuery,/ORDER BY completed_at DESC/);
});

test("failed source checks retry after a short cooldown", async () => {
  let fetchCalled = false;
  const scheduledAt = Date.parse("2026-12-06T12:00:00Z");
  const db = {prepare() { return {async first() {
    return {status:"error",completedAt:new Date(scheduledAt-5*60*1000).toISOString()};
  }}; }};
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => { fetchCalled=true; throw new Error("Should remain in cooldown"); };
  try {
    const result = await syncPlayerAvailability({AVAILABILITY_DB:db},scheduledAt);
    assert.equal(result.reason,"retry_backoff");
    assert.equal(fetchCalled,false);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("automatic sync requires the existing D1 binding and makes no provider request without it", async () => {
  let fetchCalled = false;
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => { fetchCalled = true; throw new Error("Unexpected fetch"); };
  try {
    const result = await syncPlayerAvailability({},Date.parse("2026-12-06T12:00:00Z"));
    assert.equal(result.configured,false);
    assert.equal(result.sourceConfigured,true);
    assert.equal(result.reason,"missing_d1_binding");
    assert.equal(fetchCalled,false);
  } finally {
    globalThis.fetch = previousFetch;
  }
});
