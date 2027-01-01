import test from "node:test";
import assert from "node:assert/strict";
import {assessOffers} from "./prop-evidence.js";
import {confirmed} from "./sport-checks.js";
import worker,{PrizePicksRefresh} from "./lppe-api.js";
import {collectFreeBoard,recheckRetainedAvailability,recheckLateSupplementalNBA,applyLateSupplementalNBA,combinedFeed} from "./free-board.js";
const now=Date.parse("2026-12-26T02:45:05Z"),iso=d=>new Date(now+d).toISOString(),slot=Math.floor(now/900000)*900000;
const providerStart=iso(55*60000),scheduledStart=iso(45*60000);
const pid="nba:123",eid="provider-event",athlete="Fixture Player";
const line={league:"NBA",eventId:eid,playerId:pid,player:athlete,team:"DEN",opponent:"GSW",eventStart:providerStart,observedAt:iso(-1000),
  period:"Full game",market:"Points",line:20.5,id:"projection",sides:[{side:"more",tier:"standard"}]};
const game={id:"espn-event",start:scheduledStart,teams:["DEN","GSW"]};
const player={id:"espn-123",player:athlete,team:"DEN",games:Array.from({length:6},(_,i)=>({date:iso(-(i+1)*86400000),minutes:32,starter:true,values:[28,5,4,1]}))};
const quotes=["draftkings","fanduel"].flatMap(book=>["MORE","LESS"].map(side=>({player:athlete,eventId:eid,eventStart:providerStart,period:"Full game",
  market:"Points",line:20.5,bookmakerKey:book,side,americanOdds:side==="MORE"?-180:155,updatedAt:iso(-1000),homeTeam:"DEN",awayTeam:"GSW"})));
const clearance={eventId:eid,eventStart:providerStart,playerId:pid,club:"DEN",until:now+1700000,source:"Confirmed starter"};
const base={schedule:[game],players:[player],availability:{checkedAt:iso(-1000),reports:[]},quotes};
test("exact direct roster clearance survives the independently matched NBA schedule clock without re-dating evidence",()=>{
  const row=assessOffers([line],{...base,directAvailability:clearance},now)[0];
  assert.equal(row.availableUntil,clearance.until);
  assert.equal(row.start,Date.parse(scheduledStart));
  assert.ok(!row.decisions[0].blockers?.includes("availability_unverified"));
  for(const patch of [{playerId:"wrong"},{eventId:"wrong"},{eventStart:iso(56*60000)},{club:"GSW"},{until:now-1},
    {until:now+1800001},{reason:"availability_hold"},{source:"Expected starter"}]){
    assert.equal(assessOffers([line],{...base,directAvailability:{...clearance,...patch}},now)[0].availableUntil,0);
  }
  assert.equal(assessOffers([line],{...base,schedule:[game,{...game,id:"other"}],directAvailability:clearance},now)[0].decisions[0].reason,"ambiguous_matchup");
  assert.equal(assessOffers([line],{...base,schedule:[{...game,start:iso(30*60000)}],directAvailability:clearance},now)[0].decisions[0].reason,"ambiguous_matchup");
  const held={...base,directAvailability:clearance,gameReports:[{id:player.id,player:athlete,team:"DEN",eventStart:scheduledStart,status:"Out",updatedAt:iso(-2000)}]};
  assert.equal(assessOffers([line],held,now)[0].availableUntil,0);
  assert.equal(assessOffers([line],held,now)[0].decisions[0].reason,"availability_hold");
});
function nbaFixture(records=[],rosterStatus="confirmed"){
 const kv=new Map(),storage=new Map(),calls=[];
 storage.put=storage.set;storage.transaction=async fn=>fn(storage);
 const sport="basketball_nba";
 const market=(key,point)=>({key,last_update:iso(-1000),outcomes:["Over","Under"].map(name=>({description:athlete,player_id:pid,point,
  price:name==="Over"?-180:155,book_outcome_id:name+key,dfs_odds_type:"standard",name}))});
 const odds=[{id:eid,sport_key:sport,commence_time:providerStart,home_team:"Denver Nuggets",away_team:"Golden State Warriors",
   bookmakers:["prizepicks","fanduel","draftkings"].map(key=>({key,title:key,markets:[market("player_points",20.5),market("player_blocks",0.5)]}))}];
 const roster={games:[{event_id:eid,commence_time:providerStart,teams:[{team_abbr:"DEN",status:rosterStatus,updated_at:iso(-10000),
   players:[{player_id:pid,player_name:athlete,status:rosterStatus,role:"starter"}]}]}]};
 kv.set("availability/live/v1/"+Math.floor(now/900000),{observedAt:iso(-1000),reports:{nba:{status:"ok",records}}});
 kv.set("free-roster/v1/"+sport,roster);
 const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async k=>kv.get(k),put:async(k,v)=>kv.set(k,JSON.parse(v))}};
 const fetch=async url=>{const path=new URL(url).pathname;calls.push(path);assert.equal(path,"/v1/sports/"+sport+"/odds");return Response.json(odds)};
 return {env,storage,fetch,calls,kv};
}
test("scheduled NBA collector keeps a direct positive result and respects canonical-game negative evidence across all markets",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 for(const held of [false,true]){
  const f=nbaFixture();t.mock.method(globalThis,"fetch",f.fetch);
  const gameReports=held?[{id:player.id,player:athlete,team:"DEN",eventStart:scheduledStart,status:"Out",updatedAt:iso(-2000)}]:[];
  const result=await collectFreeBoard(f.env,slot,async()=>({...base,gameReports}),f.storage,null,{only:"nba",oddsOnly:true});
  assert.equal(f.calls.length,1);
  const more=result.offers.find(o=>o.market==="Points"&&o.side==="MORE");
  assert.ok(more);
  if(held){
    assert.ok(result.offers.every(o=>o.blockers.includes("availability_hold")&&!o.confirmedUntil&&!o.score));
  }else{
    assert.equal(more.confirmedUntil,now+1790000);
    assert.ok(!more.blockers?.includes("availability_unverified"));
  }
 }
});

