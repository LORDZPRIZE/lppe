import {test} from "node:test";
import assert from "node:assert/strict";
import {dataHealth} from "./data-health.js";
import {oddsObservation,providerObservation} from "./provider-coverage.js";
import worker from "./lppe-api.js";
import {paperForecastRows} from "./paper-history-d1.js";
const now=Date.parse("2026-12-17T16:00Z"),iso=n=>new Date(now+n).toISOString();
test("operations telemetry distinguishes stale, missing and failed sports without provider or raw-history access",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("network unavailable in cache-only health"));
 const mk=(sport,delta,status)=>({sport,kind:"odds",checkedAt:iso(delta),status});
 const failure=mk("hockey_nhl",-1000,"request failed");
 const current=mk("basketball_nba",-1000,"current");
 const archive={coverageLedger:{
   "basketball_nba:odds":{latest:current,lastSuccessful:current},
   "hockey_nhl:odds":{latest:failure,lastSuccessful:mk("hockey_nhl",-3600000,"current")},
   "golf:odds":{latest:mk("golf",1,"current")},
 },rows:[{private:"not exported"}]};
 const keys=[];
 const env={PRIZEPICKS_BOARD:{async get(k){keys.push(k);return k==="free-board/v1"?{checkedAt:iso(-1000),quota:{freeHeadroom:true}}:archive}},
 PRIZEPICKS_HISTORY_DB:{prepare(sql){assert.match(sql,/^SELECT EXISTS/);return {first:async()=>({forecasts:1,settlements:0})}}}};
 const result=await dataHealth(env,["basketball_nba","hockey_nhl","football_nfl"],now);
 assert.deepEqual(keys,["free-board/v1","prop-tracker/v1","target-checks/v1","free-board/last-failure-v1"]);
 assert.deepEqual(result.sports.map(x=>[x.sport,x.status,x.freshness]),[["basketball_nba","checked","recent"],["football_nfl","not_observed","unknown"],["hockey_nhl","failed","stale"]]);
 assert.equal(result.quota.freeHeadroom,"headroom_confirmed");
 assert.equal(result.history.status,"populated");
 assert.doesNotMatch(JSON.stringify(result),/not exported/);
});
test("missing and failed storage never imply fresh sport coverage or available quota",async()=>{
 let r=await dataHealth({},["golf"],now);assert.equal(r.cache.status,"not_configured");assert.equal(r.history.status,"not_configured");
 r=await dataHealth({PRIZEPICKS_BOARD:{get(){throw Error("secret-error")}},PRIZEPICKS_HISTORY_DB:{prepare(){throw Error("secret-error")}}},["golf"],now);
 assert.equal(r.cache.status,"degraded");assert.equal(r.sports[0].freshness,"unknown");assert.equal(r.quota.freeHeadroom,"unknown");assert.equal(r.history.status,"unavailable");
 assert.doesNotMatch(JSON.stringify(r),/secret-error/);
});
test("aggregate deduplication does not let stale duplicate evidence suppress recent evidence",()=>{
 const o={sport:"golf",eventId:"fixture",player:"Fixture",market:"Test",period:"Full game",tier:"standard",line:1,side:"MORE"};
 const a={...o,quoteExpiry:now-1,consensus:{n:3}},b={...o,quoteExpiry:now+1,consensus:{n:1}};
 for(const rows of [[a,b],[b,a]]){const result=oddsObservation("golf",rows,"current",now);assert.equal(result.sides,1);assert.equal(result.priced,1);assert.equal(result.multiBook,0);}
});
test("partial malformed provider inventory is unavailable rather than presented as complete",()=>{
 const r=providerObservation("golf",{sport_key:"golf",events:1,bookmakers:[{key:"prizepicks",props:[{market:"valid",events:1,markets:1},null]}]},now);
 assert.equal(r.status,"unavailable");
});
test("malformed historical cache rows do not block valid batches or fabricate history",()=>{
 assert.deepEqual(paperForecastRows({topTenByTier:{standard:{},goblin:[null],demon:[null]}},now),[]);
});

