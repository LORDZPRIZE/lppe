import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {start,report,paperReport} from "./paper-test.js";
import {archivePaperForecasts} from "./paper-history-d1.js";
import worker from "./lppe-api.js";
const iso=n=>new Date(start+n).toISOString(),now=start+100000;
const row={sport:"hockey_nhl",event_id:"e1",market:"Shots on goal",tier:"standard",captured_at:start,observed_at:iso(-1),event_start:iso(5000),p:.65,side:"MORE",line:2.5,books:2,verified:0,rank:1,result:"win",actual:3,graded_at:now};
test("first pick remains pending even when a later pick wins, with overlapping games excluded",()=>{
 const d=report([{...row,captured_at:start-1},row,{...row,event_id:"e2",result:null},{...row,event_id:"e2",rank:2}],now).tiers.standard;
 assert.equal(d.overlap,1);assert.equal(d.historical.primary.wins,1);assert.equal(d.forward.primary.pending,1);
 assert.equal(d.forward.primary.rate,null);assert.equal(d.forward.all.wins,1);
});
test("audits outcomes, timing, ties, tiers and scoring on graded games",()=>{
 const d=report([row,{...row,event_id:"b",side:"LESS",result:"loss"},{...row,event_id:"c",actual:1},{...row,event_id:"d",line:3,result:"push"},{...row,event_id:"e",result:"void",actual:null},{...row,tier:"demon"},{...row,captured_at:start+6000}],now);
 const p=d.tiers.standard.forward.primary;
 assert.equal(p.rate,.5);assert.equal(p.pending,1);assert.equal(p.voids,1);assert.equal(p.pushes,1);
 assert.equal(d.rejected,1);assert.equal(d.disputed,1);assert.equal(d.tiers.demon.forward.primary.wins,1);
 assert.ok(Math.abs(p.brier-.2725)<1e-9);assert.ok(p.interval[0]<.5&&p.interval[1]>.5);
 assert.equal(d.tiers.standard.forward.calibration[0].graded,2);
});
test("real archive migration, first capture, grade corrections, public routes and no provider access",async t=>{
 const sqlite=new DatabaseSync(":memory:");t.after(()=>sqlite.close());
 sqlite.exec(readFileSync(new URL("../research-history/0001-paper-archive.sql",import.meta.url),"utf8"));
 const db={prepare:sql=>({bind:(...p)=>({all:()=>({results:sqlite.prepare(sql).all(...p)}),run:()=>({meta:sqlite.prepare(sql).run(...p)})})}),batch:xs=>xs.map(x=>x.run())};
 const offer={...row,player:"Private fixture",playerId:"id1",eventId:"e1",league:"NHL",eventStart:row.event_start,observedAt:row.observed_at,quoteExpiry:start+2000,period:"Full game",consensus:{n:2,probability:.65}};
 t.mock.method(globalThis,"fetch",()=>assert.fail("provider access"));
 t.mock.method(Date,"now",()=>now);
 assert.equal(await archivePaperForecasts(db,{topTen:[offer]},start),1);
 assert.equal(await archivePaperForecasts(db,{topTen:[offer]},start+1),0);
 const grade=sqlite.prepare("INSERT INTO pp_paper_settlements SELECT prediction_key,?,?,?,NULL FROM pp_paper_forecasts");
 grade.run(now-1,1,"loss");grade.run(now,3,"win");
 const env={PRIZEPICKS_HISTORY_DB:db};
 const get=path=>worker.fetch(new Request("https://fixture.example"+path),env);
 const page=await get("/paper-test");assert.equal(page.status,200);
 assert.match(await page.text(),/100.0%/);
 const body=await (await get("/api/paper-test")).text();assert.doesNotMatch(body,/Private fixture|prediction_key|player_id/);
 assert.equal(JSON.parse(body).tiers.standard.forward.primary.wins,1);
 assert.equal((await paperReport(db,now)).tiers.standard.forward.primary.losses,0);
 assert.equal((await worker.fetch(new Request("https://fixture.example/api/paper-test"),{})).status,503);
});
import {track} from "./pick-tracker.js";
test("D1-only alternate games share one scheduled free lookup, cooldown and final grading",async()=>{
 const sqlite=new DatabaseSync(":memory:");
 sqlite.exec(readFileSync(new URL("../research-history/0001-paper-archive.sql",import.meta.url),"utf8"));
 const db={prepare:sql=>({bind:(...p)=>({all:()=>({results:sqlite.prepare(sql).all(...p)}),run:()=>({meta:sqlite.prepare(sql).run(...p)})})}),batch:xs=>xs.map(x=>x.run())};
 const offer={...row,tier:"demon",player:"Test Player",playerId:"id1",eventId:"e1",league:"NHL",eventStart:row.event_start,observedAt:row.observed_at,quoteExpiry:start+2000,period:"Full game",consensus:{n:2,probability:.65}};
 await archivePaperForecasts(db,{topTenByTier:{demon:[offer]}},start);
 const kv=new Map();kv.put=(k,v)=>kv.set(k,JSON.parse(v));
 const calls=[],time=start+7*3600000;
 const lookup=async path=>{calls.push(path);return calls.length===1?null:{id:"e1",sport_key:row.sport,commence_time:row.event_start,status:"final",stats:[{player_id:"id1",player_name:"Test Player",stat_type:"shots_on_goal",stat_value:4}]}};
 const run=(at,free)=>track(kv,{offers:[],checkedAt:new Date(at).toISOString()},lookup,at,true,db,free);
 await run(time,false);assert.equal(calls.length,0);
 await run(time,true);await run(time+900000,true);assert.equal(calls.length,1);
 await run(time+7*3600000,true);assert.equal(calls.length,2);
 assert.equal(sqlite.prepare("SELECT result FROM pp_paper_latest_results").get().result,"win");
 sqlite.close();
});
test("Worker renders the independent rolling sample even with an empty D1 cohort",async t=>{
 t.mock.method(Date,"now",()=>now);
 const env={PRIZEPICKS_HISTORY_DB:{prepare:()=>({bind:()=>({all:()=>({results:[]})})})},
 PRIZEPICKS_BOARD:{get:k=>k==="prop-tracker/v1"?{topTenRows:[{sport:"hockey_nhl",eventId:"x",league:"NHL",market:"Shots on goal",side:"MORE",line:2.5,consensus:.65,capturedAt:start,eventStart:iso(5000),observedAt:iso(-1),result:"win",actual:3,gradedAt:now}]}:null}};
 const page=await worker.fetch(new Request("https://fixture.example/paper-test"),env);
 const html=await page.text();
 assert.match(html,/Separate 30-day Standard tracker/);
 assert.match(html,/1 wins · 0 losses/);
 assert.match(html,/Awaiting first capture/);
});