test("explicit NBA official clearance can use only the independently matched tip and still refuses uncertain or conflicting reports",async t=>{
 const report={athlete:athlete,athleteId:pid,team:"DEN",status:"Available",statusCategory:"available",eventId:eid,sourceUpdatedAt:iso(-2000),
   official:{status:"Available",game:scheduledStart,at:iso(-2000)}};
 const reports={status:"ok",observedAt:iso(-1000),records:[report]};
 assert.equal(confirmed(line,null,reports,now).until,undefined);
 assert.equal(confirmed(line,null,reports,now,{officialGameStart:scheduledStart}).until,now+1798000);
 assert.equal(confirmed(line,null,reports,now,{officialGameStart:iso(20*60000)}).until,undefined);
 assert.equal(confirmed(line,null,{...reports,records:[{...report,official:{...report.official,status:"Questionable"}}]},now,{officialGameStart:scheduledStart}).until,undefined);
 assert.equal(confirmed(line,null,{...reports,records:[{...report,athleteId:"wrong-id"}]},now,{officialGameStart:scheduledStart}).until,undefined);
 t.mock.timers.enable({apis:["Date"],now});
 const f=nbaFixture([report],"expected");t.mock.method(globalThis,"fetch",f.fetch);
 const result=await collectFreeBoard(f.env,slot,async()=>base,f.storage,null,{only:"nba",oddsOnly:true});
 assert.equal(f.calls.length,1);
 assert.equal(result.offers.find(o=>o.market==="Points"&&o.side==="MORE").confirmedUntil,now+1798000);
});

test("retained NBA offers honor the independently mapped official game on read and scheduled rechecks",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const report={athlete:athlete,athleteId:pid,team:"DEN",status:"Available",statusCategory:"available",eventId:eid,sourceUpdatedAt:iso(-2000),
   official:{status:"Available",game:scheduledStart,at:iso(-2000)}};
 const prior={...line,sport:"basketball_nba",tier:"standard",side:"MORE",books:2,
   quoteExpiry:now+600000,blockers:["availability_unverified"],
   availabilityContext:{homeName:"Denver Nuggets",awayName:"Golden State Warriors",officialGameStart:scheduledStart}};
 const f=nbaFixture([report],"expected");
 const fresh=await recheckRetainedAvailability(f.env,[prior],now,new Set([prior]));
 assert.equal(fresh[0].confirmedUntil,now+1798000);
 assert.equal(fresh[0].score,undefined);
 const adverse=nbaFixture([{...report,official:{...report.official,status:"Out"}}],"expected");
 const held=await recheckRetainedAvailability(adverse.env,fresh,now);
 assert.equal(held[0].confirmedUntil,undefined);
 assert.ok(held[0].blockers.includes("availability_hold"));
});

test("exact independent NBA game report confirms supported and research-only markets without promoting research",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const report={id:player.id,player:athlete,team:"DEN",eventStart:scheduledStart,status:"Active",updatedAt:iso(-2000)};
 const read=async (gameReports,records=[],rosterStatus="expected",context=base)=>{
  const f=nbaFixture(records,rosterStatus);t.mock.method(globalThis,"fetch",f.fetch);
  const result=await collectFreeBoard(f.env,slot,async()=>({...context,gameReports}),f.storage,null,{only:"nba",oddsOnly:true});
  assert.equal(f.calls.length,1);
  return result.offers;
 };
 const offers=await read([report]);
 const points=offers.find(o=>o.market==="Points"&&o.side==="MORE");
 const blocks=offers.find(o=>o.market==="Blocks"&&o.side==="MORE");
 assert.ok(points&&blocks);
 assert.equal(points.confirmedUntil,now+1798000);
 assert.equal(blocks.confirmedUntil,now+1798000);
 assert.ok(!blocks.blockers.includes("availability_unverified"));
 assert.ok(blocks.blockers.includes("research_market_unvalidated"));
 assert.equal(blocks.score,undefined);
 // Cross-source research evidence must not be treated as direct provider
 // ID proof capable of overturning a previously retained injury hold.
 assert.equal(blocks.clearanceEvidenceAt,undefined);
 for(const patch of [{id:"wrong"},{team:"GSW"},{player:"Somebody Else"},{eventStart:iso(44*60000)},
   {updatedAt:iso(-1800001)},{updatedAt:iso(1000)},{status:"Expected"}]){
  const rows=await read([{...report,...patch}]);
  assert.ok(rows.every(o=>!o.confirmedUntil));
 }
 const held=await read([report,{...report,status:"Out"}]);
 assert.ok(held.every(o=>!o.confirmedUntil&&o.blockers.includes("availability_hold")));
 const undated=await read([report,{...report,status:"Out",updatedAt:undefined}]);
 assert.ok(undated.every(o=>!o.confirmedUntil&&o.blockers.includes("availability_hold")));
 for(const patch of [{updatedAt:iso(-1800000)},{eventStart:iso(60*60000)},
   {updatedAt:"invalid",id:"other"},{eventStart:scheduledStart.replace(/Z$/,""),updatedAt:"invalid"}]){
  const rows=await read([report,{...report,status:"Out",...patch}]);
  assert.ok(rows.every(o=>o.confirmedUntil>now&&!o.blockers.includes("availability_hold")),JSON.stringify(patch));
 }
 const heldByRoster=await read([report],[],"out");
 assert.ok(heldByRoster.every(o=>!o.confirmedUntil&&o.blockers.includes("availability_hold")));
 const conflicting=await read([report,{...report,id:"competing"}]);
 assert.equal(conflicting.find(o=>o.market==="Blocks").confirmedUntil,undefined);
 const ambiguous=await read([report],[],"expected",{...base,players:[player,{...player,id:"other"}]});
 assert.ok(ambiguous.every(o=>!o.confirmedUntil));
});