test("public health route is cache-only and represents expected core and exploratory sports",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected network"));
 const response=await worker.fetch(new Request("https://fixture.example/api/data-health"),{});
 assert.equal(response.status,200);
 assert.match(response.headers.get("cache-control"),/no-store/);
 const body=await response.json();
 assert.equal(body.source,"cache_only");
 assert.ok(body.sports.some(s=>s.sport==="football_nfl"));
 assert.ok(body.sports.some(s=>s.sport==="golf"));
 assert.ok(body.sports.every(s=>s.status==="not_observed"));
});
test("new cache observation wins without erasing prior success after failure",async()=>{
 const row={sport:"golf",kind:"provider_inventory",checkedAt:iso(-1000),status:"unavailable"};
 const old={...row,checkedAt:iso(-3000),status:"no_events_reported"};
 const r=await dataHealth({PRIZEPICKS_BOARD:{get:async key=>key==="free-board/v1"?{checkedAt:iso(-1000),coverageChecks:[row]}:{coverageLedger:{"golf:provider_inventory":{latest:old,lastSuccessful:old}}}}},["golf"],now);
 assert.equal(r.sports[0].status,"failed");assert.equal(r.sports[0].lastSuccessfulAt,old.checkedAt);
});

test("provider health preserves last actual supplement attempt and distinguishes inventory from odds",async t=>{
  t.mock.method(globalThis,"fetch",()=>assert.fail("cache-only"));
  const golf={sport:"golf",kind:"provider_inventory",status:"no_events_reported",checkedAt:iso(-1000)};
  const nba={sport:"basketball_nba",kind:"odds",status:"current",checkedAt:iso(-60000)};
  const data=await dataHealth({PROPLINE_API_KEY:"secret",SPORTSGAMEODDS_API_KEY:"secret",
    PRIZEPICKS_BOARD:{get:async k=>k==="free-board/v1"?{checkedAt:iso(-1000),historyStats:{sportsGameOdds:{status:"idle"}},
      lastSportsGameOdds:{checkedAt:iso(-60000),status:"matched",league:"nba",exactPairs:18,private:"secret"}}:
      k==="prop-tracker/v1"?{coverageLedger:{"golf:provider_inventory":{latest:golf,lastSuccessful:golf},
        "basketball_nba:odds":{latest:nba,lastSuccessful:nba}}}:null}},["golf","basketball_nba"],now);
  assert.equal(data.providers.propLine.lastSuccessfulOddsCheckAt,iso(-60000));
  assert.equal(data.providers.sportsGameOdds.status,"matched");
  assert.equal(data.providers.sportsGameOdds.exactPairs,18);
  assert.equal(data.sports.find(s=>s.sport==="golf").kind,"provider_inventory");
  assert.doesNotMatch(JSON.stringify(data),/secret/);
});

test("inventory does not hide a failed odds check or make it fresh; retain older successful observations across sources",async()=>{
 const sport="soccer_epl";
 const old={sport,kind:"odds",checkedAt:iso(-3600000),status:"current"};
 const failed={...old,checkedAt:iso(-2000),status:"unavailable"};
 const inventory={sport,kind:"provider_inventory",checkedAt:iso(-1000),status:"prizepicks_markets_reported"};
 const data=await dataHealth({PRIZEPICKS_BOARD:{get:async k=>k==="free-board/v1"?{coverageChecks:[inventory]}:
 k==="prop-tracker/v1"?{coverageLedger:{[sport+":odds"]:{latest:failed}}}:
 {ledger:{[sport+":odds"]:{latest:old,lastSuccessful:old}}}}},[sport],now);
 const row=data.sports[0];
 assert.equal(row.kind,"odds");
 assert.equal(row.status,"failed");
 assert.equal(row.freshness,"stale");
 assert.equal(row.odds.lastSuccessfulAt,old.checkedAt);
 assert.equal(row.inventory.providerResult,"prizepicks_markets_reported");
 assert.equal(row.inventory.freshness,"recent");
 assert.equal(data.providers.propLine.lastSuccessfulOddsCheckAt,old.checkedAt);
});