import {calibrationStudy,calibrationStart} from "./paper-test.js";
import {validateHistory} from "./prop-validation.js";
const sampleGame=(i,win=false)=>{
 const at=calibrationStart+i*86400000;
 return {...row,event_id:String(i),p:.7,captured_at:at,observed_at:new Date(at-1).toISOString(),
  event_start:new Date(at+60000).toISOString(),graded_at:at+120000,
  actual:win?3:1,result:win?"win":"loss"};
};
const warm=Array.from({length:10},(_,i)=>sampleGame(i-10));
const future=calibrationStart+200*86400000;

test("calibration fixes the first selection before grading and uses no future or simultaneous grades",()=>{
 const first=sampleGame(0),later={...first,rank:2};
 const study=rows=>calibrationStudy(rows,future);
 const result=study([...warm,first]);
 assert.equal(result.replay.n,0);assert.equal(result.forward.n,1);
 assert.equal(result.forward.trial.expected,.5);
 assert(result.forward.trial.brier<result.forward.market.brier);
 assert.deepEqual(study([later,...warm,{...first,result:null}]).forward.n,0);
 assert.equal(study([...warm,{...first,result:"void",actual:null},later]).forward.n,0);
 assert.equal(study([...warm,{...first,actual:4}]).forward.n,0);
 for(const patch of [{graded_at:first.captured_at},{graded_at:first.captured_at+1},{books:1},{line:3},
    {tier:"goblin"},{tier:"demon"},{observed_at:new Date(warm[0].captured_at+1).toISOString()}]){
   assert.equal(study([{...warm[0],...patch},...warm.slice(1),first]).forward.n,0);
 }
 assert.equal(study([...warm,sampleGame(0,true)]).forward.trial.expected,result.forward.trial.expected);
 assert.equal(study([...warm,{...first,event_id:warm[0].event_id}]).forward.games,0);
});
test("sports shrink toward the pool and the trial never sharpens a probability or changes a side",()=>{
 const rows=warm.map((r,i)=>sampleGame(i-10,i<7));
 const r=calibrationStudy([...rows,sampleGame(0)],future);
 assert(r.forward.trial.expected>=.5&&r.forward.trial.expected<=.7);
 assert.equal(r.forward.status,"collecting");
 assert.equal(r.live,false);
 const large=calibrationStudy([...warm,...Array.from({length:110},(_,i)=>sampleGame(i))],future);
 assert.equal(large.forward.n,110);
 assert.equal(large.forward.status,"keep_market"); // tying chance never passes
 assert.equal(large.forward.days,110);
 assert.equal(large.forward.sports,undefined);
 assert.equal(large.sports[0].forward.n,110);
});
test("existing market study cannot replace an unsettled first player with a later winner",()=>{
 const a={league:"NBA",market:"Points",period:"Full game",side:"MORE",kind:"lean",eventId:"1",tier:"standard",
  playerId:"a",observedAt:iso(-1),capturedAt:start,eventStart:iso(5000),line:1.5,consensus:.6,result:"pending"};
 const b={...a,playerId:"b",capturedAt:start+20,gradedAt:now,result:"win",actual:2};
 assert.deepEqual(validateHistory([b,a],now),[]);
 assert.equal(validateHistory([b,{...a,eventId:"2"}],now)[0].size,1);
});