test("confirmed five with independent athlete IDs qualifies both NBA market types but only for the exact game",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const names=[athlete,"Two","Three","Four","Five"];
 const starters={team:"DEN",eventId:game.id,start:scheduledStart,checkedAt:iso(-3000),starters:names,
  starterIds:names.map((player,i)=>({player,id:i?String(i):"espn-123"}))};
 const read=async (rows,gameReports=[],records=[],status="expected")=>{
  const f=nbaFixture(records,status);t.mock.method(globalThis,"fetch",f.fetch);
  const result=await collectFreeBoard(f.env,slot,async()=>({...base,starters:rows,gameReports}),f.storage,null,{only:"nba",oddsOnly:true});
  assert.equal(f.calls.length,1);
  return result.offers;
 };
 const offers=await read([starters]);
 assert.ok(offers.length>=4);
 assert.ok(offers.every(o=>o.confirmedUntil===now+1797000));
 const blocks=offers.find(o=>o.market==="Blocks");
 assert.equal(blocks.clearance,"Confirmed starter");
 assert.ok(blocks.blockers.includes("research_market_unvalidated"));
 assert.equal(blocks.score,undefined);
 assert.equal(blocks.clearanceEvidenceAt,undefined);
 for(const patch of [{eventId:"wrong"},{start:iso(44*60000)},{checkedAt:iso(-1800001)},
   {checkedAt:iso(1000)},{team:"GSW"},{starterIds:undefined},
   {starterIds:starters.starterIds.map((p,i)=>i===0?{...p,id:"wrong"}:p)},
   {starterIds:starters.starterIds.map((p,i)=>i===1?{...p,id:"espn-123"}:p)}]){
  assert.ok((await read([{...starters,...patch}])).every(o=>!o.confirmedUntil));
 }
 assert.ok((await read([starters,starters])).every(o=>!o.confirmedUntil));
 const held=await read([starters],[{id:player.id,player:athlete,team:"DEN",eventStart:scheduledStart,status:"Out",updatedAt:iso(-2000)}]);
 assert.ok(held.every(o=>!o.confirmedUntil&&o.blockers.includes("availability_hold")));
 assert.ok((await read([starters],[],[],"out")).every(o=>!o.confirmedUntil));
});

test("late scheduled supplemental NBA confirmation reuses the exact cached side only, with no odds fetch or verified-score promotion",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const f=nbaFixture([],"expected");t.mock.method(globalThis,"fetch",f.fetch);
 const result=await collectFreeBoard(f.env,slot,async()=>base,f.storage,null,{only:"nba",oddsOnly:true});
 const points=result.offers.filter(o=>o.market==="Points");
 assert.ok(points.length>=2);
 assert.ok(points.every(o=>o.availabilityContext.nbaIdentity.eventId===game.id&&o.availabilityContext.nbaIdentity.athleteId===player.id));
 const snapshot={slot,checkedAt:iso(-1000),evidenceMeasuredAt:now-500,offers:points};
 f.kv.set("free-board/v1",snapshot);
 const report={id:player.id,player:athlete,team:"DEN",eventStart:scheduledStart,status:"Active",updatedAt:iso(-2000)};
 let calls=0;
 const load=async()=>{calls++;return {...base,starters:[],gameReports:[report]};};
 await recheckLateSupplementalNBA(f.env,load,now);
 assert.equal(calls,1);
 assert.equal(f.calls.length,1); // only original fixture collection odds call; late pass no external fetch.
 const rows=structuredClone(points);
 const receipt=await applyLateSupplementalNBA(f.env,snapshot,rows,now);
 assert.equal(receipt.applied.size,points.length);
 assert.ok(rows.every(o=>o.confirmedUntil===now+1798000&&o.clearance==="Game report available"&&
  !o.blockers.includes("availability_unverified")&&o.blockers.includes("full_reassessment_required")&&!o.score));
 assert.deepEqual(f.kv.get("free-board/v1"),snapshot);
 for(const patch of [{line:25.5},{side:"OTHER"},{playerId:"other"},{observedAt:iso(-2000)},{eventId:"other"},
   {quoteExpiry:now-1},{team:"GSW"},{blockers:["availability_hold"]}]){
  const changed=[{...points[0],...patch}];
  await applyLateSupplementalNBA(f.env,snapshot,changed,now);
  assert.ok(!changed[0].confirmedUntil);
 }
 const superseded=structuredClone(points);
 await applyLateSupplementalNBA(f.env,{...snapshot,evidenceMeasuredAt:now},superseded,now);
 assert.ok(superseded.every(o=>!o.confirmedUntil));
 const served=await combinedFeed(f.env,()=>assert.fail("no native read"),now);
 assert.equal(served.historyStats.lateNBA.confirmed,points.length);
 assert.ok(served.offers.every(o=>!o.score));
 // A subsequent fresh adverse report must revoke the overlay in public reads.
 f.kv.set("availability/live/v1/"+Math.floor(now/900000),{observedAt:iso(0),reports:{nba:{status:"ok",records:[{athlete,athleteId:pid,team:"DEN",status:"Out",statusCategory:"out",eventId:eid}]}}});
 const held=await combinedFeed(f.env,()=>assert.fail(),now);
 assert.equal(held.historyStats.lateNBA.confirmed,0);
 assert.ok(held.offers.every(o=>!o.confirmedUntil&&o.blockers.includes("availability_hold")));
});

