import test from "node:test";
import assert from "node:assert/strict";
import {parseSport,flatten,combinedFeed} from "./free-board.js";
import {publishPicks} from "./prop-research-feed.js";
import {freeBoardDue,PrizePicksRefresh} from "./lppe-api.js";
import {syncPlayerAvailability} from "./player-availability.js";
import {DatabaseSync} from "node:sqlite";

const now=Date.parse("2026-12-12T16:45Z"),iso=t=>new Date(now+t).toISOString();
test("At most 23 UTC-day free polls and 768 injury calls stay under 1000 even on DST changes",()=>{
  for(const date of ["2026-03-08","2026-11-01","2026-12-12"]) {
    const count=Array.from({length:96},(_,i)=>Date.parse(date)+i*900000).filter(freeBoardDue).length;
    assert.equal(count,date==="2026-03-08"?23:date==="2026-11-01"?19:21);
    assert.ok(count*8+768<1000);
  }
});
test("Pacific board begins 05:45 year-round, then preserves 21 regular slots and afternoon cadence",()=>{
  const expected=["05:45","06:15","06:45","07:45","08:45","09:45","10:45","11:45",
    "12:45","13:15","13:45","14:15","14:45","15:15","15:45","16:15","16:45","17:15","17:45","18:15","18:45"];
  const formatter=new Intl.DateTimeFormat("en-GB",{timeZone:"America/Los_Angeles",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  for(const localMidnight of ["2026-12-16T08:00Z","2026-07-16T07:00Z"]) {
    const slots=Array.from({length:96},(_,i)=>Date.parse(localMidnight)+i*900000);
    assert.deepEqual(slots.filter(freeBoardDue).map(t=>formatter.format(t)),expected);
  }
});
test("NHL verified board sides are research only and synthetic DFS odds are never quotes",async()=>{
  const over={description:"Example",point:2.5,name:"Over",price:100,dfs_odds_type:"standard"};
  const market={key:"player_shots_on_goal",last_update:iso(-20000),outcomes:[over,{...over,name:"Under",restricted:true}]};
  const game={id:"1",sport_key:"hockey_nhl",commence_time:iso(3600000),bookmakers:[{key:"prizepicks",markets:[market,{...market,suspended:true},{...market,last_update:iso(-1900000)}]}]};
  const {lines,quotes}=parseSport([game,{...game,commence_time:iso(-1)}],"nhl",now);
  assert.equal(lines.length,1);
  assert.equal(quotes.length,0);
  const offers=flatten(lines,[],now);
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async()=>({checkedAt:iso(0),offers})}};
  const data=publishPicks(await combinedFeed(env,null,now),now);
  assert.deepEqual(data.unranked,["NHL"]);
  assert.equal(data.picks.length,0);
  assert.equal((await combinedFeed(env,null,now+1800000)).status,"stale");
});
test("exact side, identity, eligibility and expiry required",()=>{
  const row={league:"NBA",id:"x",observedAt:iso(0),line:1.5,eventStart:iso(3600000),sides:[{side:"less",tier:"standard"}]};
  const assessment={...row,marketScore:{less:.61},decisions:[{side:"less",tier:"standard",status:"eligible",expiresAt:now+60000}]};
  assert.equal(flatten([row],[assessment],now)[0].score,.61);
  assert.equal(flatten([row],[{...assessment,line:2.5}],now)[0].score,undefined);
  assert.equal(flatten([row],[assessment],now+61000)[0].score,undefined);
});
test("SQLite unchanged hourly report only writes sync metadata, updates and removal persist",async t=>{
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  const cols="sport,league_key,league,athlete_id TEXT,athlete,team_id,team,position,status,status_category,details,source_url,observed_at";
  db.exec(`CREATE TABLE availability_sync_runs(snapshot_hour,league_key,league,label,source_url,status,record_count,error,completed_at,PRIMARY KEY(snapshot_hour,league_key));
    CREATE TABLE player_availability_current(${cols},last_seen_slot,is_current,PRIMARY KEY(league_key,athlete_id));
    CREATE TABLE player_availability_snapshots(${cols},snapshot_hour,PRIMARY KEY(snapshot_hour,league_key,athlete_id));`);
  const adapter={prepare:sql=>({bind:(...args)=>({first:()=>db.prepare(sql).get(...args),run:()=>db.prepare(sql).run(...args)})}),
    batch:stmts=>stmts.map(stmt=>stmt.run())};
  let players=[{player_name:"Sample",player_id:"x",team_abbr:"KC",status:"Out",status_code:"out"}];
  t.mock.method(globalThis,"fetch",async()=>Response.json({count:players.length,players}));
  async function poll(h){
    const out=await syncPlayerAvailability({AVAILABILITY_DB:adapter,PROPLINE_API_KEY:"fixture"},now+h*3600000);
    assert.equal(out.status,"ok",JSON.stringify(out.leagues[0]));
    return db.prepare("select total_changes() as n").get().n;
  }
  const first=await poll(0);
  assert.equal((await poll(1))-first,8);
  players[0].status="Questionable";
  await poll(2);
  assert.equal(db.prepare("select count(*) n from player_availability_snapshots").get().n,16);
  players=[];
  await poll(3);
  assert.equal(db.prepare("select sum(is_current) n from player_availability_current").get().n,0);
});