test("failed sport collectors expose bounded stages without leaking messages or triggering retries",async t=>{
 const {collectFreeBoard}=await import("./free-board.js");
 t.mock.method(Date,"now",()=>now);
 t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider fetch"));
 const kv=new Map(),storage=new Map(),attempts=[];
 kv.put=(k,s)=>kv.set(k,JSON.parse(s));storage.put=storage.set;
 const env={PRIZEPICKS_BOARD:kv};
 await collectFreeBoard(env,now,async()=>({}),storage,null,{collectSport:async({league})=>{
   attempts.push(league);
   if(league==="nhl")throw new TypeError("secret-url");
   if(league==="nba")return {offers:[{sport:"wrong"}],candidates:[]};
   return {offers:[],candidates:[],report:"no events",headroom:true};
 }});
 assert.equal(attempts.length,9);
 const read=async()=> (await dataHealth(env,[],now)).sports;
 const rows=await read();
 assert.deepEqual(rows.find(r=>r.sport==="hockey_nhl").odds.collectorFailure,{stage:"remote",kind:"type"});
 assert.deepEqual(rows.find(r=>r.sport==="basketball_nba").odds.collectorFailure,{stage:"merge",kind:"type"});
 assert.equal(rows.find(r=>r.sport==="football_nfl").odds.collectorFailure,undefined);
 assert.doesNotMatch(JSON.stringify([...kv]),/secret-url/);
});
test("health rejects untrusted collector details and clears failures on a later success",async()=>{
 const row={sport:"hockey_nhl",kind:"odds",checkedAt:iso(-1000),status:"collector failed",
   collectorFailure:{stage:"remote",kind:"other",payload:"secret-url"}};
 const board={coverageChecks:[row]};
 const read=async()=> (await dataHealth({PRIZEPICKS_BOARD:new Map([["free-board/v1",board]])},[],now)).sports[0].odds;
 assert.deepEqual((await read()).collectorFailure,{stage:"remote",kind:"other"});
 for(const kind of ["resource_limit","storage_limit"]){
  row.collectorFailure.kind=kind;
  assert.deepEqual((await read()).collectorFailure,{stage:"remote",kind});
 }
 row.collectorFailure.stage="secret-url";
 assert.equal((await read()).collectorFailure,undefined);
 row.collectorFailure.stage="remote";
 board.coverageChecks.push({...row,checkedAt:iso(0),status:"current"});
 assert.equal((await read()).collectorFailure,undefined);
});


test("full writer survives post-checkpoint cooldown read failures and propagates a later pause",async t=>{
 const {collectFreeBoard}=await import("./free-board.js");
 t.mock.method(Date,"now",()=>now);
 t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider fetch"));
 const kv=new Map(),storage=new Map(),seen=[],writer={resumeAt:0};
 kv.put=(k,s)=>kv.set(k,JSON.parse(s));storage.put=storage.set;
 let reads=0;
 storage.get=k=>{
   if(k==="propLineResume"){
     reads++;
     if(kv.has("free-board/partial-v1"))throw Error("storage unavailable");
   }
   return Map.prototype.get.call(storage,k);
 };
 const collectSport=async({league,resumeAt})=>{
   seen.push([league,resumeAt]);
   const offers=league==="nba"?[{sport:"basketball_nba",observedAt:iso(-500),eventStart:iso(3600000),blockers:[]}]:[];
   return {offers,candidates:[],report:resumeAt>now?"cooldown":offers.length?"current":"no events",
     headroom:false,resumeAt:league==="mlb"?now+3600000:resumeAt};
 };
 await collectFreeBoard({PRIZEPICKS_BOARD:kv},now,async()=>({}),storage,null,{collectSport,writer});
 assert.ok(kv.has("free-board/partial-v1"));
 assert.equal(seen.length,9);
 assert.equal(reads,1);
 assert.equal(kv.get("free-board/v1").reports.nhl,"cooldown");
 assert.equal(seen.at(-1)[1],now+3600000);
 assert.equal(Map.prototype.get.call(storage,"propLineResume"),now+3600000);
});

test("a new scan must verify durable cooldown and cannot use an old in-memory clearance",async t=>{
 const {collectFreeBoard}=await import("./free-board.js");
 t.mock.method(Date,"now",()=>now);
 const kv=new Map(),storage=new Map();
 kv.put=(k,s)=>kv.set(k,JSON.parse(s));storage.put=storage.set;
 storage.get=k=>{if(k==="propLineResume")throw Error("unavailable")};
 let calls=0;
 await collectFreeBoard({PRIZEPICKS_BOARD:kv},now,async()=>({}),storage,null,{writer:{resumeAt:0},collectSport:async()=>{calls++}});
 assert.equal(calls,0);
 assert.equal(kv.get("free-board/v1").reports.nhl,"collector failed");
});

