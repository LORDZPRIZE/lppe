import test from "node:test";
import assert from "node:assert/strict";
import { AVAILABILITY_LEAGUES, PROPLINE_SPORTS, classifyAvailabilityStatus, normalizeInjuryPayload, normalizePropLineInjuries, normalizeNflverseInjuryCSV, parseCSVRows, csvCell, syncPlayerAvailability, handleAvailabilityRequest } from "./player-availability.js";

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


test("normalizes PropLine injury rows and maps provider statuses", () => {
  const rows = normalizePropLineInjuries({count:2,players:[
    {player_name:"Jordan Example",player_id:"espn:123",team_abbr:"KC",position:"QB",status:"Out",status_code:"out",injury_type:"Knee",body_part:"Knee",expected_return:"2026-12-20"},
    {player_name:"Casey Example",player_id:"espn:456",team_abbr:"BOS",status:"Game Time Decision",status_code:"game_time_decision"}
  ]},"nfl","2026-12-06T12:00:00.000Z");
  assert.equal(rows.length,2);
  assert.equal(rows[0].athleteId,"espn:123");
  assert.equal(rows[0].statusCategory,"out");
  assert.match(rows[0].details,/Expected return/);
  assert.equal(rows[1].statusCategory,"questionable");
  assert.equal(rows[1].sourceUrl,"https://api.prop-line.com/v1/sports/football_nfl/injuries");
  assert.equal(PROPLINE_SPORTS.cfb,"football_ncaaf");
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

test("scheduled sync reads PropLine injury feeds for all supported leagues and stores D1 snapshots", async context => {
  const batches = [], runs = [], updates = [], urls = [], authHeaders = [];
  const db = {
    prepare(sql) {
      return { bind(...values) { return { sql,values,
        async first() { return null; },
        async run() {
          if (sql.startsWith("INSERT INTO availability_sync_runs")) runs.push({sql,values});
          if (sql.startsWith("UPDATE player_availability_current")) updates.push({sql,values});
          return {success:true};
        }
      }; } };
    },
    async batch(statements) { batches.push(statements); return Promise.all(statements.map(statement=>statement.run())); }
  };
  const previousFetch = globalThis.fetch;
  context.after(() => { globalThis.fetch = previousFetch; });
  globalThis.fetch = async (input, options) => {
    urls.push(String(input)); authHeaders.push(options.headers);
    return new Response(JSON.stringify({count:1,players:[{
      player_name:"Jordan Example",player_id:"id-1",team_abbr:"KC",status:"Out",status_code:"out"
    }]}),{status:200});
  };
  const result = await syncPlayerAvailability({AVAILABILITY_DB:db,PROPLINE_API_KEY:"test-secret"},Date.parse("2026-12-06T12:00:00Z"));
  assert.equal(result.status,"ok");
  assert.equal(result.configuredLeagues.length,8);
  assert.equal(result.leagues.filter(item=>item.status==="ok").length,8);
  assert.equal(urls.length,8);
  assert.ok(urls.every(url=>!url.includes("test-secret")));
  assert.ok(authHeaders.every(headers=>headers["X-API-Key"]==="test-secret"));
  assert.equal(batches.length,8);
  assert.equal(updates.length,8);
  assert.equal(runs.length,8);
  assert.ok(batches.every(batch=>batch.filter(statement=>statement.sql.includes("json_each(?)")).length===2));
  assert.ok(updates.every(statement=>statement.sql.includes("is_current=1")));
});

test("same-hour availability refreshes avoid rewriting unchanged D1 rows", async context => {
  const batches = [], updates = [], runs = [];
  const priorRun = {status:"ok",completedAt:"2026-12-06T12:00:15.000Z"};
  const db = {
    prepare(sql) {
      return { bind(...values) { return { sql,values,
        async first() { return priorRun; },
        async run() {
          if (sql.startsWith("INSERT INTO availability_sync_runs")) runs.push({sql,values});
          if (sql.startsWith("UPDATE player_availability_current")) updates.push({sql,values});
          return {success:true};
        }
      }; } };
    },
    async batch(statements) { batches.push(statements); return Promise.all(statements.map(statement=>statement.run())); }
  };
  const previousFetch = globalThis.fetch;
  context.after(() => { globalThis.fetch = previousFetch; });
  globalThis.fetch = async () => new Response(JSON.stringify({count:1,players:[{
    player_name:"Jordan Example",player_id:"id-1",team_abbr:"KC",status:"Out",status_code:"out"
  }]}),{status:200});

  const result = await syncPlayerAvailability(
    {AVAILABILITY_DB:db,PROPLINE_API_KEY:"test-secret"},
    Date.parse("2026-12-06T12:15:00Z")
  );

  assert.equal(result.status,"ok");
  assert.equal(batches.length,8);
  assert.ok(batches.flat().every(statement=>!statement.sql.includes("INSERT INTO player_availability_snapshots")));
  assert.ok(batches.every(batch=>batch.some(statement=>statement.sql.includes("player_availability_current.status<>excluded.status"))));
  assert.equal(updates.length,0);
  assert.equal(runs.length,8);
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
  assert.equal(data.source,"PropLine API");
  const syncQuery = queries.find(sql => sql.includes("FROM availability_sync_runs"));
  assert.match(syncQuery,/ORDER BY completed_at DESC/);
});

test("failed source checks retry after a short cooldown", async () => {
  let fetchCalled = false;
  const scheduledAt = Date.parse("2026-12-06T12:00:00Z");
  const db = {prepare() { return {bind() { return {async first() {
    return {status:"error",completedAt:new Date(scheduledAt-5*60*1000).toISOString()};
  }}; }}; }};
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => { fetchCalled=true; throw new Error("Should remain in cooldown"); };
  try {
    const result = await syncPlayerAvailability({AVAILABILITY_DB:db,PROPLINE_API_KEY:"test"},scheduledAt);
    assert.ok(result.leagues.every(item=>item.reason==="retry_backoff"));
    assert.equal(fetchCalled,false);
  } finally { globalThis.fetch=previousFetch; }
});

test("automatic sync requires the existing D1 binding and makes no provider request without it", async () => {
  let fetchCalled = false;
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => { fetchCalled = true; throw new Error("Unexpected fetch"); };
  try {
    const result = await syncPlayerAvailability({PROPLINE_API_KEY:"test"},Date.parse("2026-12-06T12:00:00Z"));
    assert.equal(result.configured,false);
    assert.equal(result.sourceConfigured,true);
    assert.equal(result.reason,"missing_d1_binding");
    assert.equal(fetchCalled,false);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("publishes a verified NBA report before D1 archives, even when D1 write quota is exhausted", async context => {
  const kv = new Map(), calls = [];
  const db = {
    prepare() { return {bind() { return {
      async first() { return null; },
      async run() { throw new Error("D1 free daily row write limit"); }
    }; }}; },
    async batch() {
      assert.equal(kv.size,1,"publish the live snapshot before attempting archival");
      throw new Error("D1 free daily row write limit");
    }
  };
  const env = {AVAILABILITY_DB:db,PROPLINE_API_KEY:"test",PRIZEPICKS_BOARD:{
    async put(key,value) { kv.set(key,JSON.parse(value)); },
    async get(key) { return kv.get(key) ?? null; }
  }};
  const oldFetch = globalThis.fetch;
  context.after(() => { globalThis.fetch = oldFetch; });
  globalThis.fetch = async input => {
    calls.push(input);
    return new Response(JSON.stringify({count:1,players:[{
      player_name:"Example Player",player_id:"id-1",team_abbr:"ATL",status:"Out",status_code:"out"
    }]}));
  };
  const now = Math.floor(Date.now()/900000)*900000;
  const sync = await syncPlayerAvailability(env,now);
  assert.equal(sync.status,"error","D1 archival failure remains observable");
  assert.equal(calls.length,Object.keys(PROPLINE_SPORTS).length,"no additional upstream polls");
  assert.equal(kv.size,1,"all sports use a single write per poll");
  const request = new Request("https://lppe-api.lord-joseph.workers.dev/api/availability?league=nba");
  const response = await handleAvailabilityRequest(request,env);
  const data = await response.json();
  assert.equal(response.status,200);
  assert.equal(data.snapshotSource,"scheduled_provider");
  assert.equal(data.syncRuns[0].status,"ok");
  assert.equal(data.records[0].statusCategory,"out");
  assert.equal(data.records.length,1);
});

test("latest failed provider attempt supersedes a fresh older snapshot; expired snapshots are not used", async () => {
  const interval = 900000;
  const now = Math.floor(Date.now()/interval)*interval;
  const slot = (offset,report) => [
    "availability/live/v1/"+((now+offset*interval)/interval),
    {observedAt:new Date(now+offset*interval).toISOString(),reports:{nba:report}}
  ];
  const kv = new Map([
    slot(-1,{status:"ok",records:[{leagueKey:"nba",statusCategory:"out"}]}),
    slot(0,{status:"error",error:"private provider error"})
  ]);
  const env = {PROPLINE_API_KEY:"test",PRIZEPICKS_BOARD:{
    async get(key) { return kv.get(key) ?? null; }
  }};
  const request = new Request("https://lppe-api.lord-joseph.workers.dev/api/availability?league=nba");
  const response = await handleAvailabilityRequest(request,env);
  const data = await response.json();
  assert.equal(data.syncRuns[0].status,"error");
  assert.equal(data.records.length,0);
  assert.doesNotMatch(JSON.stringify(data),/private provider error/);
  kv.clear();
  kv.set(...slot(-4,{status:"ok",records:[]}));
  assert.equal((await handleAvailabilityRequest(request,env)).status,503);
});

test("historical and filtered views remain on D1", async () => {
  let queries = 0;
  const env = {
    PROPLINE_API_KEY:"test",
    PRIZEPICKS_BOARD:{async get(){throw new Error("Archive requests do not use KV");}},
    AVAILABILITY_DB:{prepare(){queries++;const query={bind(){return query;},async all(){return {results:[]};}};return query;}}
  };
  for(const path of ["/api/availability/history?league=nba&athlete_id=test",
    "/api/availability/export.csv?league=nba","/api/availability?league=nba&status=out"]){
    assert.equal((await handleAvailabilityRequest(new Request("https://lppe-api.lord-joseph.workers.dev"+path),env)).status,200);
  }
  assert.equal(queries,4);
});
