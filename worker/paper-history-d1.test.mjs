import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {paperForecastRows,archivePaperForecasts,archivePaperSettlements} from "./paper-history-d1.js";
import {settle} from "./pick-tracker.js";
const now=Date.parse("2026-12-16T17:00:00Z");
const iso=delta=>new Date(now+delta).toISOString();
const offer={league:"NHL",sport:"hockey_nhl",player:"Fixture Player",playerId:"p1",market:"Shots on goal",
  line:2.5,period:"Full game",eventId:"game1",eventStart:iso(3600000),observedAt:iso(-1000),side:"MORE",
  tier:"standard",quoteExpiry:now+10000,consensus:{probability:.6,n:2},verified:false,
  quotes:[{book:"book1",more:.6,over:-160,under:140,at:iso(-1000)}]};
const board={topTenByTier:{standard:[offer],goblin:[{...offer,tier:"goblin",line:1.5}],demon:[{...offer,tier:"demon",line:3.5}]}};
const final={sport_key:offer.sport,id:offer.eventId,commence_time:offer.eventStart,status:"final",
  stats:[{player_id:offer.playerId,player_name:offer.player,stat_type:"shots_on_goal",stat_value:3}]};
function db(){
 const sqlite=new DatabaseSync(":memory:");sqlite.exec("PRAGMA foreign_keys=ON;"+readFileSync(new URL("../research-history/0001-paper-archive.sql",import.meta.url),"utf8"));
 const prepare=sql=>({bind:(...params)=>({run:()=>{
   if(!sql.endsWith(" RETURNING prediction_key"))return {meta:{changes:sqlite.prepare(sql).run(...params).changes}};
   const results=sqlite.prepare(sql).all(...params);
   return {success:true,meta:{changes:sqlite.prepare("SELECT changes() AS n").get().n},results};
 },
   all:()=>({results:sqlite.prepare(sql).all(...params)})})});
 return {sqlite,prepare,batch:async stmts=>{sqlite.exec("BEGIN");try{const rows=stmts.map(s=>s.run());sqlite.exec("COMMIT");return rows;}catch(e){sqlite.exec("ROLLBACK");throw e;}}};
}
test("archive all three tiers; exact lines, source quotes and first observation remain immutable",async()=>{
 const d=db();assert.equal(await archivePaperForecasts(d,board,now),3);
 const change={...offer,consensus:{probability:.8,n:4}};
 assert.equal(await archivePaperForecasts(d,{topTenByTier:{standard:[change]}},now+1000),0);
 const rows=d.sqlite.prepare("SELECT tier,market_probability,books,quotes_json FROM pp_paper_forecasts ORDER BY tier").all();
 assert.equal(rows.length,3);assert.equal(rows.find(r=>r.tier==="standard").market_probability,.6);
 assert.equal(JSON.parse(rows[0].quotes_json)[0].book,"book1");
 assert.throws(()=>d.sqlite.exec("UPDATE pp_paper_forecasts SET line=1"));
 assert.throws(()=>d.sqlite.exec("DELETE FROM pp_paper_forecasts"));
});
test("capture rejects post-lock, stale, unsupported, unknown and missing identity",()=>{
 for(const bad of [{eventStart:iso(-1000)},{observedAt:iso(1)},{quoteExpiry:now},{playerId:null},{market:"Unknown"},{period:"First half"},{consensus:{probability:1,n:1}}])
  assert.equal(paperForecastRows({topTen:[{...offer,...bad}]},now).length,0);
 assert.equal(paperForecastRows({topTen:[offer,offer]},now).length,1);
});
test("capture quarantines conflicting player names for an exact game across sides and markets",async()=>{
 const d=db();
 const conflict={...offer,player:"Different Player",side:"LESS"};
 const unrelated={...offer,playerId:"p2",player:"Other Player"};
 const same={...offer,player:"fixture player"};
 assert.equal(await archivePaperForecasts(d,{topTen:[offer,same,conflict,unrelated]},now),1);
 assert.deepEqual(d.sqlite.prepare("SELECT player_id FROM pp_paper_forecasts").all().map(r=>r.player_id),["p2"]);
 d.sqlite.close();
 assert.equal(paperForecastRows({topTen:[offer,same]},now).length,1);
 assert.equal(paperForecastRows({topTen:[offer,{...conflict,market:"Assists"}]},now).length,0);
 assert.equal(paperForecastRows({topTen:[offer,{...conflict,eventId:"game2"}]},now).length,2);
});
test("reuse final box, reject mismatches, preserve correction history and separate tier Brier",async()=>{
 const d=db();await archivePaperForecasts(d,board,now);
 const after=now+6*3600000;
 assert.equal(await archivePaperSettlements(d,{...final,status:"in_progress"},after,settle),0);
 assert.equal(await archivePaperSettlements(d,{...final,id:"wrong"},after,settle),0);
 assert.equal(await archivePaperSettlements(d,final,after,settle),3);
 assert.equal(await archivePaperSettlements(d,final,after+1,settle),0);
 const reports=d.sqlite.prepare("SELECT tier,hits,graded_events,brier FROM pp_paper_tier_performance ORDER BY tier").all();
 assert.deepEqual(reports.map(x=>[x.tier,x.hits,x.graded_events]),[["demon",0,1],["goblin",1,1],["standard",1,1]]);
 assert.ok(Math.abs(reports[2].brier-.16)<1e-10);
 assert.equal(await archivePaperSettlements(d,{...final,stats:[{...final.stats[0],stat_value:4}]},after+2,settle),3);
 assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_settlements").get().n,6);
 assert.throws(()=>d.sqlite.exec("UPDATE pp_paper_settlements SET result='loss'"));
 assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_latest_results WHERE result='win'").get().n,3);
});
test("unresolved first event cannot be replaced; whole lines excluded from conditional calibration",async()=>{
 const d=db();await archivePaperForecasts(d,board,now);
 await archivePaperForecasts(d,{topTen:[{...offer,line:4.5},{...offer,line:3}]},now+1);
 assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_forecasts").get().n,5);
 assert.equal(d.sqlite.prepare("SELECT events_recorded n FROM pp_paper_tier_performance WHERE tier='standard'").get().n,1);
 assert.equal(d.sqlite.prepare("SELECT graded_events n FROM pp_paper_tier_performance WHERE tier='standard'").get().n,0);
});

test("recover old exact finals without another lookup or rewriting corrected outcomes",async()=>{
 const {track}=await import("./pick-tracker.js");
 const {retainFinal}=await import("./settled-history.js");
 const {identity,studyKey}=await import("./entry-study.js");
 const d=db(),state={rows:[]},at=now+96*3600000;
 const leg={...offer,capturedAt:now,result:"pending"};
 await archivePaperForecasts(d,board,now);
 assert(retainFinal(state,final,leg,at-1000));
 const kv=new Map([["prop-tracker/v1",state],[studyKey,[{books:[leg],probability:[leg]}]]]);
 kv.put=(k,v)=>kv.set(k,JSON.parse(v));
 const run=async t=>{
   const snapshot={offers:[],checkedAt:new Date(t).toISOString()};
   await track(kv,snapshot,()=>assert.fail("extra lookup"),t,true,d,false);
   return snapshot.models.gradingQueue.recovered;
 };
 assert.equal(await run(at),3);
 assert.equal(kv.get("prop-tracker/v1").entryGrades[identity(leg)],"win");
 const corrected={...final,stats:[{...final.stats[0],stat_value:0}]};
 assert.equal(await archivePaperSettlements(d,corrected,at+1,settle),3);
 assert.equal(await run(at+2),0);
 assert.equal(d.sqlite.prepare("SELECT count(*) AS n FROM pp_paper_latest_results WHERE result='loss'").get().n,3);
 d.sqlite.close();
});

test("overdue NHL games rotate only through occupied free slots and never duplicate a lookup",async()=>{
 const {track}=await import("./pick-tracker.js");
 const d=db(),t=now+100*3600000;
 const old={...offer,market:"Points",line:1.5};
 const fresh={...offer,eventId:"recent",observedAt:new Date(t-8*3600000).toISOString(),
   eventStart:new Date(t-7*3600000).toISOString(),quoteExpiry:t-7*3600000};
 const kv=new Map();kv.put=(k,v)=>kv.set(k,JSON.parse(v));
 const calls=[];
 const lookup=async path=>{
   calls.push(path);
   return {...final,stats:["goals","assists"].map(stat_type=>({...final.stats[0],stat_type,stat_value:1}))};
 };
 const run=(at,free)=>track(kv,{offers:[],checkedAt:new Date(at).toISOString()},lookup,at,true,d,free);
 await archivePaperForecasts(d,{topTen:[old]},now);
 await run(t,true);assert.equal(calls.length,0);
 await archivePaperForecasts(d,{topTen:[fresh]},t-8*3600000);
 await run(t+1,false);assert.equal(calls.length,0);
 await run(t+2,true);assert.deepEqual(calls,["hockey_nhl/events/game1/stats"]);
 assert.equal(kv.get("prop-tracker/v1").lastBackfill.settled,1);
 assert.equal(d.sqlite.prepare("SELECT result FROM pp_paper_latest_results WHERE event_id='game1'").get().result,"win");
 await run(t+3,true);assert.equal(calls[1],"hockey_nhl/events/recent/stats");
 d.sqlite.close();
});
test("missing, ambiguous or wrong-player NHL components never imply zero",()=>{
 const row={...offer,capturedAt:now,result:"pending",market:"Points"};
 const goals={...final.stats[0],stat_type:"goals"},a={...goals,stat_type:"assists"};
 for(const stats of [[goals],[a,goals,a],[goals,{...a,player_id:"other"}],[goals,{...a,stat_value:null}]]){
   settle(row,{...final,stats},now+36000000);
   assert.equal(row.result,"pending");
 }
});