test("an interleaved pause reaches the next shard even if its durable write is pending",async t=>{
 const {collectFreeBoard}=await import("./free-board.js");
 t.mock.method(Date,"now",()=>now);
 const kv=new Map(),storage=new Map(),writer={resumeAt:0},calls=[];
 kv.put=(k,s)=>kv.set(k,JSON.parse(s));storage.put=storage.set;
 await collectFreeBoard({PRIZEPICKS_BOARD:kv},now,async()=>({}),storage,null,{writer,collectSport:async({resumeAt})=>{
   calls.push(resumeAt);
   writer.resumeAt=now+60000;
   return {offers:[],candidates:[],report:"cooldown",headroom:false,resumeAt};
 }});
 assert.deepEqual(calls,[0,...Array(8).fill(now+60000)]);
});

test("a fresh board does not re-date a previous tracker capture or last full grade",async()=>{
 const board={checkedAt:iso(-30000),slot:now-60000,version:4};
 const archive={gradingSummary:{archive:{at:now-1800000}},lastGradeRun:{at:now-3600000,lookup:"private-detail"}};
 const read=async()=> (await dataHealth({PRIZEPICKS_BOARD:{get:k=>k==="free-board/v1"?board:k==="prop-tracker/v1"?archive:null}},[],now)).tracking;
 assert.deepEqual(await read(),{boardKind:"full",trackerAt:iso(-1800000),gradeAt:iso(-3600000),trackerForBoard:false,gradeForBoard:false,lookup:null});
 archive.gradingSummary.archive.at=now-10000;
 archive.lastGradeRun={at:now-10000,lookup:"final"};
 assert.equal((await read()).gradeForBoard,null);
 archive.lastGradeRun.boardCheckedAt=archive.gradingSummary.boardCheckedAt=board.checkedAt;
 assert.deepEqual(await read(),{boardKind:"full",trackerAt:iso(-10000),gradeAt:iso(-10000),trackerForBoard:true,gradeForBoard:true,lookup:"final"});
 board.focus="hockey_nhl";
 assert.equal((await read()).gradeForBoard,null);
 archive.lastGradeRun.at=now+5000;
 archive.gradingSummary.archive.at=now+5000;
 const x=await read();
 assert.equal(x.gradeAt,null);
 assert.equal(x.lookup,null);
 assert.equal(x.trackerForBoard,null);
});

test("tracking links full and targeted publications separately without reassigning grades",async()=>{
 const {track}=await import("./pick-tracker.js");
 const kv=new Map();
 kv.put=(k,s)=>kv.set(k,JSON.parse(s));
 const run=async (offset,focus)=>{
   const snapshot={checkedAt:iso(offset-500),offers:[],version:4,focus};
   kv.set("free-board/v1",snapshot);
   await track(kv,snapshot,()=>assert.fail("no provider access"),now+offset,!focus);
   return (await dataHealth({PRIZEPICKS_BOARD:kv},[],now)).tracking;
 };
 const initial=await run(-5000,null);
 assert.equal(initial.gradeForBoard,true);
 assert.equal(initial.trackerForBoard,true);
 assert.equal(initial.lookup,"idle");
 const targeted=await run(-1000,"basketball_nba");
 assert.equal(targeted.gradeAt,initial.gradeAt);
 assert.equal(targeted.trackerForBoard,true);
 assert.equal(targeted.gradeForBoard,null);
 assert.equal(targeted.boardKind,"targeted");
});

test("a failed late review reservation cannot discard a full board or its grading run",async t=>{
 const {collectFreeBoard}=await import("./free-board.js");
 t.mock.method(Date,"now",()=>now);
 t.mock.method(globalThis,"fetch",()=>assert.fail("no additional provider request"));
 const kv=new Map(),storage=new Map(),calls=[];
 kv.put=(k,s)=>kv.set(k,JSON.parse(s));
 storage.put=(k,v)=>{
   if(k==="closeReview")throw Error("storage unavailable");
   storage.set(k,v);
 };
 const collectSport=async({league})=>{
   calls.push(league);
   const offers=league==="nba"?[{sport:"basketball_nba",league:"NBA",eventStart:iso(1800000),
     observedAt:iso(-1000),tier:"standard",books:2,reference:.56,blockers:["availability_unverified"],
     player:"Test Athlete",eventId:"game",playerId:"test",line:2.5,side:"MORE",period:"Full game",market:"Rebounds"}]:[];
   return {offers,candidates:[],report:offers.length?"current":"no events",headroom:true};
 };
 await collectFreeBoard({PRIZEPICKS_BOARD:kv},now,async()=>({}),storage,null,{collectSport,writer:{resumeAt:0}});
 const board=kv.get("free-board/v1");
 assert.equal(calls.length,9);
 assert.equal(board.offers.length,1);
 assert.equal(board.rotationCheck,"reservation_failed");
 assert.equal(board.historyStats.exploration,0);
 const health=await dataHealth({PRIZEPICKS_BOARD:kv},[],now);
 assert.equal(health.rotationCheck,"reservation_failed");
 assert.equal(health.tracking.gradeForBoard,true);
});

