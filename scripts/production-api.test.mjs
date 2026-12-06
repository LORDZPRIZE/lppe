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

function databaseFor(testContext) {
  const sqlite = new DatabaseSync(":memory:");
  testContext.after(() => sqlite.close());
  sqlite.exec(readFileSync(new URL("../migrations/0001_universal_player_availability.sql", import.meta.url), "utf8"));
  function prepare(sql, params = []) {
    return {
      bind: (...values) => prepare(sql, values),
      first: async () => sqlite.prepare(sql).get(...params) ?? null,
      all: async () => ({results:sqlite.prepare(sql).all(...params)}),
      run: async () => sqlite.prepare(sql).run(...params)
    };
  }
  return {
    prepare,
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = await Promise.all(statements.map(statement => statement.run()));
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

test("Availability cursor reads past the legacy cap without dropping tied names or IDs across leagues", async context => {
  const db = databaseFor(context);
  const time = new Date(scheduledAt).toISOString();
  const players = Array.from({length:1033},(_,index) => ({
    league: index < 1018 ? "nba" : "nfl",
    id: String(index % 1018),
    status: index % 2 ? "out" : "questionable"
  }));
  await db.prepare(`
    INSERT INTO player_availability_current (
      league_key, sport, league, athlete_id, athlete, team, status, status_category,
      source_url, observed_at, last_seen_slot
    )
    SELECT json_extract(value,'$.league'), 'example', json_extract(value,'$.league'),
      json_extract(value,'$.id'), 'Shared Name', 'Team', 'Example', json_extract(value,'$.status'), '', ?, ?
    FROM json_each(?)
  `).bind(time,time,JSON.stringify(players)).run();
  const env = {AVAILABILITY_DB:db};
  const legacy = await (await request("/api/availability",env)).json();
  assert.equal(legacy.records.length,1000);
  assert.equal(legacy.truncated,true);
  assert.equal(legacy.nextCursor,undefined);
  assert.equal((await request("/api/availability?cursor=invalid",env)).status,400);

  for (const filters of [{}, {league:"nba",status:"out"}]) {
    const expected = players.filter(row => !filters.league || row.league === filters.league && row.status === filters.status);
    const seen = [];
    const sizes = [];
    let cursor = "";
    do {
      assert.ok(sizes.length < 5,"The cursor must advance");
      const query = new URLSearchParams({...filters,cursor});
      const response = await request("/api/availability?" + query,env);
      assert.equal(response.status,200);
      const page = await response.json();
      cursor = page.nextCursor;
      sizes.push(page.records.length);
      assert.equal(page.truncated,Boolean(cursor));
      seen.push(...page.records.map(record => record.leagueKey + "/" + record.athleteId));
    } while (cursor);
    assert.equal(seen.length,expected.length);
    assert.equal(sizes[0],300);
    assert.deepEqual(new Set(seen),new Set(expected.map(row => row.league + "/" + row.id)));
  }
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