test("calibration reports paired uncertainty by slate instead of claiming independent games",()=>{
 const single=calibrationStudy([...warm,sampleGame(0)],future).forward;
 assert.equal(single.uncertainty.market.brier.lower,null);
 assert.ok(single.uncertainty.market.brier.mean>0);
 const many=calibrationStudy([...warm,...Array.from({length:110},(_,i)=>sampleGame(i))],future).forward;
 assert.equal(many.days,110);
 assert.ok(Number.isFinite(many.uncertainty.market.brier.lower));
 assert.equal(many.uncertainty.chance.brier.mean,0);
 assert.equal(many.status,"keep_market");
});

test("later settlement revision does not erase the exact historical training information available at capture",()=>{
 const first=sampleGame(0),correctedAt=first.captured_at+180000;
 const original=warm[0],changed={...original,actual:3,result:"win",graded_at:correctedAt,
   settlement_history:JSON.stringify([{graded_at:original.graded_at,actual:original.actual,result:original.result},
      {graded_at:correctedAt,actual:3,result:"win"}])};
 const baseline=calibrationStudy([...warm,first],future).forward;
 const asOf=calibrationStudy([changed,...warm.slice(1),first],future).forward;
 assert.equal(asOf.n,1);
 assert.equal(asOf.trial.expected,baseline.trial.expected);
 assert.equal(asOf.readiness.pairs,1);
 const invalid=calibrationStudy([{...changed,settlement_history:"invalid"},...warm.slice(1),first],future).forward;
 assert.equal(invalid.n,0);
});
test("grading reports coverage and overdue gaps separately per sport",()=>{
 const t=start+100*3600000;
 const rows=[row,{...row,event_id:"other",sport:"football_nfl",result:null}];
 const g=report(rows,t).grading;
 assert.deepEqual(g.bySport,[{sport:"football_nfl",due:1,settled:0,pending:1,overdue:1},
  {sport:"hockey_nhl",due:1,settled:1,pending:0,overdue:0}]);
});
test("calibration distinguishes valid pushes, voids, and missing or inconsistent outcomes",()=>{
 const records=[...warm,sampleGame(0),{...sampleGame(1),sport:"football_nfl",market:"Sacks",result:"push",actual:2.5},
   {...sampleGame(2),result:"void",actual:null},{...sampleGame(3),result:null,actual:null},
   {...sampleGame(4),result:"void",actual:3}];
 const result=calibrationStudy(records,future).forward;
 assert.equal(result.n,1);
 assert.equal(result.pushes,1);
 assert.equal(result.voids,1);
 assert.equal(result.pending,2);
 assert.equal(result.coverage,.25); // pushes cannot establish a binary calibration sample
 assert.equal(result.status,"collecting");
});

test("paired calibration error separates opposite biases and excludes pending outcomes",()=>{
 const games=[...warm,sampleGame(0,true),{...sampleGame(1),p:.3},{...sampleGame(2),result:null}];
 const {market,trial,n}=calibrationStudy(games,future).forward;
 assert.equal(n,2);
 assert.ok(Math.abs(market.calibrationError-.3)<1e-10);
 assert.equal(trial.calibrationError,0);
 assert.equal(calibrationStudy(warm,future).forward.market.calibrationError,null);
});