test("freeze the original NHL backlog across new overdue records and later corrections",async()=>{
 const {paperReport,recoveryCutoff}=await import("./paper-test.js");
 const d=db(),hour=3600000;
 const at=delta=>new Date(recoveryCutoff+delta*hour).toISOString();
 const save=async (id,h)=>{
   const t=recoveryCutoff+(h-1)*hour;
   await archivePaperForecasts(d,{topTen:[{...offer,eventId:id,observedAt:at(h-1),eventStart:at(h),quoteExpiry:t+10000}]},t);
 };
 await save("first",-75);await save("second",-74);await save("prior",-76);await save("later",-71);
 const grade=(id,h,dt,v)=>archivePaperSettlements(d,{...final,id,commence_time:at(h),stats:[{...final.stats[0],stat_value:v}]},recoveryCutoff+dt*hour,settle);
 await grade("prior",-76,-1,2);
 const initial=await paperReport(d,recoveryCutoff);
 assert.equal(initial.grading.recovery.total,2);
 await grade("prior",-76,1,5);await grade("first",-75,1,4);await grade("first",-75,2,1);
 const after=await paperReport(d,recoveryCutoff+3*hour);
 assert.equal(after.grading.overdue,2);
 assert.equal(after.grading.recovery.total,2);
 assert.equal(after.grading.recovery.settled,1);
 assert.equal(after.grading.recovery.pendingGames,1);
 assert.equal(after.grading.recovery.lastRecovered,recoveryCutoff+hour);
 assert.equal(after.grading.recovery.lastCount,1);
 const {paperPage}=await import("./paper-page.js");
 const page=paperPage(after,new URLSearchParams());
 assert.match(page,/Latest recovery .*1 newly settled/);
 assert.match(page,/1 game still needs results/);
 d.sqlite.close();
});
test("diagnose missing IDs separately from missing stats without inferring results",async()=>{
 const d=db(),diagnostic={};
 await archivePaperForecasts(d,{topTen:[offer,{...offer,playerId:"p2"}]},now);
 const wrong={...final,stats:[{...final.stats[0],stat_type:"goals"}]};
 assert.equal(await archivePaperSettlements(d,wrong,now+7*3600000,settle,false,diagnostic),0);
 assert.deepEqual(diagnostic,{pending:2,missingPlayer:1,incomplete:1});
 d.sqlite.close();
});
test("choose the larger overdue game on equal retry history, preserve the run through coverage refresh",async()=>{
 const {track}=await import("./pick-tracker.js");
 const d=db(),hour=3600000,t=now+100*hour;
 const recent={...offer,eventId:"regular",observedAt:iso(92*hour),quoteExpiry:t,eventStart:iso(93*hour)};
 await archivePaperForecasts(d,{topTen:[offer,{...offer,eventId:"busy",eventStart:iso(2*hour)},
   {...offer,eventId:"busy",eventStart:iso(2*hour),line:3.5}]},now);
 await archivePaperForecasts(d,{topTen:[recent]},t-8*hour);
 const kv=new Map();kv.put=(k,v)=>kv.set(k,JSON.parse(v));
 const calls=[];
 const lookup=path=>{calls.push(path);return final;}; // Mismatched response must never settle the other game.
 await track(kv,{offers:[]},lookup,t,true,d,true);
 await track(kv,{offers:[]},lookup,t+300000,false,d,true);
 assert.deepEqual(calls,["hockey_nhl/events/busy/stats"]);
 assert.equal(kv.get("prop-tracker/v1").lastGradeRun.at,t);
 assert.equal(kv.get("prop-tracker/v1").lastBackfill.status,"event mismatch");
 assert.equal(d.sqlite.prepare("SELECT count(*) AS n FROM pp_paper_settlements").get().n,0);
 d.sqlite.close();
});
test("cache audit counts exact pending evidence without revealing an athlete or writing grades",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("provider call"));
 const {paperReport}=await import("./paper-test.js");
 const {retainFinal}=await import("./settled-history.js");
 const d=db(),at=now+6*86400000,state={rows:[]};
 const picks=[offer,{...offer,eventId:"none"},{...offer,playerId:"missing"},{...offer,playerId:"wrong"},
   {...offer,market:"Saves"}];
 await archivePaperForecasts(d,{topTen:picks},now);
 assert(retainFinal(state,{...final,stats:[...final.stats,{...final.stats[0],player_name:"Other",player_id:"wrong"}]},
   {...offer,capturedAt:now},at-1));
 const result=await paperReport(d,at,new Map([["prop-tracker/v1",state]]));
 assert.deepEqual(result.grading.recovery.evidence,{noFinal:1,noPlayer:1,nameConflict:1,missingStat:1,otherConflict:0,ready:1});
 assert.doesNotMatch(JSON.stringify(result),/Fixture Player|player_id|prediction_key/);
 assert.equal(d.sqlite.prepare("SELECT count(*) AS n FROM pp_paper_settlements").get().n,0);
 d.sqlite.close();
});

test("NHL final requires exact identity, rejects ambiguous initials, and never accepts arbitrary full names",()=>{
 const r={...offer,player:"Example Skater",capturedAt:now,result:"pending"};
 const grade=(player_name,extra=[],overrides={})=>{
   const x={...r,...overrides};
   settle(x,{...final,stats:[{...final.stats[0],player_name},...extra]},now+12*3600000);
   return x.result;
 };
 assert.equal(grade("E. Skater"),"win");
 assert.equal(grade("Skater, Example"),"win");
 assert.equal(grade("Example Skater",[],{player:"E. Skater"}),"win");
 assert.equal(grade("Erin Skater"),"pending");
 assert.equal(grade("E. Skater",[],{playerId:"other"}),"pending");
 assert.equal(grade("E. Skater",[],{eventId:"other"}),"pending");
 assert.equal(grade("E. Skater",[],{period:"First period"}),"pending");
 assert.equal(grade("E. Skater",[{...final.stats[0],player_name:"Erin Skater",player_id:"p2"}]),"pending");
 assert.equal(grade("E. Skater",[{...final.stats[0],player_name:"Erin Skater"}]),"pending");
 assert.equal(grade("E. Skater",[],{playerId:null}),"pending");
});
test("nightly cache-only replay grades exact abbreviated NHL finals once and skips other games",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider access"));
 const {retainFinal}=await import("./settled-history.js");
 const {replayHockey}=await import("./nhl-recovery.js");
 const {paperReport}=await import("./paper-test.js");
 const d=db(),at=now+6*86400000,state={rows:[]};
 const picks=[offer,{...offer,eventId:"other"},{...offer,market:"Assists"},{...offer,market:"Saves"}];
 await archivePaperForecasts(d,{topTen:picks},now);
 const stats=[["shots_on_goal",3],["points_nhl",1],["goals",1]].map(([stat_type,stat_value])=>({
   player_id:offer.playerId,player_name:"F. Player",stat_type,stat_value}));
 assert(retainFinal(state,{...final,stats},{...offer,capturedAt:now},at-1));
 const kv=new Map([["prop-tracker/v1",state]]);
 const report=await paperReport(d,at,kv);
 assert.equal(report.grading.recovery.evidence.ready,2);
 assert.equal(await replayHockey(d,kv,at),2);
 assert.equal(await replayHockey(d,kv,at+1),0);
 const after=await paperReport(d,at+61000,kv);
 assert.equal(after.grading.recovery.settled,2);
 assert.equal(after.grading.recovery.evidence.missingStat,1);
 assert.equal(after.grading.recovery.evidence.noFinal,1);
 d.sqlite.close();
});
test("evening catch-up settles eight oldest usable games before newer ones and skips an incomplete box",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider access"));
 const {retainFinal}=await import("./settled-history.js");
 const {replayHockey}=await import("./nhl-recovery.js");
 const {default:worker}=await import("./lppe-api.js");
 const d=db(),at=Date.parse("2026-12-21T04:10:00Z"),state={rows:[]};
 t.mock.method(Date,"now",()=>at);
 for(let i=0;i<18;i++){
   const r={...offer,eventId:String(i),eventStart:iso((i+1)*3600000),capturedAt:now};
   await archivePaperForecasts(d,{topTen:[r]},now);
   const s={...final.stats[0],player_name:"F. Player",player_id:i===0?"absent":offer.playerId};
   assert(retainFinal(state,{...final,id:String(i),commence_time:r.eventStart,stats:[s]},r,at-1));
 }
 const kv=new Map([["prop-tracker/v1",state]]);
 kv.getWithMetadata=async()=>({value:null,metadata:null});
 await worker.scheduled({cron:"10,25,40,55 * * * *",scheduledTime:at},{PRIZEPICKS_HISTORY_DB:d,PRIZEPICKS_BOARD:kv});
 const ids=()=>d.sqlite.prepare("SELECT event_id FROM pp_paper_latest_results WHERE result IS NOT NULL ORDER BY event_start").all().map(r=>Number(r.event_id));
 assert.deepEqual(ids(),[1,2,3,4,5,6,7,8]);
 assert.equal(await replayHockey(d,kv,at+1),8);
 assert.equal(await replayHockey(d,kv,at+2),1);
 assert.equal(await replayHockey(d,kv,at+3),0);
 assert.equal(ids().length,17);
 d.sqlite.close();
});

test("fresh exact final game logs recover missing-player grades without provider calls or a prior-grade overwrite",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider access"));
 const {recoverFromGameLogs}=await import("./paper-history-d1.js");
 const {track}=await import("./pick-tracker.js");
 const d=db(),at=now+8*3600000,r={...offer,capturedAt:now,result:"pending"};
 await archivePaperForecasts(d,board,now);
 const log={sport_key:offer.sport,player_id:offer.playerId,player_name:offer.player,games:[{
   event_id:offer.eventId,commence_time:offer.eventStart,status:"final",season_type:"regular",stats:{shots_on_goal:3}}]};
 const key=JSON.stringify([offer.sport,"next",offer.playerId,"fixtureplayer"]);
 const entries=[[key,{time:at-1000,log}]];
 const state={rows:[r],topTenRows:[{...r}],settledHistory:[]};
 const kv=new Map([["prop-tracker/v1",state],["free-history/v1",entries]]);
 kv.put=(k,v)=>kv.set(k,JSON.parse(v));
 const snapshot={offers:[],checkedAt:new Date(at).toISOString()};
 await track(kv,snapshot,()=>assert.fail("recovered event must not create a lookup"),at,true,d,true);
 assert.equal(snapshot.models.gradingQueue.logRecovered,3);
 assert.equal(kv.get("prop-tracker/v1").rows[0].result,"win");
 assert.equal(kv.get("prop-tracker/v1").topTenRows[0].result,"win");
 assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_latest_results WHERE reason='cached_final_game_log'").get().n,3);
 assert.equal((await recoverFromGameLogs(d,kv,[],at+1,settle)).saved,0);
 await archivePaperSettlements(d,{...final,stats:[{...final.stats[0],stat_value:1}]},at+2,settle);
 assert.equal((await recoverFromGameLogs(d,kv,[],at+3,settle)).saved,0);
 assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_latest_results WHERE actual=1").get().n,3);
 d.sqlite.close();
});