test("cache health and quota expire at the same 30 minute boundary as board delivery",async()=>{
 for(const age of [1799999,1800000,2400000]){
   const board={checkedAt:iso(-age),quota:{freeHeadroom:true}};
   const result=await dataHealth({PRIZEPICKS_BOARD:new Map([["free-board/v1",board]])},[],now);
   assert.equal(result.cache.freshness,age<1800000?"recent":"stale");
   assert.equal(result.quota.freeHeadroom,age<1800000?"headroom_confirmed":"unknown");
 }
});

test("failed full publication leaves a bounded receipt even when the coordinator resets",async t=>{
 const slot=Date.parse("2026-12-23T21:15:00Z");
 t.mock.method(Date,"now",()=>slot+5000);
 t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected external call"));
 for(const mode of ["reset","publish","tracking","success"]){
   const kv=new Map(),storage=new Map(),requests=[];
   storage.put=storage.set;
   kv.put=(k,s)=>{
     if(mode==="publish"&&k==="free-board/v1"||mode==="tracking"&&k==="prop-tracker/v1")
       throw Error("secret-storage-details");
     kv.set(k,JSON.parse(s));
   };
   const env={PRIZEPICKS_BOARD:kv,PROPLINE_API_KEY:"fixture",PRIZEPICKS_REFRESH:{getByName:()=>({fetch:async(url,init)=>{
     const path=new URL(url).pathname;
     requests.push(path);
     if(path==="/research"){
       if(mode==="reset")throw Error("Worker exceeded resource limits secret-token");
       return writer.fetch(new Request(url,init));
     }
     if(path==="/collect-sport")return Response.json({offers:[],candidates:[],report:"no events",headroom:false});
     return new Response(null,{status:204});
   }})}};
   const {PrizePicksRefresh}=await import("./lppe-api.js");
   const writer=new PrizePicksRefresh({storage},env);
   await worker.scheduled({scheduledTime:slot,cron:"*/15 * * * *"},env);
   const health=await dataHealth(env,[],slot+10000);
   assert.equal(requests.filter(p=>p==="/research").length,1);
   assert.equal(requests.filter(p=>p==="/collect-sport").length,mode==="reset"?0:9);
   if(mode==="success")assert.equal(health.lastFullFailure,null);
   else{
     assert.equal(health.lastFullFailure.stage,mode==="reset"?"coordinator":mode);
     assert.equal(health.lastFullFailure.kind,mode==="reset"?"resource_limit":"other");
     assert.equal(health.lastFullFailure.slot,new Date(slot).toISOString());
     assert.doesNotMatch(JSON.stringify(health),/secret/);
   }
   if(mode==="tracking")assert.equal(health.tracking.boardKind,"full");
 }
});

test("a malformed candidate cannot abort enrichment or grading for all nine sports",async t=>{
 const {collectFreeBoard}=await import("./free-board.js");
 t.mock.method(Date,"now",()=>now);
 t.mock.method(globalThis,"fetch",()=>assert.fail("no extra provider requests"));
 const kv=new Map(),storage=new Map(),seen=[];
 kv.put=(k,s)=>kv.set(k,JSON.parse(s));storage.put=storage.set;
 const line={id:"1",playerId:"42",player:"Test Skater",eventId:"evt",eventStart:iso(3600000),line:2.5,
   league:"NHL",market:"Shots on goal",period:"Full game",observedAt:iso(-5000)};
 const offer={...line,sport:"hockey_nhl",books:2,side:"MORE",tier:"standard"};
 const collectSport=async({league})=>{
   seen.push(league);
   if(league==="nhl")return {offers:[offer],report:"current",headroom:false,
     candidates:[{index:0,line,price:{until:now+5000,spread:.02,score:.62},availability:{}}]};
   return {offers:[],candidates:[],report:"no events",headroom:false};
 };
 await collectFreeBoard({PRIZEPICKS_BOARD:kv},now,async()=>({}),storage,null,{collectSport});
 assert.equal(seen.length,9);
 const board=kv.get("free-board/v1");
 assert.equal(board.reports.nhl,"collector failed");
 assert.equal(board.offers.length,0);
 assert.equal(kv.get("prop-tracker/v1").lastGradeRun.at,now);
 assert.equal(board.coverageChecks.find(x=>x.sport===offer.sport).collectorFailure.stage,"merge");
});