import {recoverFromGameLogs} from "./paper-history-d1.js";
import {settle} from "./pick-tracker.js";
test("all 72 athlete logs survive three cache metadata rows during automatic recovery",async t=>{
 const sqlite=new DatabaseSync(":memory:");
 t.after(()=>sqlite.close());
 sqlite.exec(readFileSync(new URL("../research-history/0001-paper-archive.sql",import.meta.url),"utf8"));
 const db={prepare:sql=>({bind:(...p)=>({all:()=>({results:sqlite.prepare(sql).all(...p)}),run:()=>({meta:sqlite.prepare(sql).run(...p)})})}),batch:xs=>xs.map(x=>x.run())};
 const sport="basketball_nba",time=start+7*3600000;
 const offers=[0,1,71].map(i=>({...row,sport,league:"NBA",market:"Rebounds",player:"Player "+i,playerId:"p"+i,
   eventId:"e1",eventStart:row.event_start,observedAt:row.observed_at,quoteExpiry:start+2000,
   period:"Full game",consensus:{n:2,probability:.65}}));
 await archivePaperForecasts(db,{topTen:offers},start);
 const cache=Array.from({length:72},(_,i)=>[JSON.stringify([sport,"next","p"+i,"player"+i]),
   {time:time-1000+i,log:{sport_key:sport,player_id:"p"+i,player_name:"Player "+i,games:[
     {event_id:"e1",commence_time:row.event_start,status:"final",season_type:"regular",
      stats:{offensive_rebounds:1,defensive_rebounds:2}}]}}]);
 cache.push(["rolling",{samples:[]}],["lookup-failures",{items:[]}],["short-retries",{items:[]}]);
 const run=()=>recoverFromGameLogs(db,new Map([["free-history/v1",cache]]),[],time,settle);
 assert.equal((await run()).saved,3);
 assert.equal((await run()).saved,0);
 assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM pp_paper_latest_results WHERE result='win' AND actual=3").get().n,3);
});

test("cached evidence reconciles with validated pending and overdue cohorts",()=>{
 const hour=3600000,time=start+100*hour;
 const overdue={...row,result:null};
 const rejected={...overdue,event_id:"invalid",p:0};
 const disputed={...row,event_id:"disputed",actual:1};
 const recent={...overdue,event_id:"recent",event_start:iso(90*hour)};
 const {grading}=report([overdue,rejected,disputed,recent],time,[]);
 assert.equal(grading.pending,3);
 assert.equal(grading.cachedFinals.noFinal,3);
 assert.equal(grading.overdue,2);
 assert.equal(grading.overdueCachedFinals.noFinal,2);
});

test("cached log cannot supersede a grade committed after selection",async t=>{
 const sqlite=new DatabaseSync(":memory:");
 t.after(()=>sqlite.close());
 sqlite.exec(readFileSync(new URL("../research-history/0001-paper-archive.sql",import.meta.url),"utf8"));
 const db={prepare:sql=>({bind:(...p)=>({all:()=>({results:sqlite.prepare(sql).all(...p)}),run:()=>({meta:sqlite.prepare(sql).run(...p)})})}),batch:xs=>xs.map(x=>x.run())};
 const sport="basketball_nba",time=start+7*3600000;
 const offers=[0].map(i=>({...row,sport,league:"NBA",market:"Rebounds",player:"Player "+i,playerId:"p"+i,
   eventId:"e1",eventStart:row.event_start,observedAt:row.observed_at,quoteExpiry:start+2000,
   period:"Full game",consensus:{n:2,probability:.65}}));
 await archivePaperForecasts(db,{topTen:offers},start);
 const cache=Array.from({length:1},(_,i)=>[JSON.stringify([sport,"next","p"+i,"player"+i]),
   {time:time-1000+i,log:{sport_key:sport,player_id:"p"+i,player_name:"Player "+i,games:[
     {event_id:"e1",commence_time:row.event_start,status:"final",season_type:"regular",
      stats:{offensive_rebounds:1,defensive_rebounds:2}}]}}]);
 cache.push(["rolling",{samples:[]}],["lookup-failures",{items:[]}],["short-retries",{items:[]}]);
 const racing={...db,batch:xs=>{
   sqlite.prepare("INSERT INTO pp_paper_settlements SELECT prediction_key,?,1,'loss','official' FROM pp_paper_forecasts").run(time-1);
   return db.batch(xs);
 }};
 const result=await recoverFromGameLogs(racing,new Map([["free-history/v1",cache]]),[],time,settle);
 assert.deepEqual(result,{saved:0,updates:[]});
 assert.equal(sqlite.prepare("SELECT reason FROM pp_paper_latest_results").get().reason,"official");
 assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM pp_paper_settlements").get().n,1);
});