test("late supplemental NBA confirmation refuses stale or conflicting source observations and holds",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const report={id:player.id,player:athlete,team:"DEN",eventStart:scheduledStart,status:"Active",updatedAt:iso(-2000)};
 const scenarios=[
  {ctx:{...base,starters:[],gameReports:[]}},
  {ctx:{...base,starters:[],gameReports:[report],availability:{...base.availability,checkedAt:iso(-1800001)}}},
  {ctx:{...base,starters:[],gameReports:[{...report,id:"wrong"}]}},
  {ctx:{...base,starters:[],gameReports:[report,{...report,status:"Out"}]}},
  {ctx:{...base,starters:[],gameReports:[report]},wrongClub:true},
  {ctx:{...base,starters:[],gameReports:[report]},staleInjuries:true}
 ];
 for(const {ctx,wrongClub,staleInjuries} of scenarios){
  const f=nbaFixture([],"expected");t.mock.method(globalThis,"fetch",f.fetch);
  const result=await collectFreeBoard(f.env,slot,async()=>base,f.storage,null,{only:"nba",oddsOnly:true});
  const snapshot={slot,checkedAt:iso(-1000),evidenceMeasuredAt:now-500,offers:result.offers};
  f.kv.set("free-board/v1",snapshot);
  if(wrongClub)f.kv.get("free-roster/v1/basketball_nba").games[0].teams[0].team_abbr="GSW";
  if(staleInjuries)f.kv.get("availability/live/v1/"+Math.floor(now/900000)).observedAt=iso(-1800001);
  await recheckLateSupplementalNBA(f.env,async()=>ctx,now);
  const rows=structuredClone(snapshot.offers);
  await applyLateSupplementalNBA(f.env,snapshot,rows,now);
  assert.ok(rows.every(o=>!o.confirmedUntil));
  assert.equal(f.calls.length,1);
 }
});

test("existing late cron reads only free ESPN and NBA official evidence for unresolved supplemental NBA sides",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const f=nbaFixture([],"expected");t.mock.method(globalThis,"fetch",f.fetch);
 const result=await collectFreeBoard(f.env,slot,async()=>base,f.storage,null,{only:"nba",oddsOnly:true});
 const snapshot={slot,checkedAt:iso(-1000),evidenceMeasuredAt:now-500,offers:result.offers};
 f.kv.set("free-board/v1",snapshot);
 f.env.PRIZEPICKS_BOARD.getWithMetadata=async()=>({value:null,metadata:null});
 const names=[athlete,"Two","Three","Four","Five"];
 const starters={team:"DEN",eventId:game.id,start:scheduledStart,checkedAt:iso(-3000),starters:names,
  starterIds:names.map((player,i)=>({player,id:i?String(i):"espn-123"}))};
 const requests=[],routes=[],officialRequests=[];
 const publisher=new PrizePicksRefresh({storage:new Map()},f.env);
 f.env.PRIZEPICKS_REFRESH={getByName(name){assert.equal(name,"board-publication-v1");return {fetch:async (url,init)=>{
  routes.push(new URL(url).pathname);return publisher.fetch(new Request(url,init));
 }};}};
 const read=async()=> (await worker.fetch(new Request("https://api.test/api/prizepicks/picks?cached=1"),f.env)).json();
 assert.equal((await read()).historyStats.lateNBA,undefined);
 t.mock.method(globalThis,"fetch",async raw=>{
  const url=new URL(raw);
  if(url.origin==="https://ak-static.cms.nba.com"){officialRequests.push(url.pathname);return new Response("",{status:404});}
  assert.equal(url.origin,"https://lppe.pages.dev");
  assert.equal(url.pathname,"/api/nba/model");
  requests.push(url.search);
  if(url.search==="?starters=1")return Response.json({teams:[starters],reports:[],summaryCoverage:{checkedAt:iso(-1000),attempted:2,requested:2,matched:1,failed:1,eventMismatch:0,notPregame:0}});
  if(url.search==="?availability=1")return Response.json(base.availability);
  assert.fail("unexpected provider call");
 });
 await worker.scheduled({cron:"10,25,40,55 * * * *",scheduledTime:now},f.env);
 assert.deepEqual(requests.sort(),["?availability=1","?starters=1"]);
 assert.equal(officialRequests.length,2);
 assert.deepEqual(routes,["/published","/invalidate"]);
 const published=await read();
 assert.equal(published.historyStats.lateNBA.sourceStatus,"observed");
 assert.equal(published.historyStats.lateNBA.starterTeams,1);
 assert.equal(published.historyStats.lateNBA.lineupStatus,"partial");
 assert.equal(published.historyStats.lateNBA.summaryCoverageStatus,"partial");
 assert.deepEqual(published.historyStats.lateNBA.summaryCoverage,{checkedAt:iso(-1000),attempted:2,requested:2,matched:1,failed:1,eventMismatch:0,notPregame:0});
 assert.equal(published.historyStats.lateNBA.availabilityStatus,"observed");
 assert.deepEqual(published.historyStats.lateNBA.officialReportDiagnostic.attempts.map(a=>a.status),["not_found","not_found"]);
 assert.ok(published.historyStats.lateNBA.confirmed>0);
 const rows=structuredClone(snapshot.offers);
 const receipt=await applyLateSupplementalNBA(f.env,snapshot,rows,now);
 assert.ok(receipt.applied.size>0);
 assert.ok(rows.filter(o=>o.confirmedUntil).every(o=>o.clearance==="Confirmed starter"&&!o.score));
});