test("cached game log recovery rejects stale, ambiguous, wrong-time and previously conflicting evidence",async()=>{
 const {recoverFromGameLogs}=await import("./paper-history-d1.js");
 const {eventKey}=await import("./settled-history.js");
 const d=db(),at=now+8*3600000;
 await archivePaperForecasts(d,board,now);
 const game={event_id:offer.eventId,commence_time:offer.eventStart,status:"final",season_type:"regular",stats:{shots_on_goal:3}};
 const log={sport_key:offer.sport,player_id:offer.playerId,player_name:offer.player,games:[game]};
 const key=JSON.stringify([offer.sport,"next",offer.playerId,"fixtureplayer"]);
 const withLog=(l=log,time=at-1)=>new Map([["free-history/v1",[[key,{time,log:l}]]]]);
 assert.equal((await recoverFromGameLogs(d,withLog({...log,failure:"unavailable"}),[],at,settle)).saved,0);
 const conflicted={key:eventKey({...offer,capturedAt:now}),sport:offer.sport,eventId:offer.eventId,
   start:Date.parse(offer.eventStart),observed:at-1000,values:[],blockedPlayers:[offer.playerId]};
 assert.equal((await recoverFromGameLogs(d,withLog(),[conflicted],at,settle)).saved,0);
 assert.equal((await recoverFromGameLogs(d,withLog(),[{...conflicted,
   values:[["other","other","shots_on_goal","malformed"]]}],at,settle)).saved,0);
 for(const kv of [
   withLog(log,at-6*3600000),withLog({...log,player_id:"other"}),withLog({...log,player_name:"Another Player"}),
   withLog({...log,games:[{...game,commence_time:iso(3600001)}]}),
   withLog({...log,games:[{...game,played:false}]}),withLog({...log,games:[{...game,status:"live"}]}),
   withLog({...log,games:[game,{...game,did_not_play:true,stats:null}]}),
   withLog({...log,games:[{...game,played:false},game]}),
   withLog({...log,games:[game,{...game,stats:{shots_on_goal:1}}]})
 ])assert.equal((await recoverFromGameLogs(d,kv,[],at,settle)).saved,0);
 const retained=[{key:eventKey(offer),values:[[offer.playerId,"fixtureplayer","shots_on_goal",1]]}];
 assert.equal((await recoverFromGameLogs(d,withLog(),retained,at,settle)).saved,0);
 const absent=[{key:eventKey(offer),values:[["someone_else","other","shots_on_goal",1]]}];
 assert.equal((await recoverFromGameLogs(d,withLog(),absent,at,settle)).saved,3);
 d.sqlite.close();
});

test("unrelated old pending rows cannot starve a cache-recoverable exact player event",async()=>{
 const {recoverFromGameLogs}=await import("./paper-history-d1.js");
 const d=db(),at=now+8*3600000;
 await archivePaperForecasts(d,{topTen:[offer]},now);
 const cols="sport,league,player_id,player,market,period,tier,side,line,model_version,market_probability,books,verified,rank,quotes_json";
 const copy=d.sqlite.prepare("INSERT INTO pp_paper_forecasts(prediction_key,event_id,event_start,observed_at,captured_at,"+cols+") SELECT ?,?,?,?,?,"+cols+" FROM pp_paper_forecasts WHERE event_id='game1'");
 d.sqlite.exec("BEGIN");
 for(let i=0;i<1050;i++) copy.run("unrelated"+i,"unrelated"+i,iso(-2*86400000),iso(-2*86400000-3600000),now-2*86400000-3600000);
 d.sqlite.exec("COMMIT");
 const log={sport_key:offer.sport,player_id:offer.playerId,player_name:offer.player,games:[{
   event_id:offer.eventId,commence_time:offer.eventStart,status:"final",season_type:"regular",stats:{shots_on_goal:3}}]};
 const key=JSON.stringify([offer.sport,"next",offer.playerId,"fixtureplayer"]);
 const kv=new Map([["free-history/v1",[[key,{time:at-1000,log}]]]]);
 const result=await recoverFromGameLogs(d,kv,[],at,settle);
 assert.equal(result.saved,1);
 assert.equal(d.sqlite.prepare("SELECT result FROM pp_paper_latest_results WHERE event_id='game1'").get().result,"win");
 assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_settlements").get().n,1);
 d.sqlite.close();
});

test("nightly cached replay covers NBA, NFL, CFB and NHL while preserving wrong-time and missing-player grades",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider access"));
 const {retainFinal}=await import("./settled-history.js");
 const {replayCachedFinals}=await import("./nhl-recovery.js");
 const {paperReport}=await import("./paper-test.js");
 const d=db(),at=now+6*86400000,state={rows:[]};
 const nba={...offer,sport:"basketball_nba",league:"NBA",market:"Points",line:19.5,eventId:"same"};
 const nfl={...offer,sport:"football_nfl",league:"NFL",market:"Passing yards",line:230.5,eventId:"same"};
 const nhl={...offer,eventId:"same"};
 const cfb={...nfl,sport:"football_ncaaf",league:"CFB"};
 const wrongTime={...nba,eventStart:iso(7200000)};
 const missing={...nfl,playerId:"missing"};
 await archivePaperForecasts(d,{topTen:[nba,nfl,nhl,cfb,wrongTime,missing]},now);
 for(const [r,type,value] of [[nba,"points",21],[nfl,"passing_yards",225],[nhl,"shots_on_goal",3],[cfb,"passing_yards",250]]){
   assert(retainFinal(state,{sport_key:r.sport,id:r.eventId,commence_time:r.eventStart,status:"final",
     stats:[{player_id:r.playerId,player_name:r.player,stat_type:type,stat_value:value}]},
     {...r,capturedAt:now},at-1));
 }
 const kv=new Map([["prop-tracker/v1",state]]);
 const before=await paperReport(d,at,kv);
 assert.deepEqual(before.grading.cachedFinals,{noFinal:1,noPlayer:1,nameConflict:0,missingStat:0,otherConflict:0,ready:4});
 assert.equal(await replayCachedFinals(d,kv,at),4);
 assert.equal(await replayCachedFinals(d,kv,at+1),0);
 const after=await paperReport(d,at+61000,kv);
 assert.equal(after.grading.cachedFinals.ready,0);
 assert.equal(after.grading.cachedFinals.noFinal,1);
 assert.equal(after.grading.cachedFinals.noPlayer,1);
 assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_settlements").get().n,4);
 d.sqlite.close();
});


test("timestamped checkpoint uses exact immutable forecast keys and the revision known at cutoff, not net counts",async()=>{
 const {checkpointCohort,gradeCheckpoint,query}=await import("./paper-test.js");
 const {propModelVersion}=await import("./prop-validation.js");
 const d=db(),cut=gradeCheckpoint.asOf,capture=cut-8*3600000;
 const old={...offer,eventStart:new Date(cut-7*3600000).toISOString(),observedAt:new Date(capture-1000).toISOString(),quoteExpiry:capture+60000};
 const second={...old,line:3.5};
 const third={...old,line:4.5};
 await archivePaperForecasts(d,{topTen:[old,second,third]},capture);
 const freshCapture=cut-4*3600000;
 const fresh={...old,eventId:"newly-due",eventStart:new Date(cut-3*3600000).toISOString(),observedAt:new Date(freshCapture-1000).toISOString(),quoteExpiry:freshCapture+60000};
 await archivePaperForecasts(d,{topTen:[fresh]},freshCapture);
 const grade=d.sqlite.prepare("INSERT INTO pp_paper_settlements SELECT prediction_key,?,?,?,NULL FROM pp_paper_forecasts WHERE event_id=? AND line=?");
 grade.run(cut-1,3,"win",old.eventId,old.line);
 grade.run(cut+1,5,"win",old.eventId,second.line);
 // The later contradictory revision reopens the previously settled exact key.
 grade.run(cut+2,3,"loss",old.eventId,old.line);
 grade.run(cut+3*3600000-1,3,"win",fresh.eventId,fresh.line);
 const current=cut+3*3600000+1,rows=d.sqlite.prepare(query).all(propModelVersion);
 assert.equal(rows.length,4);
 const sample=rows.map(r=>r.line===old.line&&r.event_id===old.eventId?{...r,result:null}:r);
 const baseline={asOf:cut,due:3,pending:2};
 const expected={asOf:cut,status:"reconstructed_from_timestamped_archive",baselineDue:3,baselinePending:2,resolved:1,stillPending:1,reopened:1,newlyDue:1,newlyDueSettled:1,newlyDuePending:0};
 assert.deepEqual(checkpointCohort(sample,current,baseline),expected);
 assert.equal(checkpointCohort(sample,current,{...baseline,pending:3}).reason,"baseline_count_mismatch");
 assert.equal(checkpointCohort([...sample,sample[0]],current,baseline).reason,"missing_or_duplicate_keys");
 const {prediction_key,...missing}=sample[0];
 assert.equal(checkpointCohort([missing,...sample.slice(1)],current,baseline).reason,"missing_or_duplicate_keys");
 assert.doesNotMatch(JSON.stringify(expected),/prediction_key|Fixture Player|newly-due/);
 d.sqlite.close();
});