test("overdue final gaps separate invalid tuples, different starts and absent retained events",()=>{
 const hour=3600000,time=start+100*hour,old=Date.parse(row.event_start);
 const retained=(id,at,values)=>({key:JSON.stringify([row.sport,id,at]),sport:row.sport,eventId:id,start:at,observed:time-1,values});
 const good=[["nhl:1","Example Player","shots_on_goal",5]];
 const pending=["wrong-start","broken","absent","absent"].map((event_id,i)=>({...row,event_id,line:i+.5,result:null}));
 const {grading}=report(pending,time,[retained("wrong-start",old+hour,good),retained("broken",old,[null])]);
 assert.equal(grading.overdueCachedFinals.noFinal,4);
 assert.deepEqual(grading.overdueFinalGaps,{
   invalidExact:{events:1,forecasts:1},differentStart:{events:1,forecasts:1,byOffset:{
     within15Minutes:{events:0,forecasts:0},within3Hours:{events:1,forecasts:1},
     over3Hours:{events:0,forecasts:0},multipleStarts:{events:0,forecasts:0}
   }},notRetained:{events:1,forecasts:2}
 });
});

test("overdue audit keeps ambiguous starts separate and recognizes retained player conflicts",()=>{
 const hour=3600000,time=start+100*hour,old=Date.parse(row.event_start);
 const make=(eventId,at,more={})=>({key:JSON.stringify([row.sport,eventId,at]),sport:row.sport,eventId,
   start:at,observed:time-1,values:[["p2","Other Player","shots_on_goal",5]],...more});
 const rows=["ambiguous","near","far","conflict"].map(event_id=>({...row,event_id,player_id:"p1",player:"Fixture Player",result:null}));
 const {grading}=report(rows,time,[
   make("ambiguous",old+hour),make("ambiguous",old+2*hour),make("near",old+60000),make("far",old+4*hour),
   make("conflict",old,{blockedPlayers:["p1"]})
 ]);
 assert.deepEqual(grading.overdueFinalGaps.differentStart.byOffset,{
   within15Minutes:{events:1,forecasts:1},within3Hours:{events:0,forecasts:0},
   over3Hours:{events:1,forecasts:1},multipleStarts:{events:1,forecasts:1}
 });
 assert.equal(grading.overdueCachedFinals.otherConflict,1);
 assert.equal(grading.overdueCachedFinals.noPlayer,0);
 assert.equal(grading.overdueCachedFinals.ready,0);
});

test("archive grading and calibration reject numeric voids, noninteger clocks and non-postgame binary outcomes consistently",()=>{
 const time=start+100*3600000;
 const records=[
   {...row,event_id:"bad-void",result:"void",actual:3},
   {...row,event_id:"bad-clock",graded_at:String(now)},
   {...row,event_id:"at-tip",graded_at:Date.parse(row.event_start)},
   {...row,event_id:"valid-void",result:"void",actual:null},
   {...row,event_id:"valid-win"}
 ];
 const d=report(records,time);
 assert.equal(d.disputed,3);
 assert.equal(d.grading.pending,3);
 assert.equal(d.grading.graded,2);
 assert.equal(d.tiers.standard.forward.all.voids,1);
 assert.equal(d.tiers.standard.forward.all.wins,1);
 assert.equal(d.tiers.standard.forward.all.pending,3);
});