test("late diagnostic accounts for historical sides missing independent identity without calling any free or paid endpoint",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const f=nbaFixture([],"expected");t.mock.method(globalThis,"fetch",f.fetch);
 const result=await collectFreeBoard(f.env,slot,async()=>base,f.storage,null,{only:"nba",oddsOnly:true});
 const offers=result.offers.filter(o=>o.market==="Points").map(o=>({...o,availabilityContext:{...o.availabilityContext,nbaIdentity:undefined}}));
 const snapshot={slot,checkedAt:iso(-1000),evidenceMeasuredAt:now-500,offers};
 f.kv.set("free-board/v1",snapshot);
 assert.equal(await recheckLateSupplementalNBA(f.env,async()=>assert.fail("no source reads for excluded rows"),now),true);
 const served=await combinedFeed(f.env,()=>assert.fail(),now);
 assert.equal(served.historyStats.lateNBA.historical,offers.length);
 assert.deepEqual(served.historyStats.lateNBA.exclusions,{independent_identity_missing:offers.length});
 assert.equal(served.historyStats.lateNBA.candidates,0);
 assert.equal(served.historyStats.lateNBA.confirmed,0);
 assert.equal(served.historyStats.lateNBA.sourceStatus,"not_needed");
 assert.equal(f.calls.length,1);
});


test("official NBA Available resolves expected exact cached sides without promoting their late score",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const officialReport={publishedAt:"2026-12-26T02:45:00Z",rows:[{date:"12/25/2026",tip:"10:30",matchup:"DEN@GSW",team:"DEN",player:athlete,status:"Available"}]};
 const f=nbaFixture([], "expected");t.mock.method(globalThis,"fetch",f.fetch);
 const result=await collectFreeBoard(f.env,slot,async()=>base,f.storage,null,{only:"nba",oddsOnly:true});
 const snapshot={slot,checkedAt:iso(-1000),evidenceMeasuredAt:now-500,offers:result.offers};
 f.kv.set("free-board/v1",snapshot);
 await recheckLateSupplementalNBA(f.env,async()=>({...base,starters:[],gameReports:[],officialReport}),now);
 const rows=structuredClone(snapshot.offers),receipt=await applyLateSupplementalNBA(f.env,snapshot,rows,now);
 assert.ok(receipt.applied.size>0);
 assert.equal(receipt.officialReportRows,1);
 assert.ok(rows.filter(o=>o.confirmedUntil).every(o=>o.clearance==="NBA official available"&&!o.score&&o.blockers.includes("full_reassessment_required")));
 const reportDiagnostic={status:"observed",attempts:[{reportAt:officialReport.publishedAt,status:"observed",httpStatus:200}]};
 const full=await collectFreeBoard(f.env,slot,async()=>({...base,starters:[],gameReports:[],officialReport,officialReportDiagnostic:reportDiagnostic}),
  f.storage,null,{only:"nba",oddsOnly:true});
 assert.ok(full.offers.some(o=>o.market==="Points"&&o.clearance==="NBA official available"&&o.confirmedUntil>now));
 const blocked=await collectFreeBoard(f.env,slot,async()=>({...base,starters:[],gameReports:[],officialReport:{...officialReport,rows:[{...officialReport.rows[0],status:"Out"}]}}),f.storage,null,{only:"nba",oddsOnly:true});
 assert.ok(blocked.offers.every(o=>!o.confirmedUntil));
 assert.equal(full.nbaAvailability.reportRows,1);
 assert.equal(full.nbaAvailability.matchedAvailable,full.offers.length);
 assert.equal(full.nbaAvailability.matchedHold,0);
 assert.equal(full.nbaAvailability.confirmed,full.offers.length);
 assert.equal(blocked.nbaAvailability.matchedHold,blocked.offers.length);
 assert.equal(blocked.nbaAvailability.withheld,blocked.offers.length);
 assert.equal(blocked.nbaAvailability.confirmed,0);
 const noEvents={offers:[],candidates:[],report:"no events",headroom:false};
 await collectFreeBoard(f.env,slot,()=>assert.fail("use the NBA shard"),f.storage,null,{
  collectSport:async({league})=>league==="nba"?full:noEvents
 });
 const published=await combinedFeed(f.env,()=>assert.fail("no native board read"),now);
 assert.deepEqual(published.historyStats.nbaAvailability,full.nbaAvailability);
 assert.doesNotMatch(JSON.stringify(published.historyStats.nbaAvailability),/Fixture Player|espn-123|provider-event/);
});