test("cached replay reaches a usable final beyond 120 older incomplete forecasts",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider access"));
 const {retainFinal}=await import("./settled-history.js");
 const {replayCachedFinals}=await import("./nhl-recovery.js");
 const d=db(),at=now+7*3600000,state={rows:[]};
 for(let i=0;i<120;i++){
   await archivePaperForecasts(d,{topTen:[{...offer,market:"Points",line:i+.5}]},now+i);
 }
 await archivePaperForecasts(d,{topTen:[offer]},now+120);
 assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_forecasts").get().n,121);
 assert(retainFinal(state,final,{...offer,capturedAt:now},at-1));
 const kv=new Map([["prop-tracker/v1",state]]);
 assert.equal(await replayCachedFinals(d,kv,at),1);
 assert.equal(await replayCachedFinals(d,kv,at+1),0);
 assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_settlements").get().n,1);
 d.sqlite.close();
});

test("live final reaches later exact stats and corrections despite 120 incomplete markets",async t=>{
 const d=db(),at=now+7*3600000;
 t.after(()=>d.sqlite.close());
 for(let i=0;i<120;i++)await archivePaperForecasts(d,{topTen:[{...offer,market:"Points",line:i+.5}]},now+i);
 await archivePaperForecasts(d,{topTen:[offer]},now+120);
 const diag={};
 assert.equal(await archivePaperSettlements(d,final,at,settle,false,diag),1);
 assert.equal(diag.incomplete,120);
 assert.equal(await archivePaperSettlements(d,final,at+1,settle),0);
 const corrected={...final,stats:[{...final.stats[0],stat_value:1}]};
 assert.equal(await archivePaperSettlements(d,corrected,at+2,settle),1);
 assert.equal(d.sqlite.prepare("SELECT result FROM pp_paper_latest_results WHERE market='Shots on goal'").get().result,"loss");
 assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_latest_results WHERE result IS NULL").get().n,120);
});

test("live final preserves the 120-write limit and advances on replay",async t=>{
 const d=db(),at=now+7*3600000;
 t.after(()=>d.sqlite.close());
 for(let i=0;i<125;i++)await archivePaperForecasts(d,{topTen:[{...offer,line:i+.5}]},now+i);
 assert.equal(await archivePaperSettlements(d,final,at,settle),120);
 assert.equal(await archivePaperSettlements(d,final,at+1,settle),5);
 assert.equal(await archivePaperSettlements(d,final,at+2,settle),0);
 assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_settlements").get().n,125);
});

test("overlapping live finals skip duplicate and superseded writes but preserve later corrections",async t=>{
 const d=db(),at=now+7*3600000;
 t.after(()=>d.sqlite.close());
 await archivePaperForecasts(d,board,now);
 const corrected={...final,stats:[{...final.stats[0],stat_value:1}]};
 const race=async(box,time,other,otherTime)=>{
   const racing={...d,batch:async statements=>{
     assert.equal(await archivePaperSettlements(d,other,otherTime,settle),3);
     return d.batch(statements);
   }};
   return archivePaperSettlements(racing,box,time,settle);
 };
 assert.equal(await race(final,at+1,final,at),0);
 assert.equal(await race(corrected,at+2,{...final,stats:[{...final.stats[0],stat_value:4}]},at+3),0);
 assert.equal(await archivePaperSettlements(d,corrected,at+4,settle),3);
 assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_settlements").get().n,9);
 assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_latest_results WHERE actual=1").get().n,3);
 assert.equal(await archivePaperSettlements(d,final,at+5,settle),3);
});

test("a newer complete final log can fill a partial player box only when it independently agrees",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("no provider read"));
 const {recoverFromGameLogs}=await import("./paper-history-d1.js");
 const {eventKey}=await import("./settled-history.js");
 const d=db(),at=now+8*3600000;
 t.after(()=>d.sqlite.close());
 await archivePaperForecasts(d,board,now);
 const retained={key:eventKey(offer),sport:offer.sport,eventId:offer.eventId,start:Date.parse(offer.eventStart),
   observed:at-2000,values:[[offer.playerId,"fixtureplayer","goals",1],[offer.playerId,"fixtureplayer","assists",2]]};
 const game={event_id:offer.eventId,commence_time:offer.eventStart,status:"final",season_type:"regular",
   stats:{goals:1,assists:2,shots_on_goal:3}};
 const replay=(g,prior=retained,time=at-1000)=>{
   const log={sport_key:offer.sport,player_id:offer.playerId,player_name:offer.player,games:[g]};
   const key=JSON.stringify([offer.sport,"next",offer.playerId,"fixtureplayer"]);
   return recoverFromGameLogs(d,new Map([["free-history/v1",[[key,{time,log}]]]]),[prior],at,settle);
 };
 for(const patch of [{stats:{goals:1,shots_on_goal:3}},{stats:{...game.stats,assists:0}},{played:false}])
   assert.equal((await replay({...game,...patch})).saved,0);
 for(const patch of [{observed:at},{start:retained.start+1},{values:[[offer.playerId,"anotherplayer","goals",1]]},
   {values:[...retained.values,retained.values[0]]}])
   assert.equal((await replay(game,{...retained,...patch})).saved,0);
 assert.equal((await replay(game)).saved,3);
 assert.equal((await replay(game)).saved,0);
 assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_latest_results WHERE actual=3 AND reason='cached_final_game_log'").get().n,3);
});

test("cached NBA split rebound recovery uses the same complete components as live settlement",async t=>{
 const {recoverFromGameLogs}=await import("./paper-history-d1.js");
 const d=db(),at=now+8*3600000;
 t.after(()=>d.sqlite.close());
 const nba={...offer,sport:"basketball_nba",league:"NBA",market:"Offensive rebounds"};
 await archivePaperForecasts(d,{topTen:[nba,{...nba,market:"Defensive rebounds",playerId:"p2"}]},now);
 const run=(stats,time=nba.eventStart)=>{
   const entries=["p1","p2"].map(player_id=>[JSON.stringify([nba.sport,"next",player_id,"fixtureplayer"]),
     {time:at-1000,log:{sport_key:nba.sport,player_id,player_name:nba.player,games:[{
       event_id:nba.eventId,commence_time:time,status:"final",season_type:"regular",stats:stats(player_id)}]}}]);
   return recoverFromGameLogs(d,new Map([["free-history/v1",entries]]),[],at,settle);
 };
 const split=(total,other)=>id=>({rebounds:total,[id==="p1"?"defensive_rebounds":"offensive_rebounds"]:other});
 for(const stats of [split(3,4),split(8,null),split(5,1.5),split(null,2)])assert.equal((await run(stats)).saved,0);
 assert.equal((await run(split(8,5),nba.eventStart.slice(0,-1))).saved,0);
 assert.equal((await run(id=>({...split(8,5)(id),[id==="p1"?"offensive_rebounds":"defensive_rebounds"]:null}))).saved,0);
 assert.equal((await run(split(8,5))).saved,2);
 assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_latest_results WHERE result='win' AND actual=3").get().n,2);
});

test("provider failure envelopes cannot settle or cache a matching final",async()=>{
 const {track}=await import("./pick-tracker.js");
 const d=db(),at=now+7*3600000;
 await archivePaperForecasts(d,{topTen:[offer]},now);
 const kv=new Map();kv.put=(k,v)=>kv.set(k,JSON.parse(v));
 await track(kv,{offers:[]},async()=>({...final,failure:"upstream unavailable"}),at,true,d,true);
 const state=kv.get("prop-tracker/v1");
 assert.equal(d.sqlite.prepare("SELECT count(*) AS n FROM pp_paper_settlements").get().n,0);
 assert.equal(state.settledHistory?.length??0,0);
 d.sqlite.close();
});

test("a returned final for another archived start of the same provider event grades only exact pending sibling rows",async()=>{
 const {track}=await import("./pick-tracker.js");
 const d=db(),hour=3600000,t=now+100*hour;
 const older={...offer,eventStart:iso(hour)};
 const sibling={...older,eventStart:iso(hour+60000)};
 const recent={...offer,eventId:"regular",observedAt:iso(92*hour),quoteExpiry:t,eventStart:iso(93*hour)};
 await archivePaperForecasts(d,{topTen:[older,{...older,line:3.5},sibling]},now);
 await archivePaperForecasts(d,{topTen:[recent]},t-8*hour);
 const kv=new Map();kv.put=(k,v)=>kv.set(k,JSON.parse(v));
 const calls=[];
 const returned={...final,commence_time:sibling.eventStart};
 await track(kv,{offers:[]},path=>{calls.push(path);return returned;},t,true,d,true);
 assert.deepEqual(calls,["hockey_nhl/events/game1/stats"]);
 assert.deepEqual(d.sqlite.prepare("SELECT event_start,line,result FROM pp_paper_latest_results WHERE event_id='game1' ORDER BY event_start,line").all().map(r=>[r.event_start,r.line,r.result]),[
   [older.eventStart,2.5,null],[older.eventStart,3.5,null],[sibling.eventStart,2.5,"win"]
 ]);
 assert.equal(kv.get("prop-tracker/v1").lastBackfill.status,"requested start mismatch; exact sibling grades saved");
 assert.equal(kv.get("prop-tracker/v1").lastBackfill.settled,1);
 const state=kv.get("prop-tracker/v1");
 assert.equal(state.lastGradeRun.exactSiblingRetained,true);
 assert.deepEqual(state.settledHistory.map(g=>g.start),[Date.parse(sibling.eventStart)]);
 d.sqlite.close();
});