test("total transport failure recovery is bounded and accepts nested events",async t=>{
  t.mock.method(Date,"now",()=>now+120000);
  const storage=new Map([["researchSlot",now]]);
  storage.put=storage.set;storage.transaction=fn=>fn(storage);
  let saved;
  const fetch=t.mock.method(globalThis,"fetch",async(url,options)=>{
    if(options.redirect!=="manual" || typeof url!=="string") throw new Error("unexpected request");
    return Response.json({data:{events:[]}});
  });
  const coordinator=new PrizePicksRefresh({storage},{PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{put:(key,v)=>saved=JSON.parse(v)}});
  for(let n=0;n<3;n++) await coordinator.fetch(new Request("https://refresh.internal/retry-free-board",{method:"POST",body:String(now)}));
  assert.equal(fetch.mock.callCount(),9);
  assert.equal(saved.reports.nba,"no events");
});

test("retained clearance is revoked on a same-game same-name athlete ID conflict",async()=>{
  const {recheckRetainedAvailability}=await import("./free-board.js");
  const row={sport:"basketball_nba",league:"NBA",eventId:"777",playerId:"42",player:"Fixture Player",
    score:.61,confirmedUntil:now+60000,expiresAt:now+60000,clearance:"Confirmed starter",clearanceEvidenceAt:now-1000};
  const check=async patch=>{
    const record={athlete:row.player,athleteId:43,eventId:777,status:"Available",statusCategory:"available",...patch};
    const snapshot={observedAt:iso(0),reports:{nba:{status:"ok",records:[record]}}};
    const [offer]=await recheckRetainedAvailability({PRIZEPICKS_BOARD:{get:async()=>snapshot}},[row],now);
    return offer;
  };
  for(const patch of [{eventId:"other"},{eventId:null},{athleteId:42},{athleteId:null}])
    assert.equal((await check(patch)).score,.61);
  const blocked=await check({});
  assert.deepEqual(blocked.blockers,["player_id_conflict"]);
  for(const key of ["score","confirmedUntil","expiresAt","clearance","clearanceEvidenceAt"])assert.equal(blocked[key],undefined);
});

test("empty scheduled board retains the last nonempty evidence receipt without rereading the tracker",async()=>{
  const {track}=await import("./pick-tracker.js");
  const scope="scheduled_supplemental_exact_two_book_standard_sides";
  const previous={boardCheckedAt:iso(-60000),comparison:{scope,status:"compared",beforeAt:now-120000,afterAt:now-60000,baseline:3,current:3,same:3}};
  const empty={checkedAt:iso(-1000),evidenceMeasuredAt:now-500,offers:[],reports:{},
    evidenceComparison:{scope,status:"compared",beforeAt:now-10000,afterAt:now-500,baseline:0,current:0,same:0}};
  const data=new Map([["prop-tracker/v1",{rows:[],lastScheduledEvidenceComparison:previous,lastNonemptyScheduledEvidenceComparison:previous}]]);
  let trackerReads=0;
  const kv={get:async k=>{if(k==="prop-tracker/v1")trackerReads++;return data.get(k);},put:async(k,v)=>data.set(k,JSON.parse(v))};
  empty.results=await track(kv,empty,()=>assert.fail("unexpected provider call"),now,false);
  assert.deepEqual(data.get("prop-tracker/v1").lastNonemptyScheduledEvidenceComparison,previous);
  assert.deepEqual(empty.lastNonemptyScheduledEvidenceComparison,previous);
  // The complete scheduled snapshot is routinely served without reopening the large tracker.
  data.set("free-board/v1",empty);
  trackerReads=0;
  const result=await combinedFeed({PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:kv},null,now);
  assert.equal(trackerReads,0);
  assert.deepEqual(result.lastNonemptyScheduledEvidenceComparison,previous);
  assert.deepEqual(result.lastScheduledEvidenceComparison.comparison,empty.evidenceComparison);
  assert.equal(result.scheduledEvidence.comparison.status,"current_supplemental");
  assert.equal(result.offers.length,0);
});