test("late cron preserves independent source failure diagnostics rather than losing successful sibling observations",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const f=nbaFixture([],"expected");t.mock.method(globalThis,"fetch",f.fetch);
 const result=await collectFreeBoard(f.env,slot,async()=>base,f.storage,null,{only:"nba",oddsOnly:true});
 const snapshot={slot,checkedAt:iso(-1000),evidenceMeasuredAt:now-500,offers:result.offers};
 f.kv.set("free-board/v1",snapshot);
 f.env.PRIZEPICKS_BOARD.getWithMetadata=async()=>({value:null,metadata:null});
 const visits=[];
 t.mock.method(globalThis,"fetch",async raw=>{
  const url=new URL(raw);visits.push(url.origin==="https://ak-static.cms.nba.com"?"official":url.search);
  if(url.origin==="https://ak-static.cms.nba.com")return new Response(null,{status:403});
  assert.equal(url.origin,"https://lppe.pages.dev");
  if(url.search==="?starters=1")return Response.json({teams:[],reports:[]});
  if(url.search==="?availability=1")return new Response(null,{status:503});
  assert.fail("unexpected provider call");
 });
 await worker.scheduled({cron:"10,25,40,55 * * * *",scheduledTime:now},f.env);
 const served=await combinedFeed(f.env,()=>assert.fail(),now),late=served.historyStats.lateNBA;
 assert.deepEqual(visits.sort(),["?availability=1","?starters=1","official"]);
 assert.equal(late.sourceStatus,"unavailable");assert.equal(late.lineupStatus,"observed");
 assert.equal(late.availabilityStatus,"fetch_error");assert.equal(late.officialReportDiagnostic.status,"http_error");
 assert.equal(late.officialReportDiagnostic.attempts[0].httpStatus,403);
 assert.equal(late.confirmed,0);
});

test("scheduled summary diagnostics distinguish unavailable, empty, inconsistent and legacy receipts without granting participation",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const baseCoverage={checkedAt:iso(-1000),attempted:2,requested:2,matched:0,failed:1,eventMismatch:1,notPregame:0};
 for(const [coverage,status,lineup] of [[baseCoverage,"unavailable","summary_unavailable"],
  [{...baseCoverage,attempted:0,requested:0,failed:0,eventMismatch:0},"empty_schedule","observed"],
  [{...baseCoverage,matched:2},"invalid","observed"],
  [{...baseCoverage,checkedAt:iso(-1800000)},"invalid","observed"],
  [undefined,"not_reported","observed"]]){
  const f=nbaFixture([],"expected");t.mock.method(globalThis,"fetch",f.fetch);
  const context={...base,starters:[],gameReports:[],summaryCoverage:coverage};
  const result=await collectFreeBoard(f.env,slot,async()=>context,f.storage,null,{only:"nba",oddsOnly:true});
  assert.equal(result.nbaAvailability.summaryCoverageStatus,status);
  const snapshot={slot,checkedAt:iso(-1000),evidenceMeasuredAt:now-500,offers:result.offers};
  f.kv.set("free-board/v1",snapshot);
  await recheckLateSupplementalNBA(f.env,async()=>context,now);
  const feed=await combinedFeed(f.env,()=>assert.fail("no native read"),now),late=feed.historyStats.lateNBA;
  assert.equal(late.summaryCoverageStatus,status);assert.equal(late.lineupStatus,lineup);
  assert.equal(late.confirmed,0);assert.ok(feed.offers.every(o=>!o.confirmedUntil&&!o.score));
  if(["invalid","not_reported"].includes(status))assert.equal(late.summaryCoverage,undefined);
  else assert.deepEqual(late.summaryCoverage,coverage);
  assert.equal(f.calls.length,1);
 }
});

test("late official NBA hold withdraws an already scored exact side even when ESPN is unavailable",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const f=nbaFixture([],"expected");t.mock.method(globalThis,"fetch",f.fetch);
 const result=await collectFreeBoard(f.env,slot,async()=>base,f.storage,null,{only:"nba",oddsOnly:true});
 const side=result.offers.find(o=>o.market==="Points"&&o.history?.games>=4);
 assert.ok(side);
 const scored={...side,score:.65,expiresAt:now+600000,confirmedUntil:now+600000,
  clearance:"Confirmed starter",clearanceEvidenceAt:now-2000,blockers:[]};
 const snapshot={slot,checkedAt:iso(-1000),evidenceMeasuredAt:now-500,offers:[scored]};
 f.kv.set("free-board/v1",snapshot);
 const report={publishedAt:iso(-60000),rows:[{date:"12/25/2026",tip:"10:30",matchup:"DEN@GSW",team:"DEN",player:athlete,status:"Out"}]};
 await recheckLateSupplementalNBA(f.env,async()=>({officialReport:report}),now);
 const feed=await combinedFeed(f.env,()=>assert.fail("no native read"),now);
 assert.equal(feed.historyStats.lateNBA.officialHeld,1);
 const [held]=feed.offers;
 assert.ok(held.blockers.includes("availability_hold"));
 for(const field of ["score","expiresAt","confirmedUntil","clearance","clearanceEvidenceAt"])
  assert.equal(held[field],undefined,field);
 assert.equal(f.kv.get("free-board/v1").offers[0].score,.65);
 const changed=[{...scored,line:scored.line+1}];
 await applyLateSupplementalNBA(f.env,snapshot,changed,now);
 assert.equal(changed[0].score,.65);
 t.mock.timers.tick(1000);
 await recheckLateSupplementalNBA(f.env,async()=>({}),now+1000);
 assert.equal((await combinedFeed(f.env,()=>assert.fail(),now+1000)).historyStats.lateNBA.officialHeld,1);
 assert.equal(f.calls.length,1);
});

