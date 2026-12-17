import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {test} from "node:test";
import worker from "../worker/lppe-api.js";
import {parseCSVRows, PROPLINE_SPORTS, syncPlayerAvailability} from "../worker/player-availability.js";

const origin = "https://lppe.pages.dev";
const scheduledAt = Date.parse("2026-12-06T18:00:00Z");
const request = (path, env = {}, options) =>
  worker.fetch(new Request("https://lppe-api.test" + path, options), env);

function databaseFor(testContext, {beforeWrite = () => {}} = {}) {
  const sqlite = new DatabaseSync(":memory:");
  testContext.after(() => sqlite.close());
  sqlite.exec(readFileSync(new URL("../migrations/0001_universal_player_availability.sql", import.meta.url), "utf8"));
  function prepare(sql, params = []) {
    return {
      bind: (...values) => prepare(sql, values),
      first: async () => sqlite.prepare(sql).get(...params) ?? null,
      all: async () => ({results:sqlite.prepare(sql).all(...params)}),
      run: () => { beforeWrite(sql,params); return sqlite.prepare(sql).run(...params); }
    };
  }
  return {
    prepare,
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map(statement => statement.run());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    }
  };
}

test("Worker health reports release metadata with JSON and frontend CORS headers", async () => {
  const response = await request("/health", {LPPE_VERSION:{id:"test-revision",tag:"test-release"}});
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^application\/json\b/);
  assert.equal(response.headers.get("access-control-allow-origin"), origin);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const payload = await response.json();
  assert.equal(payload.app, "LPPE");
  assert.equal(payload.status, "online");
  assert.equal(payload.revision, "test-revision");
  assert.equal(payload.tag, "test-release");
  assert.equal(payload.paperHistoryConfigured,false);
  const bound=await request("/health",{PRIZEPICKS_HISTORY_DB:{prepare(){throw Error("health must not issue a D1 query")}}});
  assert.equal((await bound.json()).paperHistoryConfigured,true);
  const preflight = await request("/api/availability", {}, {method:"OPTIONS"});
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
});

test("Availability handles unknown routes, invalid filters, and D1 outages", async context => {
  const db = databaseFor(context);
  const env = {AVAILABILITY_DB:db};
  assert.equal((await request("/api/availability/nonexistent", env)).status, 404);
  assert.equal((await request("/api/availability", env, {method:"POST"})).status, 405);
  assert.equal((await request("/api/availability?league=constructor", env)).status, 400);
  assert.equal((await request("/api/availability/history?league=nfl&athlete_id=%20", env)).status, 400);
  const missing = await request("/api/availability");
  assert.equal(missing.status, 503);
  assert.deepEqual(await missing.json(), {configured:false,reason:"missing_d1_binding"});
  const empty = await (await request("/api/availability", env)).json();
  assert.equal(empty.configured, true);
  assert.equal(empty.sourceConfigured, false);
  assert.deepEqual(empty.records, []);
  const broken = await request("/api/availability", {AVAILABILITY_DB:{
    prepare() { throw new Error("Internal database diagnostic"); }
  }});
  assert.equal(broken.status, 503);
  assert.deepEqual(await broken.json(), {configured:true,reason:"availability_storage_unavailable"});
});