test("fixed cohort reconciliation treats an inconsistent numeric void as pending at the checkpoint",async()=>{
 const {checkpointCohort}=await import("./paper-test.js");
 const asOf=start+6*3600000;
 const draft={...row,prediction_key:"fixture",result:null,
   checkpoint_grade:JSON.stringify({result:"void",actual:3,graded_at:now})};
 const d=checkpointCohort([{...draft,result:"void",actual:3,graded_at:now}],asOf+1000,{asOf,due:1,pending:1});
 assert.equal(d.status,"reconstructed_from_timestamped_archive");
 assert.equal(d.stillPending,1);
 assert.equal(d.resolved,0);
 const valid={...draft,result:"void",actual:null,checkpoint_grade:JSON.stringify({result:"void",actual:null,graded_at:now})};
 const settled=checkpointCohort([valid],asOf+1000,{asOf,due:1,pending:0});
 assert.equal(settled.status,"reconstructed_from_timestamped_archive");
 assert.equal(settled.stillPending,0);
});

test("forward holdout audit separates a rejected prior record from valid prior exposure without changing the sample",async()=>{
 const badPrior={...row,event_id:"bad",captured_at:start-1,p:NaN};
 const validPrior={...row,event_id:"old",captured_at:start-1,tier:"goblin"};
 const later=[{...row,event_id:"bad"},{...row,event_id:"old"},{...row,event_id:"new"}];
 const d=report([badPrior,validPrior,{...badPrior,event_id:"unrelated"},...later],now);
 const standard=d.tiers.standard;
 assert.equal(standard.overlap,2);
 assert.equal(standard.overlapValidPrior,1);
 assert.equal(standard.overlapRejectedPrior,1);
 assert.equal(standard.forward.primary.total,1);
 assert.equal(standard.forward.primary.wins,1);
 const {paperPage}=await import("./paper-page.js");
 const html=paperPage(d,new URLSearchParams());
 assert.match(html,/1 with valid prior exposure/);
 assert.match(html,/1 quarantined by rejected prior records/);
 // A game with both valid and rejected prior records belongs to the valid
 // overlap category only, not both categories.
 const both=report([badPrior,{...badPrior,p:.6},...later],now).tiers.standard;
 assert.equal(both.overlapValidPrior,1);
 assert.equal(both.overlapRejectedPrior,0);
 assert.equal(both.overlap,1);
});

test("paper report distinguishes newly recovered entry-study legs from archive grades and old receipts",async()=>{
 const {paperPage}=await import("./paper-page.js");
 const d=report([row],now);
 d.lastGradeRun={at:now,status:"regular rotation",recovered:2,logRecovered:1,cachedTrackerRecovered:4,saved:3};
 assert.doesNotMatch(paperPage(d,new URLSearchParams()),/distinct entry-study legs recovered from cache/);
 d.lastGradeRun.cachedPairedRecovered=1;
 assert.match(paperPage(d,new URLSearchParams()),/1 distinct entry-study legs recovered from cache/);
 d.lastGradeRun.cachedPairedRecovered=0;
 assert.match(paperPage(d,new URLSearchParams()),/0 distinct entry-study legs recovered from cache/);
 assert.doesNotMatch(paperPage(d,new URLSearchParams()),/distinct entry-study legs newly graded from the live final/);
 d.lastGradeRun.livePairedRecovered=2;
 assert.match(paperPage(d,new URLSearchParams()),/2 distinct entry-study legs newly graded from the live final/);
 d.lastGradeRun.livePairedRecovered=0;
 assert.match(paperPage(d,new URLSearchParams()),/0 distinct entry-study legs newly graded from the live final/);
});