test("start-mismatched returned boxes do not correct earlier grades or settle non-exact tuples",async()=>{
 const {track}=await import("./pick-tracker.js");
 const hour=3600000,t=now+100*hour;
 for(const bad of ["unqualified","other-start","already-settled","other-event","other-sport","non-final","failed"]){
   const d=db(),older={...offer,eventStart:iso(hour)},sibling={...older,eventStart:iso(hour+60000)};
   const recent={...offer,eventId:"regular",observedAt:iso(92*hour),quoteExpiry:t,eventStart:iso(93*hour)};
   await archivePaperForecasts(d,{topTen:[older,{...older,line:3.5},sibling]},now);
   await archivePaperForecasts(d,{topTen:[recent]},t-8*hour);
   const original={...final,commence_time:sibling.eventStart};
   if(bad==="already-settled")assert.equal(await archivePaperSettlements(d,original,t-hour,settle),1);
   const box={...original,commence_time:bad==="unqualified"?sibling.eventStart.replace(/Z$/,""):
     bad==="other-start"?iso(hour+120000):sibling.eventStart,stats:[{...final.stats[0],stat_value:0}]};
   if(bad==="other-event")box.id="unrelated";
   if(bad==="other-sport")box.sport_key="football_nfl";
   if(bad==="non-final")box.status="in_progress";
   if(bad==="failed")box.failure="unavailable";
   const kv=new Map();kv.put=(k,v)=>kv.set(k,JSON.parse(v));
   let calls=0;
   await track(kv,{offers:[]},()=>{calls++;return box;},t,true,d,true);
   assert.equal(calls,1);
   assert.equal(d.sqlite.prepare("SELECT COUNT(*) n FROM pp_paper_settlements").get().n,bad==="already-settled"?1:0);
   assert.equal(d.sqlite.prepare("SELECT result FROM pp_paper_latest_results WHERE event_id='game1' AND event_start=?").get(sibling.eventStart).result,
      bad==="already-settled"?"win":null);
   assert.equal(kv.get("prop-tracker/v1").lastBackfill.status,bad==="failed"?"lookup unavailable":"event mismatch");
   d.sqlite.close();
 }
});

test("returned exact sibling final grades missing paired study legs without overwriting earlier results",async()=>{
 const {track}=await import("./pick-tracker.js");
 const {identity,studyKey}=await import("./entry-study.js");
 const d=db(),hour=3600000,t=now+100*hour;
 const older={...offer,eventStart:iso(hour)},sibling={...older,eventStart:iso(hour+60000)};
 const recent={...offer,eventId:"regular",observedAt:iso(92*hour),quoteExpiry:t,eventStart:iso(93*hour)};
 await archivePaperForecasts(d,{topTen:[older,{...older,line:3.5},sibling]},now);
 await archivePaperForecasts(d,{topTen:[recent]},t-8*hour);
 const oldLeg={...older,capturedAt:now,result:"pending"};
 const siblingLeg={...sibling,capturedAt:now,result:"pending"};
 const settledLeg={...siblingLeg,line:1.5};
 const state={rows:[],entryGrades:{[identity(settledLeg)]:"loss"}};
 const kv=new Map([["prop-tracker/v1",state],[studyKey,[{books:[oldLeg,siblingLeg,settledLeg],probability:[oldLeg,siblingLeg,settledLeg]}]]]);
 kv.put=(k,v)=>kv.set(k,JSON.parse(v));
 const calls=[],snapshot={offers:[]};
 await track(kv,snapshot,path=>{calls.push(path);return {...final,commence_time:sibling.eventStart};},t,true,d,true);
 assert.deepEqual(calls,["hockey_nhl/events/game1/stats"]);
 const saved=kv.get("prop-tracker/v1");
 assert.equal(saved.entryGrades[identity(oldLeg)],undefined);
 assert.equal(saved.entryGrades[identity(siblingLeg)],"win");
 assert.equal(saved.entryGrades[identity(settledLeg)],"loss");
 assert.equal(saved.lastGradeRun.exactSiblingSettlements,1);
 assert.equal(saved.lastGradeRun.exactSiblingPairedRecovered,1);
 assert.equal(snapshot.models.gradingQueue.lookup,"event_mismatch");
 d.sqlite.close();
});

test("cached log recovery independently validates rolling and paired sibling markets",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider access"));
 const {track}=await import("./pick-tracker.js");
 const {identity,studyKey}=await import("./entry-study.js");
 const d=db(),at=now+8*3600000;
 t.after(()=>d.sqlite.close());
 const assists={...offer,market:"Assists",line:.5};
 const goals={...offer,market:"Goals",line:.5};
 await archivePaperForecasts(d,{topTen:[offer,assists,goals]},now);
 const legs=[offer,assists,goals].map(r=>({...r,capturedAt:now,result:"unresolved",kind:"research"}));
 const state={rows:legs.map(r=>({...r})),topTenRows:legs.map(r=>({...r})),settledHistory:[]};
 const log={sport_key:offer.sport,player_id:offer.playerId,player_name:offer.player,games:[{
   event_id:offer.eventId,commence_time:offer.eventStart,status:"final",season_type:"regular",
   stats:{shots_on_goal:3,points_nhl:2,goals:1,assists:"invalid"}}]};
 const key=JSON.stringify([offer.sport,"next",offer.playerId,"fixtureplayer"]);
 const kv=new Map([["prop-tracker/v1",state],["free-history/v1",[[key,{time:at-1000,log}]]],
   [studyKey,[{books:legs,probability:legs}]]]);
 kv.put=(k,v)=>kv.set(k,JSON.parse(v));
 const snapshot={offers:[],checkedAt:new Date(at).toISOString()};
 await track(kv,snapshot,()=>assert.fail("unexpected lookup"),at,true,d,false);
 assert.equal(snapshot.models.gradingQueue.logRecovered,1);
 const latest=kv.get("prop-tracker/v1");
 for(const rows of [latest.rows,latest.topTenRows]){
   assert.equal(rows.find(r=>r.market==="Shots on goal").result,"win");
   assert.equal(rows.find(r=>r.market==="Goals").result,"unresolved");
   assert.equal(rows.find(r=>r.market==="Assists").result,"unresolved");
 }
 assert.equal(latest.entryGrades[identity(legs[0])],"win");
 assert.equal(latest.entryGrades[identity(legs[2])],undefined);
 assert.equal(latest.entryGrades[identity(legs[1])],undefined);
 assert.equal(d.sqlite.prepare("SELECT result FROM pp_paper_latest_results WHERE market='Assists'").get().result,null);
 assert.equal(d.sqlite.prepare("SELECT result FROM pp_paper_latest_results WHERE market='Goals'").get().result,null);
});

test("cached NBA game log cannot derive an explicitly invalid split for secondary trackers",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider access"));
 const {track}=await import("./pick-tracker.js");
 const {identity,studyKey}=await import("./entry-study.js");
 const d=db(),at=now+8*3600000;
 t.after(()=>d.sqlite.close());
 const nba={...offer,sport:"basketball_nba",league:"NBA",market:"Points",line:10.5};
 const offensive={...nba,market:"Offensive rebounds",line:2.5};
 const defensive={...nba,market:"Defensive rebounds",line:4.5};
 await archivePaperForecasts(d,{topTen:[nba,offensive]},now);
 const legs=[nba,offensive,defensive].map(r=>({...r,capturedAt:now,result:"unresolved",kind:"research"}));
 const state={rows:legs.map(r=>({...r})),topTenRows:legs.map(r=>({...r})),settledHistory:[]};
 const log={sport_key:nba.sport,player_id:nba.playerId,player_name:nba.player,games:[{
   event_id:nba.eventId,commence_time:nba.eventStart,status:"final",season_type:"regular",
   stats:{points:15,rebounds:8,offensive_rebounds:null,defensive_rebounds:5}}]};
 const key=JSON.stringify([nba.sport,"next",nba.playerId,"fixtureplayer"]);
 const kv=new Map([["prop-tracker/v1",state],["free-history/v1",[[key,{time:at-1000,log}]]],
   [studyKey,[{books:legs,probability:legs}]]]);
 kv.put=(k,v)=>kv.set(k,JSON.parse(v));
 await track(kv,{offers:[]},()=>assert.fail("unexpected lookup"),at,true,d,false);
 const latest=kv.get("prop-tracker/v1");
 assert.equal(latest.entryGrades[identity(legs[1])],undefined);
 assert.equal(latest.entryGrades[identity(legs[0])],"win");
 assert.equal(latest.entryGrades[identity(legs[2])],"win");
 for(const rows of [latest.rows,latest.topTenRows]){
   assert.equal(rows.find(r=>r.market==="Offensive rebounds").result,"unresolved");
   assert.equal(rows.find(r=>r.market==="Defensive rebounds").result,"win");
 }
 assert.equal(d.sqlite.prepare("SELECT result FROM pp_paper_latest_results WHERE market='Offensive rebounds'").get().result,null);
});

test("an independently recovered rolling log respects already-settled archive corrections",async()=>{
 const {recoverFromGameLogs}=await import("./paper-history-d1.js");
 const d=db(),at=now+96*3600000,stamp=at-1000;
 const row={...offer,result:"unresolved",capturedAt:now};
 const log={sport_key:offer.sport,player_id:offer.playerId,player_name:offer.player,games:[{
   event_id:offer.eventId,commence_time:offer.eventStart,team_abbr:"BOS",status:"final",season_type:"regular",stats:{shots_on_goal:3}
 }]};
 const key=JSON.stringify([offer.sport,"next",offer.playerId,"fixtureplayer"]);
 const kv=new Map([["free-history/v1",[[key,{time:stamp,log}]]]]);
 const run=async()=>recoverFromGameLogs(d,kv,[],at,settle,[row]);
 let result=await run();
 assert.equal(result.saved,0);assert.equal(result.updates.length,1);assert.equal(result.updates[0].row.actual,3);
 await archivePaperForecasts(d,{topTen:[offer]},now);
 await archivePaperSettlements(d,final,at-2000,settle);
 result=await run();assert.equal(result.saved,0);assert.equal(result.updates.length,1);
 const corrected={...final,stats:[{...final.stats[0],stat_value:1}]};
 await archivePaperSettlements(d,corrected,at-1000,settle);
 result=await run();assert.equal(result.saved,0);assert.equal(result.updates.length,0);
 assert.equal(d.sqlite.prepare("SELECT actual FROM pp_paper_latest_results").get().actual,1);
 assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_settlements").get().n,2);
 d.sqlite.close();
});