test("Availability sync, filtered reads, exports, history, and recovery work against the SQL migration", async context => {
  const env = {AVAILABILITY_DB:databaseFor(context), PROPLINE_API_KEY:"test-only"};
  const player = {player_name:"Smith, Jr.", espn_athlete_id:1234, team_abbr:"KC", status:"Out",
    status_code:"not_mapped", detail:"=ABC"};
  const unknown = {player_name:"Second Player", player_id:"nfl-2", status:"Unavailable"};
  let nflReport = Response.json({count:2,players:[player,unknown]});
  const calls = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.headers["X-API-Key"], "test-only");
    assert.equal(new URL(url).hostname, "api.prop-line.com");
    calls.push(url);
    return url.endsWith("/football_nfl/injuries") ? nflReport.clone() : Response.json({count:0,players:[]});
  });

  const initial = await syncPlayerAvailability(env, scheduledAt);
  assert.equal(initial.status, "ok");
  assert.equal(initial.recordCount, 2);
  assert.equal(calls.length, Object.keys(PROPLINE_SPORTS).length);
  const all = await (await request("/api/availability?league=nfl", env)).json();
  assert.equal(all.sourceConfigured, true);
  assert.equal(all.truncated, false);
  assert.deepEqual(all.configuredLeagues, Object.keys(PROPLINE_SPORTS));
  assert.equal(all.records.find(row => row.athleteId === "nfl-2").statusCategory, "unknown");
  const filtered = await (await request("/api/availability?league=nfl&status=out", env)).json();
  assert.equal(filtered.records.length, 1);
  const [record] = filtered.records;
  assert.equal(record.athleteId, "1234");
  assert.equal(record.observedAt, new Date(scheduledAt).toISOString());
  assert.match(record.sourceAttribution, /^PropLine API/);
  assert.equal(record.sourceLicense, undefined);
  const exportResponse = await request("/api/availability/export.csv?league=nfl&status=out", env);
  assert.equal(exportResponse.status, 200);
  assert.match(exportResponse.headers.get("content-disposition"), /attachment/);
  const exported = parseCSVRows(await exportResponse.text());
  assert.equal(exported.length, 1);
  assert.equal(exported[0].athlete, player.player_name);
  assert.equal(exported[0].details, "'=ABC");
  assert.equal(exported[0].sourceattribution, record.sourceAttribution);

  const invalidReports = [
    new Response(null, {status:503}),
    Response.json({count:2,players:[player,player]}),
    Response.json({count:"",players:[]}),
    new Response("invalid JSON")
  ];
  for (const [index, report] of invalidReports.entries()) {
    nflReport = report;
    const retryAt = scheduledAt + (index + 1) * 15 * 60_000;
    const failed = await syncPlayerAvailability(env, retryAt);
    assert.equal(failed.leagues.find(league => league.leagueKey === "nfl").status, "error");
    const saved = await (await request("/api/availability?league=nfl", env)).json();
    assert.equal(saved.records.length, 2);
    const latest = saved.syncRuns.find(run => run.leagueKey === "nfl");
    assert.equal(latest.status, "error");
    assert.equal(latest.completedAt, new Date(retryAt).toISOString());
  }

  nflReport = Response.json({count:1,players:[{...player,status:"Questionable",status_code:"questionable"}]});
  const recovered = await syncPlayerAvailability(env, scheduledAt + 75 * 60_000);
  assert.equal(recovered.leagues.find(league => league.leagueKey === "nfl").status, "ok");
  const current = await (await request("/api/availability?league=nfl", env)).json();
  assert.deepEqual(current.records.map(row => [row.athleteId,row.statusCategory]), [["1234","questionable"]]);
  const history = await (await request("/api/availability/history?league=nfl&athlete_id=1234", env)).json();
  assert.deepEqual(history.history.map(row => row.statusCategory), ["questionable","out"]);
  assert.equal(new Set(history.history.map(row => row.snapshotHour)).size, 2);
});