test("full-scan diagnostics reject expired, future and unknown fields",async()=>{
 const kv=new Map();
 const read=async (stage,slot=iso(0),kind="secret-url")=>{
   kv.set("free-board/last-failure-v1",{stage,slot,kind,message:"secret"});
   return (await dataHealth({PRIZEPICKS_BOARD:kv},[],now)).lastFullFailure;
 };
 assert.equal(await read("tracking",iso(-86400000)),null);
 assert.equal(await read("tracking",iso(900000)),null);
 assert.equal(await read("unknown"),null);
 assert.deepEqual(await read("assembly"),{stage:"assembly",slot:iso(0),kind:"other"});
});

test("provider reliability separates failed recent attempts from successful evidence and stale observations",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("cache-only"));
 const nba={sport:"basketball_nba",kind:"odds",checkedAt:iso(-60000),status:"current"};
 const nhl={sport:"hockey_nhl",kind:"odds",checkedAt:iso(-1000),status:"request timeout"};
 const data=await dataHealth({PROPLINE_API_KEY:"secret",SPORTSGAMEODDS_API_KEY:"secret",
   PRIZEPICKS_BOARD:{get:async k=>k==="free-board/v1"?{checkedAt:iso(-1000),
     historyStats:{sportsGameOdds:{status:"matched",exactPairs:99}},lastSportsGameOdds:{checkedAt:iso(-60000),status:"matched",exactPairs:2}}:
     k==="target-checks/v1"?{lastSportsGameOdds:{checkedAt:iso(-2000),status:"http_429"}}:
     k==="prop-tracker/v1"?{coverageLedger:{"basketball_nba:odds":{latest:nba},"hockey_nhl:odds":{latest:nhl,lastSuccessful:{...nhl,status:"current",checkedAt:iso(-3600000)}}}}:null}},
   ["basketball_nba","hockey_nhl","football_nfl"],now);
 const p=data.providers.propLine,s=data.providers.sportsGameOdds;
 assert.equal(p.lastOddsAttemptAt,nhl.checkedAt);
 assert.deepEqual(p.oddsEvidence,{checked:1,failed:1,stale:0,not_observed:1});
 assert.equal(data.sports.find(r=>r.sport==="hockey_nhl").odds.evidenceState,"failed");
 assert.equal(s.status,"http_429");
 assert.equal(s.lastSuccessfulAt,iso(-60000));
 assert.equal(s.successFreshness,"recent");
 assert.equal(s.evidenceState,"failed");
 assert.equal(s.exactPairs,undefined);
 assert.doesNotMatch(JSON.stringify(data),/secret/);
});
test("an old provider attempt remains stale and a missing successful receipt stays unknown",async()=>{
 const row={sport:"basketball_nba",kind:"odds",checkedAt:iso(-45*60000),status:"current"};
 const data=await dataHealth({PRIZEPICKS_BOARD:{get:async k=>k==="free-board/v1"?{coverageChecks:[row],lastSportsGameOdds:{checkedAt:iso(-45*60000),status:"unavailable"}}:null}},[row.sport],now);
 assert.equal(data.sports[0].odds.evidenceState,"stale");
 assert.deepEqual(data.providers.propLine.oddsEvidence,{checked:0,failed:0,stale:1,not_observed:0});
 assert.equal(data.providers.sportsGameOdds.evidenceState,"stale");
 assert.equal(data.providers.sportsGameOdds.successFreshness,"unknown");
});

test("system health dashboard is an accessible cache-only HTML view with no provider calls",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("network prohibited"));
 const response=await worker.fetch(new Request("https://worker.test/health-dashboard"),{});
 assert.equal(response.status,200);assert.match(response.headers.get("content-type"),/text\/html/);
 assert.equal(response.headers.get("cache-control"),"no-store");
 assert.match(response.headers.get("content-security-policy"),/default-src 'none'/);
 const html=await response.text();
 for(const phrase of ["Data health","PropLine odds","SportsGameOdds","Sport coverage","not observed","Health JSON","Paper testing"])
   assert.match(html,new RegExp(phrase,"i"));
 assert.doesNotMatch(html,/<script|<iframe/i);
});