test("a corrected archived athlete grade vetoes pending sibling recovery from a conflicting cached log",async t=>{
 const {recoverFromGameLogs}=await import("./paper-history-d1.js");
 const cases=[
   {name:"correction exists at peer validation"},
   {name:"archived sibling is corrected after peer validation",concurrent:true},
   {name:"rolling-only sibling is corrected during an unrelated archive write",concurrent:true,rollingOnly:true},
 ];
 for(const {name,concurrent,rollingOnly} of cases)await t.test(name,async st=>{
   const d=db(),at=now+8*3600000;
   st.after(()=>d.sqlite.close());
   const pending={...offer,side:"LESS"};
   const teammate={...offer,playerId:"p2",player:"Teammate"};
   await archivePaperForecasts(d,{topTen:[offer]},now);
   assert.equal(await archivePaperSettlements(d,final,at-3000,settle),1);
   const corrected={...final,stats:[{...final.stats[0],stat_value:1}]};
   if(!concurrent)assert.equal(await archivePaperSettlements(d,corrected,at-2000,settle),1);
   await archivePaperForecasts(d,{topTen:rollingOnly?[teammate]:[pending,teammate]},now);
   const entries=[pending,teammate].map(row=>[
     JSON.stringify([row.sport,"next",row.playerId,row.player.toLowerCase().replaceAll(" ","")]),
     {time:at-1000,log:{sport_key:row.sport,player_id:row.playerId,player_name:row.player,games:[{
       event_id:row.eventId,commence_time:row.eventStart,status:"final",season_type:"regular",stats:{shots_on_goal:3}
     }]}}
   ]);
   const kv=new Map([["free-history/v1",entries]]);
   const target=concurrent?{...d,batch:stmts=>{
     d.sqlite.prepare(`INSERT INTO pp_paper_settlements
       SELECT prediction_key,?,1,'loss','official' FROM pp_paper_forecasts WHERE player_id=? AND side='MORE'`)
       .run(at-1,offer.playerId);
     return d.batch(stmts);
   }}:d;
   const result=await recoverFromGameLogs(target,kv,[],at,settle,[{...pending,capturedAt:now,result:"pending"}]);
   assert.equal(result.saved,1);
   assert.deepEqual(result.updates.map(({row})=>row.playerId),[teammate.playerId]);
   const latest=d.sqlite.prepare("SELECT player_id,side,actual,result FROM pp_paper_latest_results").all();
   assert.equal(latest.find(r=>r.player_id===offer.playerId&&r.side==="MORE").actual,1);
   assert.equal(latest.find(r=>r.player_id===offer.playerId&&r.side==="LESS")?.result,rollingOnly?undefined:null);
   assert.equal(latest.find(r=>r.player_id===teammate.playerId).actual,3);
 });
});

test("retained D1 replay withholds a stale athlete box after an archived correction",async()=>{
 const {replayCachedFinals}=await import("./nhl-recovery.js");
 const {retainFinal}=await import("./settled-history.js");
 const {paperReport}=await import("./paper-test.js");
 const d=db(),at=now+96*3600000;
 const sibling={...offer,market:"Assists",line:0.5};
 const teammate={...sibling,playerId:"p2",player:"Other Player"};
 await archivePaperForecasts(d,{topTen:[offer,sibling,teammate]},now);
 const corrected={...final,stats:[{...final.stats[0],stat_value:4}]};
 assert.equal(await archivePaperSettlements(d,corrected,at-1000,settle),1);
 const old={...final,stats:[...final.stats,{...final.stats[0],stat_type:"assists",stat_value:1},
   {player_id:teammate.playerId,player_name:teammate.player,stat_type:"assists",stat_value:2}]};
 const state={};
 assert.ok(retainFinal(state,old,{...offer,capturedAt:now},at-2000));
 const kv=new Map([["prop-tracker/v1",state]]);
 const before=await paperReport(d,at,kv);
 assert.deepEqual(before.grading.cachedFinals,{noFinal:0,noPlayer:0,nameConflict:0,missingStat:0,otherConflict:1,ready:1});
 assert.deepEqual(before.grading.overdueCachedFinals,before.grading.cachedFinals);
 assert.equal(await replayCachedFinals(d,kv,at),1);
 const rows=d.sqlite.prepare("SELECT player_id,market,result,actual FROM pp_paper_latest_results ORDER BY player_id,market").all();
 assert.deepEqual(rows.map(r=>[r.player_id,r.market,r.result,r.actual]),[
  ["p1","Assists",null,null],["p1","Shots on goal","win",4],["p2","Assists","win",2]
 ]);
 assert.equal(await replayCachedFinals(d,kv,at+1000),0);
 const after=await paperReport(d,at+61000,kv);
 assert.equal(after.grading.cachedFinals.ready,0);
 assert.equal(after.grading.cachedFinals.otherConflict,1);
 d.sqlite.close();
});

test("retained D1 replay blocks an athlete corrected between the peer read and the insert",async()=>{
 const {archiveRetainedPaperSettlements}=await import("./paper-history-d1.js");
 const d=db(),at=now+96*3600000;
 const sibling={...offer,market:"Assists",line:0.5};
 const teammate={...sibling,playerId:"p2",player:"Other Player"};
 await archivePaperForecasts(d,{topTen:[offer,sibling,teammate]},now);
 const old={...final,stats:[...final.stats,{...final.stats[0],stat_type:"assists",stat_value:1},
   {player_id:teammate.playerId,player_name:teammate.player,stat_type:"assists",stat_value:2}]};
 assert.equal(await archivePaperSettlements(d,final,at-2000,settle),1);
 const corrected={...final,stats:[{...final.stats[0],stat_value:4}]};
 let insertedCorrection=false;
 const racing={...d,batch:async stmts=>{
  if(!insertedCorrection){
   insertedCorrection=true;
   assert.equal(await archivePaperSettlements(d,corrected,at-1000,settle),1);
  }
  return d.batch(stmts);
 }};
 assert.equal(await archiveRetainedPaperSettlements(racing,old,at,settle),1);
 const rows=d.sqlite.prepare("SELECT player_id,market,result,actual FROM pp_paper_latest_results ORDER BY player_id,market").all();
 assert.deepEqual(rows.map(r=>[r.player_id,r.market,r.result,r.actual]),[
  ["p1","Assists",null,null],["p1","Shots on goal","win",4],["p2","Assists","win",2]
 ]);
 d.sqlite.close();
});

test("settled entry-study legs cannot displace an occupied pending grading lookup",async()=>{
 const {track}=await import("./pick-tracker.js");
 const {identity,studyKey}=await import("./entry-study.js");
 const hour=3600000,at=now+48*hour;
 for(const grade of ["win","loss","push","void","pending","unresolved","saved"]){
   const d=db();
   try{
     const primary={...offer,eventId:"regular",observedAt:iso(40*hour),eventStart:iso(41*hour),quoteExpiry:at};
     const leg={...offer,eventId:"older-entry",eventStart:iso(18*hour),capturedAt:now,
       result:grade==="saved"?"pending":grade};
     await archivePaperForecasts(d,{topTen:[primary]},at-8*hour);
     const state={rows:[],gradeTurn:1,logReplayTurn:1,
       entryGrades:grade==="saved"?{[identity(leg)]:"loss"}:{}};
     const kv=new Map([["prop-tracker/v1",state],[studyKey,[{books:[leg],probability:[leg]}]]]);
     kv.put=(k,v)=>kv.set(k,JSON.parse(v));
     const calls=[],snap={offers:[],checkedAt:new Date(at).toISOString()};
     await track(kv,snap,path=>{calls.push(path);return null;},at,true,d,true);
     const pending=["pending","unresolved"].includes(grade);
     assert.deepEqual(calls,["hockey_nhl/events/"+(pending?"older-entry":"regular")+"/stats"],grade);
     assert.equal(snap.models.gradingQueue.dueEvents,pending?2:1,grade);
   }finally{d.sqlite.close();}
 }
});

test("live exact finals report distinct new entry grades separately from cached and previously settled legs",async()=>{
 const {track}=await import("./pick-tracker.js");
 const {retainFinal}=await import("./settled-history.js");
 const {identity,studyKey}=await import("./entry-study.js");
 const d=db(),at=now+8*3600000;
 try{
   const cached={...offer,capturedAt:now,result:"pending"},
     live={...cached,market:"Goals",line:.5},prior={...cached,line:1.5},
     frozen={...cached,line:8.5,result:"loss"},missing={...cached,market:"Assists",line:.5};
   await archivePaperForecasts(d,{topTen:[live]},now);
   const state={rows:[],gradeTurn:1,logReplayTurn:1,entryGrades:{[identity(prior)]:"loss"}};
   assert.ok(retainFinal(state,final,cached,at-2000));
   const legs=[cached,live,prior,frozen,missing],kv=new Map([
     ["prop-tracker/v1",state],[studyKey,[{books:legs,probability:legs,balanced:legs}]]
   ]);
   kv.put=(k,v)=>kv.set(k,JSON.parse(v));
   const snap={offers:[],checkedAt:new Date(at).toISOString()},calls=[];
   const liveBox={...final,stats:[...final.stats,{...final.stats[0],stat_type:"goals",stat_value:1}]};
   await track(kv,snap,path=>{calls.push(path);return liveBox;},at,true,d,true);
   assert.deepEqual(calls,["hockey_nhl/events/game1/stats"]);
   assert.equal(snap.models.gradingQueue.cachedPairedRecovered,1);
   assert.equal(snap.models.gradingQueue.livePairedRecovered,1);
   assert.equal(kv.get("prop-tracker/v1").lastGradeRun.livePairedRecovered,1);
   assert.equal(kv.get("prop-tracker/v1").entryGrades[identity(live)],"win");
   assert.equal(kv.get("prop-tracker/v1").entryGrades[identity(missing)],undefined);
   const again={offers:[],checkedAt:new Date(at+1000).toISOString()};
   await track(kv,again,()=>assert.fail("no idle lookup"),at+1000,true,d,true);
   assert.equal(again.models.gradingQueue.livePairedRecovered,0);
 }finally{d.sqlite.close();}
});