test("availability writes preserve the previous league report if a batch fails mid-sync", async context => {
  let fail = false;
  const db = databaseFor(context,{beforeWrite(sql,params) {
    if (fail && sql.startsWith("INSERT INTO availability_sync_runs") &&
        params[1] === "nfl" && params[5] === "ok") throw new Error("Fixture write failure");
  }});
  const env = {AVAILABILITY_DB:db,PROPLINE_API_KEY:"fixture"};
  const player = {player_name:"Fixture Player",player_id:"fixture-nfl",team_abbr:"KC",status:"Out"};
  let report = player;
  context.mock.method(globalThis,"fetch",async url => url.endsWith("/football_nfl/injuries") ?
    Response.json({count:1,players:[report]}) : Response.json({count:0,players:[]}));
  await syncPlayerAvailability(env,scheduledAt);
  fail = true;
  report = {...player,status:"Questionable"};
  const next=scheduledAt+60*60000;
  const failed=await syncPlayerAvailability(env,next);
  assert.equal(failed.leagues.find(row=>row.leagueKey==="nfl").status,"error");
  const current=async ()=>(await request("/api/availability?league=nfl",env)).json();
  const history=async ()=>(await request("/api/availability/history?league=nfl&athlete_id=fixture-nfl",env)).json();
  assert.equal((await current()).records[0].status,"Out");
  assert.deepEqual((await history()).history.map(row=>row.status),["Out"]);

  fail = false;
  await syncPlayerAvailability(env,next+15*60000);
  assert.equal((await current()).records[0].status,"Questionable");
  assert.deepEqual((await history()).history.map(row=>row.status),["Questionable","Out"]);
  report = {...player,status:"Probable"};
  await syncPlayerAvailability(env,next+30*60000);
  assert.equal((await current()).records[0].status,"Probable");
  assert.deepEqual((await history()).history.map(row=>row.status),["Questionable","Out"]);
  report = {...player,status:"Out"};
  await syncPlayerAvailability(env,next+20*60000);
  assert.equal((await current()).records[0].status,"Probable");
  assert.deepEqual((await history()).history.map(row=>row.status),["Questionable","Out"]);
});

test("Sportsbook HTTP cache expires with its underlying snapshot and tolerates cache write errors", async context => {
  const originalCaches = globalThis.caches;
  context.after(() => { globalThis.caches = originalCaches; });
  const snapshot = {connected:true,lines:[],observedAt:Date.now()-14*60000};
  let cachedKey, cachedResponse;
  globalThis.caches = {default:{
    match: async () => undefined,
    put: async (key, response) => {
      cachedKey = key;
      cachedResponse = response;
      throw new Error("Cache unavailable");
    }
  }};
  const kv = {get: async () => snapshot};
  const response = await request("/api/lines", {PRIZEPICKS_BOARD:kv});
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), snapshot);
  assert.equal(new URL(cachedKey.url).searchParams.get("schema"), "3");
  assert.match(cachedResponse.headers.get("cache-control"), /^public, max-age=(59|60)$/);
});

test("DFS status distinguishes absent feeds from configured feeds awaiting their first sync", async () => {
  const disconnected = {sport:"NBA",kind:"injuries",status:"not_configured",checkedAt:"2026-12-09T00:00:00Z"};
  const oldResult = {sport:"NBA",kind:"results",status:"saved",checkedAt:"2026-12-09T00:00:00Z"};
  const archive = {get: async key => ({
    "dfs/status/injuries/NBA": disconnected,
    "dfs/status/results/NBA": oldResult
  })[key]};
  const inspect = async env => (await request("/api/dfs/status", {DFS_ARCHIVE:archive,...env})).json();

  const idle = await inspect({});
  assert.deepEqual(idle.feeds, {injuries:false,results:false});
  assert.equal(idle.configured, true);
  assert.equal(idle.statuses.length, 18);
  assert.ok(idle.statuses.every(row => row.status === "not_configured"));

  const connected = await inspect({DFS_INJURY_URL:"https://provider.example/injuries",DFS_RESULTS_URL:"https://provider.example/results"});
  assert.deepEqual(connected.feeds, {injuries:true,results:true});
  assert.deepEqual(connected.statuses.find(row => row.sport === "NBA" && row.kind === "injuries"),
    {sport:"NBA",kind:"injuries",status:"not_checked"});
  assert.deepEqual(connected.statuses.find(row => row.sport === "NBA" && row.kind === "results"),oldResult);
  assert.equal(connected.statuses.find(row => row.sport === "NFL" && row.kind === "results").status,"not_checked");
});