test("guarded shrinkage applies only with enough strictly earlier same-sport evidence",()=>{
 const losses=Array.from({length:20},(_,i)=>sampleGame(i-20));
 const first=sampleGame(0), winning=losses.map(r=>({...r,actual:3,result:"win"}));
 const run=rows=>calibrationStudy(rows,future).guardedTrial;
 const retrospective=run([...losses,first]).replay;
 assert.equal(retrospective.activation.graded,1);
 assert.equal(retrospective.activation.recorded,1);
 assert.ok(retrospective.trial.brier<retrospective.market.brier);
 assert.equal(run([...winning,first]).replay.activation.graded,0);
 assert.equal(run([...losses.slice(1),first]).replay.activation.graded,0);
 assert.equal(run([...losses.map(r=>({...r,sport:"football_nfl",market:"Receiving yards"})),first]).replay.activation.graded,0);
 assert.equal(run([...losses.map(r=>({...r,graded_at:first.captured_at})),first]).replay.activation.graded,0);
 assert.equal(run([...losses,first]).forward.n,0);
});
test("guarded shrinkage uses revision available as of capture and starts prospective reporting at fixed cutoff",()=>{
 const losses=Array.from({length:20},(_,i)=>sampleGame(i-20));
 const first=sampleGame(20), corrected=losses[0], revision=first.captured_at+100000;
 const late={...corrected,actual:3,result:"win",graded_at:revision,settlement_history:JSON.stringify([
  {graded_at:corrected.graded_at,actual:1,result:"loss"},{graded_at:revision,actual:3,result:"win"}
 ])};
 const output=calibrationStudy([...losses,first],future).guardedTrial;
 const changed=calibrationStudy([late,...losses.slice(1),first],future).guardedTrial;
 assert.equal(output.forward.n,1);
 assert.equal(output.forward.activation.graded,1);
 assert.deepEqual(output.forward,changed.forward);
 const held={...first,result:null,actual:null};
 const pending=calibrationStudy([...losses,held],future).guardedTrial.forward;
 assert.equal(pending.activation.recorded,1);assert.equal(pending.activation.graded,0);assert.equal(pending.pending,1);
 assert.equal(output.forward.status,"collecting");
});
test("guarded trial requires slate diversity and applies known retractions before prediction",()=>{
 const losses=Array.from({length:20},(_,i)=>sampleGame(i-20));
 const first=sampleGame(20);
 const concentrated=losses.map((r,i)=>{const at=first.captured_at-86400000+i*60000;
  return {...r,captured_at:at,observed_at:new Date(at-1).toISOString(),event_start:new Date(at+60000).toISOString(),graded_at:at+120000};
 });
 const run=rows=>calibrationStudy(rows,future).guardedTrial.forward;
 assert.equal(run([...concentrated,first]).activation.recorded,0);
 const prior=losses[0],retraction=first.captured_at-1000;
 const voided={...prior,actual:null,result:"void",graded_at:retraction,settlement_history:JSON.stringify([
  {graded_at:prior.graded_at,actual:1,result:"loss"},{graded_at:retraction,actual:null,result:"void"}
 ])};
 assert.equal(run([voided,...losses.slice(1),first]).activation.recorded,0);
 assert.equal(run([...losses,first]).trial.expected,.6);
 assert.equal(run([...losses,first]).market.expected,.7);
});

test("paper report quarantines ambiguous clocks without releasing the original holdout",()=>{
 const prior={...row,captured_at:start-1000,observed_at:iso(-1001).slice(0,-1)};
 const valid={...row,observed_at:row.observed_at.replace("Z","+00:00")};
 const badObserved={...row,event_id:"ambiguous-observation",observed_at:row.observed_at.slice(0,-1)};
 const badStart={...row,event_id:"ambiguous-start",event_start:row.event_start.slice(0,-1)};
 const result=report([prior,valid,badObserved,badStart],now+6*3600000);
 assert.equal(result.rejected,3);
 assert.equal(result.grading.due,1);
 assert.equal(result.tiers.standard.overlapRejectedPrior,1);
 assert.equal(result.tiers.standard.forward.primary.wins,0);
});

test("direct calibration excludes ambiguous pregame source and event timestamps",()=>{
 const valid=sampleGame(0);
 const badObserved=sampleGame(1,true),badStart=sampleGame(2,true);
 badObserved.observed_at=badObserved.observed_at.slice(0,-1);
 badStart.event_start=badStart.event_start.slice(0,-1);
 const result=calibrationStudy([...warm,valid,badObserved,badStart],future);
 assert.equal(result.forward.games,1);
 assert.equal(result.forward.n,1);
});

test("overdue evidence distinguishes rejected legacy player stats from absent players",()=>{
 const time=start+100*3600000,tip=Date.parse(row.event_start),sport="basketball_nba",event_id="legacy-conflict";
 const base={...row,sport,event_id,market:"Points",result:null};
 const forecasts=[{...base,player_id:"p1",player:"Fixture Player"},{...base,player_id:"p2",player:"Teammate"},{...base,player_id:"p3",player:"Absent Player"}];
 const box={sport,eventId:event_id,key:JSON.stringify([sport,event_id,tip]),start:tip,observed:time-1,values:[
  ["p1","Fixture Player","points",8],["p1","Fixture Player","points",9],["p2","Teammate","points",13]
 ]};
 const summary=report(forecasts,time,[box]).grading.overdueCachedFinals;
 assert.deepEqual(summary,{noFinal:0,noPlayer:1,nameConflict:0,missingStat:0,otherConflict:1,ready:1});
});