test("cached grading quarantines ambiguous player appearances across exact logs, preserving unrelated athletes",async t=>{
 const {recoverFromGameLogs}=await import("./paper-history-d1.js");
 t.mock.method(globalThis,"fetch",()=>assert.fail("no provider lookup"));
 for(const collision of [
   {...offer,eventId:"competing-id"},
   {...offer,eventStart:iso(3600000+60000)}
 ])for(const split of [false,true]){
   const d=db(),at=now+8*3600000;
   const teammate={...offer,playerId:"p2",player:"Other Player"};
   await archivePaperForecasts(d,{topTen:[offer,collision,teammate]},now);
   const game=r=>({event_id:r.eventId,commence_time:r.eventStart,status:"final",season_type:"regular",stats:{shots_on_goal:3}});
   const item=(r,event,games)=>[JSON.stringify([r.sport,event,r.playerId,r.player.toLowerCase().replace(/ /g,"")]),
     {time:at-1000,log:{sport_key:r.sport,player_id:r.playerId,player_name:r.player,games}}];
   const entries=split?[item(offer,"next1",[game(offer)]),item(offer,"next2",[game(collision)])]:
      [item(offer,"next1",[game(offer),game(collision)])];
   entries.push(item(teammate,"next1",[game(teammate)]));
   const kv=new Map([["free-history/v1",entries]]);
   const recovered=await recoverFromGameLogs(d,kv,[],at,settle);
   assert.equal(recovered.saved,1);
   assert.deepEqual(d.sqlite.prepare("SELECT player_id,result FROM pp_paper_latest_results ORDER BY player_id,event_start,event_id").all()
     .map(r=>[r.player_id,r.result]),[["p1",null],["p1",null],["p2","win"]]);
   d.sqlite.close();
 }
});

test("cached final diagnostics and nightly replay exclude conflicting exact duplicate boxes",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider access"));
 const {retainFinal}=await import("./settled-history.js");
 const {replayCachedFinals}=await import("./nhl-recovery.js");
 const {paperReport}=await import("./paper-test.js");
 const d=db(),at=now+6*86400000,state={rows:[]};
 t.after(()=>d.sqlite.close());
 const independent={...offer,eventId:"independent"};
 await archivePaperForecasts(d,{topTen:[offer,independent]},now);
 assert(retainFinal(state,final,{...offer,capturedAt:now},at-2000));
 assert(retainFinal(state,{...final,id:independent.eventId},{...independent,capturedAt:now},at-2000));
 const duplicate=structuredClone(state.settledHistory.find(g=>g.eventId===offer.eventId));
 duplicate.observed=at-1000;duplicate.values[0][3]=1;
 state.settledHistory.push(duplicate);
 const kv=new Map([["prop-tracker/v1",state]]);
 const before=await paperReport(d,at,kv);
 assert.equal(before.grading.cachedFinals.ready,1);
 assert.equal(await replayCachedFinals(d,kv,at),1);
 assert.equal(d.sqlite.prepare("SELECT result FROM pp_paper_latest_results WHERE event_id=?").get(offer.eventId).result,null);
 assert.equal(d.sqlite.prepare("SELECT result FROM pp_paper_latest_results WHERE event_id=?").get(independent.eventId).result,"win");
});

test("identical duplicate final boxes preserve independent cached log recovery, contradictory copies veto it",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider access"));
 const {recoverFromGameLogs}=await import("./paper-history-d1.js");
 const {eventKey}=await import("./settled-history.js");
 const d=db(),at=now+8*3600000;
 t.after(()=>d.sqlite.close());
 await archivePaperForecasts(d,board,now);
 const prior={key:eventKey(offer),sport:offer.sport,eventId:offer.eventId,start:Date.parse(offer.eventStart),
   observed:at-3000,values:[[offer.playerId,"fixtureplayer","goals",1],[offer.playerId,"fixtureplayer","assists",2]]};
 const copy={...structuredClone(prior),observed:at-2000,values:[...prior.values].reverse()};
 const conflict={...structuredClone(prior),observed:at-1500,values:[],blockedPlayers:[offer.playerId]};
 const log={sport_key:offer.sport,player_id:offer.playerId,player_name:offer.player,games:[{
  event_id:offer.eventId,commence_time:offer.eventStart,status:"final",season_type:"regular",stats:{goals:1,assists:2,shots_on_goal:3}}]};
 const kv=new Map([["free-history/v1",[[JSON.stringify([offer.sport,"next",offer.playerId,"fixtureplayer"]),{time:at-1000,log}]]]]);
 assert.equal((await recoverFromGameLogs(d,kv,[prior,copy,conflict],at,settle)).saved,0);
 assert.equal((await recoverFromGameLogs(d,kv,[prior,copy],at,settle)).saved,3);
});

test("old archived games beyond 14 days recover inside the existing occupied free slot",async()=>{
 const {track}=await import("./pick-tracker.js");
 const d=db(),hour=3600000,t=now+21*24*hour;
 const recent={...offer,eventId:"recent",observedAt:new Date(t-8*hour).toISOString(),
   eventStart:new Date(t-7*hour).toISOString(),quoteExpiry:t-7*hour};
 await archivePaperForecasts(d,board,now);
 const kv=new Map();kv.put=(k,v)=>kv.set(k,JSON.parse(v));
 const calls=[];
 const lookup=async path=>{calls.push(path);return final;};
 await track(kv,{offers:[]},lookup,t,true,d,true);
 assert.equal(calls.length,0);
 await archivePaperForecasts(d,{topTen:[recent]},t-8*hour);
 await track(kv,{offers:[]},lookup,t+1,true,d,true);
 assert.deepEqual(calls,["hockey_nhl/events/game1/stats"]);
 assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_latest_results WHERE result IS NOT NULL").get().n,3);
 d.sqlite.close();
});
test("fresh exact cached log can recover 21-day-old forecasts without a lookup; 31-day age remains bounded",async()=>{
 const {recoverFromGameLogs}=await import("./paper-history-d1.js");
 for(const [days,expected] of [[21,3],[31,0]]){
   const d=db(),at=now+days*86400000;
   await archivePaperForecasts(d,board,now);
   const log={sport_key:offer.sport,player_id:offer.playerId,player_name:offer.player,games:[{
      event_id:offer.eventId,commence_time:offer.eventStart,status:"final",season_type:"regular",stats:{shots_on_goal:3}}]};
   const key=JSON.stringify([offer.sport,"next",offer.playerId,"fixtureplayer"]);
   const kv=new Map([["free-history/v1",[[key,{time:at-1000,log}]]]]);
   assert.equal((await recoverFromGameLogs(d,kv,[],at,settle)).saved,expected);
   d.sqlite.close();
 }
});

test("cached exact game-log recovery withholds an athlete whose final copies disagree on club or venue",async t=>{
  t.mock.method(globalThis,"fetch",()=>assert.fail("no provider lookup"));
  const {recoverFromGameLogs}=await import("./paper-history-d1.js");
  const at=now+8*3600000,teammate={...offer,playerId:"p2",player:"Other Player"};
  const game={event_id:offer.eventId,commence_time:offer.eventStart,status:"final",season_type:"regular",
    team_abbr:"BOS",is_home:true,opponent:"New York Rangers",stats:{shots_on_goal:3}};
  const entry=(r,event,games)=>[JSON.stringify([r.sport,event,r.playerId,r.player.toLowerCase().replace(/ /g,"")]),
    {time:at-1000,log:{sport_key:r.sport,player_id:r.playerId,player_name:r.player,games}}];
  for(const patch of [{team_abbr:"NYR"},{is_home:false},{opponent:"New York Islanders"},{opponent:"NYR"},{opponent:undefined},{team_abbr:"Boston Bruins"},{team_abbr:undefined}]){
    const d=db();await archivePaperForecasts(d,{topTen:[offer,teammate]},now);
    const disputed=patch.team_abbr==="NYR"||patch.is_home===false||patch.opponent==="New York Islanders";
    const copies=[entry(offer,"next1",[game]),entry(offer,"next2",[{...game,...patch}]),entry(teammate,"next1",[game])];
    const rec=await recoverFromGameLogs(d,new Map([["free-history/v1",copies]]),[],at,settle,[{...offer,capturedAt:now,result:"pending"}]);
    assert.equal(rec.saved,disputed?1:2);
    assert.equal(d.sqlite.prepare("SELECT result FROM pp_paper_latest_results WHERE player_id='p1'").get().result,disputed?null:"win");
    assert.equal(d.sqlite.prepare("SELECT result FROM pp_paper_latest_results WHERE player_id='p2'").get().result,"win");
    assert.equal(rec.updates.some(u=>u.row.playerId===offer.playerId),!disputed);
    d.sqlite.close();
  }
});

test("the immutable forecast archive rejects timezone-less source clocks instead of normalizing them to UTC",async()=>{
 const d=db();
 for(const patch of [{observedAt:offer.observedAt.slice(0,-1)},{eventStart:offer.eventStart.slice(0,-1)}])
   assert.equal(await archivePaperForecasts(d,{topTen:[{...offer,...patch}]},now),0);
 const quoted={...offer,observedAt:"2026-12-16T08:59:59.000-08:00",eventStart:"2026-12-16T10:00:00.000-08:00",
   quotes:[...offer.quotes,{...offer.quotes[0],book:"unknown-clock",at:offer.observedAt.slice(0,-1)}]};
 assert.equal(await archivePaperForecasts(d,{topTen:[quoted]},now),1);
 const saved=d.sqlite.prepare("SELECT observed_at,event_start,quotes_json FROM pp_paper_forecasts").get();
 assert.equal(saved.observed_at,offer.observedAt);
 assert.equal(saved.event_start,offer.eventStart);
 assert.equal(JSON.parse(saved.quotes_json).length,1);
 d.sqlite.close();
});

test("live final prioritizes present athletes beyond the bounded scan and preserves corrections",async t=>{
 const d=db(),at=now+7*3600000;
 t.after(()=>d.sqlite.close());
 for(let i=0;i<1030;i+=10){
  const rows=Array.from({length:10},(_,j)=>({...offer,playerId:"absent-"+(i+j),player:"Absent Player "+(i+j)}));
  assert.equal(await archivePaperForecasts(d,{topTen:rows},now),10);
 }
 assert.equal(await archivePaperForecasts(d,{topTen:[offer]},now+1000),1);
 const diag={};
 assert.equal(await archivePaperSettlements(d,final,at,settle,false,diag),1);
 assert.equal(diag.pending,1024);assert.equal(diag.missingPlayer,1023);
 assert.equal(d.sqlite.prepare("SELECT actual FROM pp_paper_latest_results WHERE player_id='p1'").get().actual,3);
 const corrected={...final,stats:[{...final.stats[0],stat_value:1}]};
 assert.equal(await archivePaperSettlements(d,corrected,at+1,settle),1);
 assert.equal(d.sqlite.prepare("SELECT result FROM pp_paper_latest_results WHERE player_id='p1'").get().result,"loss");
 assert.equal(d.sqlite.prepare("SELECT count(*) AS n FROM pp_paper_latest_results WHERE result IS NULL").get().n,1030);
 assert.equal(d.sqlite.prepare("SELECT count(*) AS n FROM pp_paper_settlements").get().n,2);
});