test("late independent game report revokes an earlier scored side, with the original source clock and exact identity",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const report={eventId:game.id,eventStart:scheduledStart,id:player.id,player:athlete,team:"DEN",status:"Out",updatedAt:iso(-5000)};
 for(const [patch,held,match] of [[{},true,"timedAdverse"],[{status:"Questionable"},true,"timedAdverse"],[{updatedAt:undefined},true,"undatedAdverse"],
   [{eventId:"other"},false,"noExact"],[{eventId:undefined},false,"noExact"],[{eventStart:providerStart},false,"noExact"],
   [{id:"other"},false,"noExact"],[{player:"Somebody Else"},false,"noExact"],[{team:"GSW"},false,"noExact"],
   [{updatedAt:iso(-1800000)},false,"otherExact"],[{updatedAt:iso(1000)},false,"otherExact"],[{status:"Available"},false,"timedAvailable"],[{status:"Expected"},false,"otherExact"]]){
  const f=nbaFixture([],"expected");t.mock.method(globalThis,"fetch",f.fetch);
  const result=await collectFreeBoard(f.env,slot,async()=>base,f.storage,null,{only:"nba",oddsOnly:true});
  const side=result.offers.find(o=>o.market==="Points"&&o.history?.games>=4);
  assert.ok(side);
  const scored={...side,score:.65,expiresAt:now+600000,confirmedUntil:now+600000,
    clearance:"Confirmed starter",clearanceEvidenceAt:now-10000,blockers:[]};
  const snapshot={slot,checkedAt:iso(-1000),evidenceMeasuredAt:now-500,offers:[scored]};
  f.kv.set("free-board/v1",snapshot);
  // Neither a successful general injury read nor an official PDF is required to withdraw an exact positive.
  await recheckLateSupplementalNBA(f.env,async()=>({gameReports:[{...report,...patch}]}),now);
  const feed=await combinedFeed(f.env,()=>assert.fail("no native read"),now);
  assert.equal(feed.offers[0].score,held?undefined:.65,JSON.stringify(patch));
  assert.equal(feed.historyStats.lateNBA.gameReportHeld,held?1:0,JSON.stringify(patch));
  assert.equal(feed.historyStats.lateNBA.officialHeld,0);
  assert.deepEqual(feed.historyStats.lateNBA.gameReportMatches,{checked:1,timedAvailable:0,timedAdverse:0,undatedAdverse:0,otherExact:0,noExact:0,[match]:1});
  if(held){
    assert.equal(feed.offers[0].rosterIssue,"nba_game_report_hold");
    assert.ok(feed.offers[0].blockers.includes("availability_hold"));
    for(const field of ["expiresAt","confirmedUntil","clearance","clearanceEvidenceAt"])assert.equal(feed.offers[0][field],undefined,field);
    const receipt=f.kv.get(`free-board/late-nba-v1/${slot}/${snapshot.evidenceMeasuredAt}`);
    const expected=Math.min(patch.updatedAt===undefined&&Object.hasOwn(patch,"updatedAt")?now+1800000:now-5000+1800000,scored.quoteExpiry,Date.parse(scheduledStart));
    assert.deepEqual(Object.values(receipt.gameReportHolds),[expected]);
    // A later unavailable source must not erase the still-live hold or increase its expiry.
    t.mock.timers.tick(1000);
    await recheckLateSupplementalNBA(f.env,async()=>({}),now+1000);
    assert.equal((await combinedFeed(f.env,()=>assert.fail(),now+1000)).historyStats.lateNBA.gameReportHeld,1);
    assert.deepEqual(Object.values(f.kv.get(`free-board/late-nba-v1/${slot}/${snapshot.evidenceMeasuredAt}`).gameReportHolds),[expected]);
    t.mock.timers.setTime(now);
  }
  assert.deepEqual(f.kv.get("free-board/v1"),snapshot);
  assert.equal(f.calls.length,1);
 }
});