test("nightly replay can reach a gradeable game behind 5000 forecasts for an absent athlete", async t => {
  t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider request"));
  const {retainFinal}=await import("./settled-history.js");
  const {replayCachedFinals}=await import("./nhl-recovery.js");
  const d=db(),at=now+6*86400000,state={};
  const absent={...offer,playerId:"missing",eventId:"older"};
  const next={...offer,eventId:"next",eventStart:iso(7200000)};
  await archivePaperForecasts(d,{topTen:[absent,next]},now);

  // Distinct archived lines for a single player can saturate the candidate
  // limit even though the partial final contains no stats for that player.
  d.sqlite.exec(`WITH RECURSIVE sequence(n) AS (
    SELECT 1 UNION ALL SELECT n+1 FROM sequence WHERE n<4999
  ) INSERT INTO pp_paper_forecasts (
    prediction_key,sport,league,event_id,event_start,player_id,player,market,period,tier,
    side,line,observed_at,captured_at,model_version,market_probability,books,verified,rank,quotes_json
  ) SELECT 'fixture-'||n,sport,league,event_id,event_start,player_id,player,market,period,tier,
    side,line+n,observed_at,captured_at,model_version,market_probability,books,verified,rank,quotes_json
    FROM pp_paper_forecasts CROSS JOIN sequence WHERE event_id='older'`);
  assert(retainFinal(state,{...final,id:absent.eventId},{...absent,capturedAt:now},at-1));
  assert(retainFinal(state,{...final,id:next.eventId,commence_time:next.eventStart},{...next,capturedAt:now},at-1));
  const kv=new Map([["prop-tracker/v1",state]]);
  assert.equal(await replayCachedFinals(d,kv,at),1);
  assert.equal(await replayCachedFinals(d,kv,at+1),0);
  assert.deepEqual(d.sqlite.prepare("SELECT event_id,result FROM pp_paper_latest_results WHERE result IS NOT NULL").all()
    .map(({event_id,result})=>[event_id,result]),[["next","win"]]);
  d.sqlite.close();
});

test("overdue recovery uses its existing lookup for a missing exact final before an equally checked partial box", async () => {
  const {retainFinal}=await import("./settled-history.js");
  const {track}=await import("./pick-tracker.js");
  const d=db(),hour=3600000,at=now+100*hour,state={rows:[]};
  const partial={...offer,eventId:"partial",playerId:"absent"};
  const missing={...offer,eventId:"missing",eventStart:iso(2*hour)};
  const recent={...offer,eventId:"regular",observedAt:iso(92*hour),quoteExpiry:at,eventStart:iso(93*hour)};
  await archivePaperForecasts(d,{topTen:[partial,{...partial,line:3.5},missing]},now);
  await archivePaperForecasts(d,{topTen:[recent]},at-8*hour);
  assert(retainFinal(state,{...final,id:partial.eventId},{...partial,capturedAt:now},at-1));
  const kv=new Map([["prop-tracker/v1",state]]);
  kv.put=(key,value)=>kv.set(key,JSON.parse(value));
  const calls=[];
  const lookup=async path=>{
    calls.push(path);
    return {...final,id:missing.eventId,commence_time:missing.eventStart};
  };
  await track(kv,{offers:[]},lookup,at,true,d,true);
  assert.deepEqual(calls,["hockey_nhl/events/missing/stats"]);
  assert.equal(kv.get("prop-tracker/v1").lastBackfill.settled,1);
  assert.equal(d.sqlite.prepare("SELECT result FROM pp_paper_latest_results WHERE event_id='missing'").get().result,"win");
  assert.equal(d.sqlite.prepare("SELECT COUNT(*) n FROM pp_paper_latest_results WHERE event_id='partial' AND result IS NULL").get().n,2);
  d.sqlite.close();
});

test("scheduled paper receipt separates fresh inserts, exact repeats and ineligible rows",async()=>{
 const d=db();
 const nba={...offer,league:"NBA",sport:"basketball_nba",market:"Points"};
 const mixed={topTenByTier:{standard:[offer,nba,{...nba,eventId:"stale",observedAt:iso(-1800000)}],
   goblin:[{...offer,tier:"goblin",line:1.5}]}};
 await archivePaperForecasts(d,{topTen:[offer]},now-1);
 const receipt={};
 assert.equal(await archivePaperForecasts(d,mixed,now,receipt),2);
 assert.equal(receipt.supported,3);
 assert.deepEqual(receipt.cohorts,[
   {sport:"hockey_nhl",market:"Shots on goal",period:"Full game",tier:"standard",eligible:1,retained:1,inserted:0},
   {sport:"basketball_nba",market:"Points",period:"Full game",tier:"standard",eligible:1,retained:1,inserted:1},
   {sport:"hockey_nhl",market:"Shots on goal",period:"Full game",tier:"goblin",eligible:1,retained:1,inserted:1}
 ]);
 const retry={};
 assert.equal(await archivePaperForecasts(d,mixed,now+1,retry),0);
 assert.deepEqual(retry.cohorts,receipt.cohorts.map(row=>({...row,inserted:0})));
 assert.equal(d.sqlite.prepare("SELECT COUNT(*) AS n FROM pp_paper_forecasts").get().n,3);
 d.sqlite.close();
});
test("an unsuccessful or unconfirmed D1 receipt cannot report retained forecasts",async()=>{
 for(const response of [[{success:false,meta:{changes:0},results:[]}],
   [{success:true,meta:{changes:1},results:[]}], []]){
   const receipt={};
   const store={prepare:()=>({bind:()=>null}),batch:async()=>response};
   await assert.rejects(archivePaperForecasts(store,{topTen:[offer]},now,receipt));
   assert.equal(receipt.supported,1);
   assert.equal(receipt.cohorts[0].retained,null);
   assert.equal(receipt.cohorts[0].inserted,null);
 }
 const unbound={};
 assert.equal(await archivePaperForecasts(null,{topTen:[offer]},now,unbound),0);
 assert.equal(unbound.cohorts[0].retained,null);
});

test("live and retained final writes reject failed or unconfirmed D1 settlement receipts",async t=>{
 const {archiveRetainedPaperSettlements}=await import("./paper-history-d1.js");
 const d=db(),at=now+7*3600000;
 t.after(()=>d.sqlite.close());
 await archivePaperForecasts(d,board,now);
 for(const write of [archivePaperSettlements,archiveRetainedPaperSettlements]){
   for(const response of [[],[{success:false,meta:{changes:0}}],
     [{success:false,meta:{changes:3}}],[{success:true,meta:{}}],
     [{success:true,meta:{changes:4}}],[{success:true,meta:{changes:-1}}],
     [{success:true,meta:{changes:1.5}}],[{meta:{changes:0}},{meta:{changes:0}}]]){
     const broken={...d,batch:async()=>response};
     await assert.rejects(write(broken,final,at,settle),/settlement receipt/i);
     assert.equal(d.sqlite.prepare("SELECT count(*) n FROM pp_paper_settlements").get().n,0);
   }
   const repeat={...d,batch:async()=>[{success:true,meta:{changes:0}}]};
   assert.equal(await write(repeat,final,at,settle),0);
 }
 assert.equal(await archivePaperSettlements(d,final,at,settle),3);
 assert.equal(await archiveRetainedPaperSettlements(d,final,at+1,settle),0);
});

test("cached final replay reaches other markets and events behind 5000 incomplete forecasts for a known athlete", async t=>{
  t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider request"));
  const {retainFinal}=await import("./settled-history.js");
  const {replayCachedFinals}=await import("./nhl-recovery.js");
  const d=db(),at=now+6*86400000,state={};
  t.after(()=>d.sqlite.close());
  const incomplete={...offer,market:"Goals",eventId:"older"};
  const same={...offer,eventId:"older"};
  const next={...offer,eventId:"next",eventStart:iso(7200000)};
  await archivePaperForecasts(d,{topTen:[incomplete]},now);
  d.sqlite.exec(`WITH RECURSIVE sequence(n) AS (
    SELECT 1 UNION ALL SELECT n+1 FROM sequence WHERE n<4999
  ) INSERT INTO pp_paper_forecasts (
    prediction_key,sport,league,event_id,event_start,player_id,player,market,period,tier,
    side,line,observed_at,captured_at,model_version,market_probability,books,verified,rank,quotes_json
  ) SELECT 'known-incomplete-'||n,sport,league,event_id,event_start,player_id,player,market,period,tier,
    side,line+n,observed_at,captured_at,model_version,market_probability,books,verified,rank,quotes_json
    FROM pp_paper_forecasts CROSS JOIN sequence WHERE event_id='older'`);
  await archivePaperForecasts(d,{topTen:[same,next]},now+1);
  assert(retainFinal(state,{...final,id:same.eventId},{...same,capturedAt:now},at-1));
  assert(retainFinal(state,{...final,id:next.eventId,commence_time:next.eventStart},{...next,capturedAt:now},at-1));
  const kv=new Map([["prop-tracker/v1",state]]);
  assert.equal(await replayCachedFinals(d,kv,at),2);
  assert.equal(await replayCachedFinals(d,kv,at+1),0);
  const grades=d.sqlite.prepare("SELECT event_id,market,result,actual FROM pp_paper_latest_results WHERE result IS NOT NULL ORDER BY event_id").all();
  assert.deepEqual(grades.map(r=>[r.event_id,r.market,r.result,r.actual]),[
    ["next","Shots on goal","win",3],["older","Shots on goal","win",3]
  ]);
  assert.equal(d.sqlite.prepare("SELECT COUNT(*) AS n FROM pp_paper_latest_results WHERE result IS NULL").get().n,5000);
});