test("late NBA checks use the full 75-minute window for an independently matched tip",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const f=nbaFixture([],"expected");t.mock.method(globalThis,"fetch",f.fetch);
 const result=await collectFreeBoard(f.env,slot,async()=>base,f.storage,null,{only:"nba",oddsOnly:true});
 const points=result.offers.find(o=>o.market==="Points"&&o.side==="MORE");
 assert.ok(points);
 const oddsStart=iso(75*60000),matchedTip=iso(65*60000);
 f.kv.get("free-roster/v1/basketball_nba").games[0].commence_time=oddsStart;
 const side=tip=>({...points,eventStart:oddsStart,availabilityContext:{...points.availabilityContext,officialGameStart:tip}});
 const snapshot={slot,checkedAt:iso(-1000),evidenceMeasuredAt:now-500,offers:[side(matchedTip)]};
 f.kv.set("free-board/v1",snapshot);
 let calls=0;
 const load=async()=>{
  calls++;
  return {...base,starters:[],gameReports:[{id:player.id,player:athlete,team:"DEN",eventStart:matchedTip,status:"Active",updatedAt:iso(-2000)}]};
 };
 await recheckLateSupplementalNBA(f.env,load,now);
 assert.equal(calls,1);
 const output=structuredClone(snapshot.offers);
 const receipt=await applyLateSupplementalNBA(f.env,snapshot,output,now);
 assert.equal(receipt.applied.size,1);
 assert.equal(output[0].confirmedUntil,Math.min(now+1798000,points.quoteExpiry));
 assert.ok(output[0].blockers.includes("full_reassessment_required"));
 assert.equal(output[0].score,undefined);
 const outside={...snapshot,evidenceMeasuredAt:now-400,offers:[side(iso(75*60000+1))]};
 f.kv.set("free-board/v1",outside);
 await recheckLateSupplementalNBA(f.env,load,now);
 assert.equal(calls,1);
 const excluded=await applyLateSupplementalNBA(f.env,outside,structuredClone(outside.offers),now);
 assert.equal(excluded.exclusions.outside_exact_tip_window,1);
 assert.equal(excluded.applied.size,0);
 assert.equal(f.calls.length,1);
});

test("late NBA recheck reuses fresh exact cached roster clearance without ESPN positive declarations",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const report={id:player.id,player:athlete,team:"DEN",eventStart:scheduledStart,status:"Out",updatedAt:iso(-2000)};
 for(const variant of ["active","bench","starter","stale","expected","wrong-id","wrong-club","wrong-start","hold","report-conflict","unavailable"]){
   const f=nbaFixture([],"expected");t.mock.method(globalThis,"fetch",f.fetch);
   const result=await collectFreeBoard(f.env,slot,async()=>base,f.storage,null,{only:"nba",oddsOnly:true});
   const points=result.offers.filter(o=>o.market==="Points");
   assert.ok(points.length&&points.every(o=>!o.confirmedUntil));
   const snapshot={slot,checkedAt:iso(-1000),evidenceMeasuredAt:now-500,offers:points};
   f.kv.set("free-board/v1",snapshot);
   const roster=f.kv.get("free-roster/v1/basketball_nba"),g=roster.games[0],team=g.teams[0],p=team.players[0];
   team.status=p.status=variant==="expected"?"expected":"confirmed";
   team.updated_at=variant==="stale"?iso(-1800001):iso(-5000);
   p.role=["active","bench","starter"].includes(variant)?variant:"active";
   if(variant==="wrong-id")p.player_id="wrong";
   if(variant==="wrong-club")team.team_abbr="GSW";
   if(variant==="wrong-start")g.commence_time=iso(56*60000);
   const context={...base,starters:[],gameReports:variant==="hold"?[report]:
     variant==="report-conflict"?[{...report,status:"Available",id:"wrong"}]:[],
     availability:variant==="unavailable"?null:base.availability};
   let reads=0;
   await recheckLateSupplementalNBA(f.env,async()=>{reads++;return context;},now);
   const rows=structuredClone(points),receipt=await applyLateSupplementalNBA(f.env,snapshot,rows,now);
   const positive=["active","bench","starter"].includes(variant);
   assert.equal(receipt.applied.size,positive?points.length:0,variant);
   if(positive)assert.ok(rows.every(o=>o.confirmedUntil===now+1795000&&o.clearance==="Confirmed "+variant&&
     o.blockers.includes("full_reassessment_required")&&!o.score));
   else assert.ok(rows.every(o=>!o.confirmedUntil&&!o.score));
   assert.equal(reads,1);assert.equal(f.calls.length,1);
   assert.deepEqual(f.kv.get("free-board/v1"),snapshot);
 }
});

test("an exact independent adverse athlete ID with a conflicting name holds both supported and expanded NBA markets",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const report={id:player.id,player:"Different Display Name",team:"DEN",eventStart:scheduledStart,status:"Out",updatedAt:iso(-2000)};
 const read=async r=>{
   const f=nbaFixture([],"confirmed");t.mock.method(globalThis,"fetch",f.fetch);
   const result=await collectFreeBoard(f.env,slot,async()=>({...base,gameReports:[r]}),f.storage,null,{only:"nba",oddsOnly:true});
   assert.equal(f.calls.length,1);
   return result.offers;
 };
 for(const [eventStart,team] of [[scheduledStart,"DEN"],[providerStart,"DEN"],[scheduledStart,"LAL"]]){
   const rows=await read({...report,eventStart,team});
   assert.ok(rows.some(o=>o.market==="Points")&&rows.some(o=>o.market==="Blocks"));
   assert.ok(rows.every(o=>!o.confirmedUntil&&!o.score&&o.blockers.includes("availability_hold")));
 }
 for(const patch of [{id:"unrelated"},{eventStart:iso(60*60000)},{updatedAt:iso(-1800001)}]){
   const rows=await read({...report,...patch});
   assert.ok(rows.every(o=>o.confirmedUntil>now&&!o.blockers.includes("availability_hold")));
 }
});
