import assert from "node:assert/strict";
import test from "node:test";
import {capture,settle,summarize,track} from "./pick-tracker.js";
import {enrich} from "./history-cache.js";
import {confirmed,priceIndex,consensus} from "./sport-checks.js";
import {publishPicks} from "./prop-research-feed.js";
import {prizePicksLeague} from "../prizepicks-leagues.js";
import {handleAvailabilityRequest} from "./player-availability.js";
import {availabilityHoldIds} from "../fanduel-optimizer.js";

const now=Date.parse("2026-12-12T17:00Z"),iso=delta=>new Date(now+delta).toISOString();
const offer={league:"NHL",sport:"hockey_nhl",player:"Test Skater",playerId:"p1",market:"Shots on goal",
  line:2.5,eventId:"evt1",eventStart:iso(600000),observedAt:iso(-5000),side:"MORE",period:"Full game",
  tier:"standard",reference:.56,quoteExpiry:now+900000,books:3};
const box={status:"final",id:"evt1",commence_time:offer.eventStart,sport_key:offer.sport,
 stats:[{player_id:"p1",player_name:offer.player,stat_type:"shots_on_goal",stat_value:3}]};
const kv=()=>{
  const map=new Map();
  return {get:async key=>map.get(key),put:async (key,value)=>map.set(key,JSON.parse(value))};
};
test("first pregame record is immutable and final-only grading is idempotent",()=>{
  const state={rows:[]};
  capture(state,{offers:[offer]},now);
  capture(state,{offers:[{...offer,line:3.5,side:"LESS",score:.65}]},now+2000);
  assert.equal(state.rows.length,1);
  const row=state.rows[0];
  assert.equal(row.kind,"lean");
  assert.equal(row.line,2.5);
  const after=now+21600000;
  for(const bad of [{status:"in_progress"},{id:"other"},{stats:[]},{stats:[...box.stats,...box.stats]},
    {stats:[{...box.stats[0],player_id:"p2"}]},{commence_time:iso(0)}]) {
    settle(row,{...box,...bad},after);
    assert.equal(row.result,"pending");
  }
  settle(row,box,after);
  settle(row,{...box,stats:[{...box.stats[0],stat_value:1}]},after);
  assert.equal(summarize(state.rows).lean.win,1);
  assert.equal(summarize(state.rows).verified,undefined);
});
test("tracked forecasts retain both published start times without duplicating equivalent clock formats",()=>{
  const state={rows:[]};
  const later={...offer,eventStart:iso(660000),observedAt:iso(1000),line:3.5};
  const offset=new Date(Date.parse(later.eventStart)-8*3600000).toISOString().replace("Z","-08:00");
  capture(state,{offers:[offer]},now);
  capture(state,{offers:[later]},now+2000);
  capture(state,{offers:[{...later,eventStart:offset}]},now+3000);
  assert.equal(state.rows.length,2);
  assert.deepEqual(state.rows.map(r=>[r.eventStart,r.line,r.capturedAt]),[
    [offer.eventStart,offer.line,now],[later.eventStart,later.line,now+2000]
  ]);
});

test("one final lookup grades multiple tracked sides and never guesses missing results",async()=>{
  const store=kv();
  const first=await track(store,{offers:[offer,{...offer,market:"Goals",score:.63}]},()=>assert.fail(),now);
  assert.equal(first.verified.pending,1);
  let calls=0;
  const result=await track(store,{offers:[]},async path=>{calls++;assert.equal(path,"hockey_nhl/events/evt1/stats");return box;},now+21600000);
  assert.equal(calls,1);
  assert.equal(result.lean.win,1);
  assert.equal(result.verified.pending,1);
});
test("conflicting sportsbook identities cannot qualify",()=>{
  const qs=["MORE","LESS"].map((side,i)=>({...offer,side,updatedAt:iso(0),bookmakerKey:"fanduel",playerId:String(i),americanOdds:-110}));
  assert.equal(consensus(offer,priceIndex(qs,now),now).prices.length,0);
});
test("explicit event clearance requires id, matching event, name, freshness and positive status",()=>{
  const record={athlete:offer.player,team:"FLA",athleteId:"p1",eventId:"evt1",status:"Active",statusCategory:"active",sourceUpdatedAt:iso(-2000)};
  const check=r=>confirmed(offer,null,{status:"ok",observedAt:iso(0),records:[r]},now);
  assert.ok(check(record).until>now);
  for(const bad of [{eventId:"y"},{athleteId:"wrong"},{status:"Expected"},{sourceUpdatedAt:iso(-1800000)}])
    assert.equal(check({...record,...bad}).until,undefined);
});
test("three lookups rotate through new players and reuse prior final stats",async t=>{
  t.mock.method(Date,"now",()=>now);
  const store=kv();
  const inputs=Array.from({length:5},(_,i)=>({line:{...offer,player:"Player"+i,playerId:"p"+i,id:"x",sides:[{tier:"standard",side:"more"}]},
    sport:"hockey_nhl",offer:{...offer},price:{score:.63,prices:[{},{}],spread:0,until:now+10000},availability:{club:"ABC",until:now+20000}}));
  const get=async path=>({sport_key:"hockey_nhl",player_name:decodeURIComponent(path.split("/")[2]),
    games:Array.from({length:10},(_,i)=>({event_id:i+1,status:"final",season_type:"regular",team_abbr:"ABC",
      commence_time:iso(-86400000*(i+1)),stats:{shots_on_goal:i<7?3:1}}))});
  assert.equal((await enrich(inputs,store,get,now)).calls,3);
  assert.deepEqual(await enrich(inputs,store,get,now),{calls:2,reused:3,assessed:5});
  assert.equal(inputs.filter(x=>x.offer.score).length,5);
});
test("same-day per-sport coverage counts expired availability separately",()=>{
  const data=publishPicks({status:"current",offers:[{...offer,confirmedUntil:now-1}]},now);
  assert.equal(data.coverage[0].priced,1);
  assert.equal(data.coverage[0].confirmed,0);
  assert.equal(prizePicksLeague("Counter-Strike 2"),"CS2");
  assert.equal(prizePicksLeague("Dota 2"),"DOTA2");
});
test("fresh inactive lineup supplements are held automatically on DFS, expired holds ignored",async t=>{
  t.mock.method(Date,"now",()=>now);
  const inactive={athlete:"Test Player",leagueKey:"nba",team:"BOS",statusCategory:"inactive",observedAt:iso(-1000),eventStart:iso(500000)};
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async k=>k==="roster-holds/v1"?
    {nba:[inactive,{...inactive,observedAt:iso(-1800000)}]}:{observedAt:iso(0),reports:{nba:{status:"ok",records:[]}}}}};
  const data=await (await handleAvailabilityRequest(new Request("https://worker.test/api/availability?league=nba"),env)).json();
  assert.equal(data.records.length,1);
  assert.ok(availabilityHoldIds([{name:"Test Player",id:"X",team:"BOS"}],data.records,"NBA").has("X"));
});

test("look up a name with accents and check returned identity before scoring",async t=>{
  t.mock.method(Date,"now",()=>now);
  const entry={line:{...offer,player:"José Test",id:"a",sides:[{tier:"standard",side:"more"}]},sport:"hockey_nhl",offer:{...offer},
    price:{spread:0,prices:[{},{}],score:.66,until:now+30000},availability:{until:now+30000}};
  const output=await enrich([entry],kv(),async path=>{
    assert.equal(path,"hockey_nhl/players/Jos%C3%A9%20Test/games?limit=30");
    return {sport_key:"hockey_nhl",player_name:"Wrong Player",games:[]};
  },now);
  assert.equal(output.misses.history_identity_mismatch,1);
  assert.equal(entry.offer.score,undefined);
});
test("targeted NBA history can bridge a break without using future games or relaxing minimums",async t=>{
  const {onRequestGet}=await import("../functions/api/nba/model.js");
  const {assessOffers}=await import("./prop-evidence.js");
  t.mock.method(Date,"now",()=>now);
  const old=globalThis.caches;
  globalThis.caches={default:{match:async()=>null,put:async()=>{}}};
  t.after(()=>{globalThis.caches=old});
  const days=[-1,-3,-15,-17,0];
  const dates=days.map(d=>iso(d*86400000+3600000));
  const games=dates.map((date,i)=>({date,id:String(i+1),season:{type:2},status:{type:{state:i===4?"pre":"post",completed:i!==4}},
    competitions:[{competitors:[{team:{abbreviation:"NY"}},{team:{abbreviation:"MIA"}}]}]}));
  const fetch=t.mock.method(globalThis,"fetch",async url=>{
    if(url.includes("/scoreboard")) return Response.json({events:games.filter(g=>url.endsWith(g.date.slice(0,10).replaceAll("-","")))});
    return Response.json({header:{id:new URL(url).searchParams.get("event"),competitions:[{status:{type:{completed:true}}}]},boxscore:{players:[{team:{abbreviation:"NYK"},statistics:[{keys:["minutes","points","rebounds","assists","threePointFieldGoalsMade-threePointFieldGoalsAttempted"],
      athletes:[{athlete:{id:"p",displayName:"Sample"},stats:["30","16","3","2","1-3"],starter:true}]}]}]}});
  });
  const data=await (await onRequestGet({request:new Request("https://lppe.pages.dev/api/nba/model?matchup=MIA-NYK")})).json();
  assert.equal(data.players[0].games.length,4);
  assert.ok(fetch.mock.callCount()<=40);
  const line={...offer,player:"Sample",team:"NYK",opponent:"MIA",league:"NBA",market:"Points",eventStart:dates.at(-1),sides:[{tier:"standard",side:"more"}]};
  const [result]=assessOffers([line],data,now);
  assert.equal(result.history.length,4);
  assert.notEqual(result.decisions[0].status,"eligible");
  data.players[0].games.splice(0,1);
  assert.equal(assessOffers([line],data,now)[0].history.length,1);
});

test("lineup holds retain unique identities and match full team names on DFS",async t=>{
  t.mock.method(Date,"now",()=>now);
  const inactive={athlete:"Test Player",leagueKey:"nba",team:"NOP",status:"inactive",statusCategory:"inactive",
    observedAt:iso(-1000),eventStart:iso(500000)};
  const records=[{...inactive,athleteId:"123",team:"New Orleans Pelicans",status:"Active",statusCategory:"active"}];
  const other={...inactive,athlete:"Second Player"};
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async k=>k==="roster-holds/v1"?
    {nba:[inactive,other,other]}:{observedAt:iso(0),reports:{nba:{status:"ok",records}}}}};
  const data=await (await handleAvailabilityRequest(new Request("https://worker.test/api/availability?league=nba"),env)).json();
  assert.equal(data.records.length,2);
  assert.equal(data.records[0].athleteId,"123");
  assert.ok(data.records[1].athleteId);
  assert.equal(data.records[0].statusCategory,"inactive");
  const players=[{name:"Test Player",id:"1",team:"NO"},{name:"Second Player",id:"2",team:"New Orleans Pelicans"}];
  assert.equal(availabilityHoldIds(players,data.records,"NBA").size,2);
  assert.ok(availabilityHoldIds([{name:"Test Player",team:"JAX",id:"3"}],
    [{...inactive,leagueKey:"nfl",team:"Jacksonville Jaguars"}],"NFL").has("3"));
});

test("corrected exact final voids both rolling trackers and alternate editions, then can re-grade",async()=>{
  const store=kv(),key="prop-tracker/v1",hour=3600000;
  const row={...offer,kind:"lean",consensus:.56,capturedAt:now,gradedAt:now+6*hour,actual:3,result:"win",
    editions:[{kind:"verified",side:"MORE",line:1.5,observedAt:offer.observedAt,capturedAt:now+1000,probability:.65}]};
  const pending={...row,market:"Goals",result:"pending",actual:undefined,gradedAt:undefined,editions:[]};
  await store.put(key,JSON.stringify({rows:[row,pending],topTenRows:[{...row,editions:undefined}]}));
  const voidBox={...box,stats:[{...box.stats[0],stat_value:0,did_not_play:true}]};
  let calls=0;
  const run=async (final,at)=>track(store,{offers:[]},async()=>{calls++;return final;},at);
  const read=async()=>store.get(key);
  await run(voidBox,now+12*hour);
  let state=await read();
  for(const r of [state.rows[0],state.topTenRows[0]]){
    assert.equal(r.result,"void");
    assert.equal(r.actual,undefined);
    assert.equal(r.reason,"did_not_play");
    assert.equal(r.corrections.length,1);
    assert.equal(r.corrections[0].actual,3);
    assert.equal(r.line,2.5);
  }
  assert.equal(state.rows[0].editions[0].result,"void");
  // Keep another market pending to drive the existing shared queue.
  state.rows.push({...pending,market:"Assists"});
  await store.put(key,JSON.stringify(state));
  await run(box,now+19*hour);
  state=await read();
  for(const r of [state.rows[0],state.topTenRows[0]]){
    assert.equal(r.result,"win");
    assert.equal(r.actual,3);
    assert.equal(r.reason,undefined);
    assert.equal(r.corrections.length,2);
    assert.equal(r.corrections[1].result,"void");
    assert.equal(r.corrections[1].reason,"did_not_play");
  }
  assert.equal(state.rows[0].editions[0].result,"win");
  await run(box,now+26*hour);
  state=await read();
  assert.equal(state.rows[0].corrections.length,2);
  assert.equal(state.topTenRows[0].corrections.length,2);
  assert.equal(state.rows[0].gradedAt,now+19*hour);
  await run({...voidBox,id:"wrong"},now+33*hour);
  state=await read();
  assert.equal(state.rows[0].result,"win");
  assert.equal(state.topTenRows[0].result,"win");
  assert.equal(calls,4);
});

test("cancelled and legacy void records never produce numeric alternate-edition results",async()=>{
  const {firstPublications}=await import("./prop-performance.js");
  const row={...offer,kind:"lean",capturedAt:now,result:"pending",actual:3,
    editions:[{kind:"verified",side:"MORE",line:1.5,observedAt:offer.observedAt,capturedAt:now+1000,probability:.65}]};
  settle(row,{...box,status:"cancelled"},now+21600000);
  assert.equal(row.result,"void");
  assert.equal(row.actual,undefined);
  const historical={...row,actual:3};
  assert.equal(firstPublications([historical])[1].result,"void");
  const store=kv();
  await store.put("prop-tracker/v1",JSON.stringify({rows:[historical]}));
  await track(store,{offers:[]},()=>assert.fail(),now+21600000,false);
  assert.equal((await store.get("prop-tracker/v1")).rows[0].editions[0].result,"void");
});

test("fresh identity-confirmed history is shared across events and never extends original expiry",async t=>{
  t.mock.method(Date,"now",()=>now);
  const store=kv();
  const make=(eventId,playerId="p1")=>({line:{...offer,eventId,playerId,id:"x",sides:[{tier:"standard",side:"more"}]},
    sport:"hockey_nhl",offer:{...offer},price:{score:.63,prices:[{},{}],spread:0,until:now+10000},availability:{club:"ABC",until:now+20000}});
  const log={sport_key:"hockey_nhl",player_name:offer.player,player_id:"p1",games:[]};
  const a=make("first"),b=make("second");
  assert.equal((await enrich([a],store,async()=>log,now)).calls,1);
  assert.deepEqual(await enrich([b],store,async()=>assert.fail("duplicate lookup"),now+1),{calls:0,reused:1,assessed:0});
  const c=make("third","other");
  assert.equal((await enrich([c],store,async()=>log,now)).misses.player_id_conflict,1);
  const late=now+6*3600000;
  const expired=make("fourth");
  expired.line.eventStart=new Date(late+60000).toISOString();expired.price.until=late+10000;
  expired.availability.until=late+10000;
  assert.equal((await enrich([expired],store,async()=>log,late)).calls,1);
});
test("malformed history cache and provider identity error fail closed for every affected side",async t=>{
  t.mock.method(Date,"now",()=>now);
  const store=kv();
  await store.put("free-history/v1",JSON.stringify([null,{},["broken",null],["rolling",{samples:[null,["bad",{}]]}]]));
  const make=side=>({line:{...offer,id:"x",sides:[{tier:"standard",side}]},sport:"hockey_nhl",
    offer:{...offer,score:.65,expiresAt:now+10000},price:{score:.65,prices:[{},{}],spread:0,until:now+10000},availability:{club:"ABC",until:now+20000}});
  const all=[make("more"),make("less")];
  const result=await enrich(all,store,async()=>({sport_key:"hockey_nhl",player_name:offer.player,player_id:"other",games:[]}),now);
  assert.equal(result.calls,1);
  for(const c of all){assert.ok(c.offer.blockers.includes("player_id_conflict"));assert.equal(c.offer.score,undefined);assert.equal(c.offer.expiresAt,undefined);}
  const unavailable=make("more");
  await enrich([unavailable],store,async()=>{throw Error("fixture failure");},now);
  assert.equal(unavailable.offer.score,undefined);
  assert.ok(unavailable.offer.blockers.includes("history_unavailable"));
});

test("a direct final total that contradicts exact components stays unresolved",()=>{
  const row={...offer,market:"Points",line:1.5,result:"pending",capturedAt:now};
  const stats=[["points_nhl",4],["goals",1],["assists",1]].map(([stat_type,stat_value])=>({...box.stats[0],stat_type,stat_value}));
  settle(row,{...box,stats},now+3600000);
  assert.equal(row.result,"pending");
  settle(row,{...box,stats:stats.slice(1)},now+3600000);
  assert.equal(row.actual,2);assert.equal(row.result,"win");
});
test("malformed lineup response cannot crash evaluation or confer clearance",()=>{
 const injuries={status:"ok",observedAt:iso(0),records:[]};
 for(const roster of [{games:{}},{games:[null]},{games:[{event_id:"evt1",teams:{}}]},
   {games:[{event_id:"evt1",teams:[{players:null}]}]}]){
   const result=confirmed(offer,roster,injuries,now);
   assert.equal(result.until,undefined);
   assert.equal(result.detail,"lineup_malformed");
 }
});
test("rolling final-game sample built entirely from cached history is persisted without renewing TTL",async t=>{
 t.mock.method(Date,"now",()=>now);
 const store=kv();
 const line={...offer,id:"x",sides:[{tier:"standard",side:"more"}]};
 const c={line,sport:"hockey_nhl",offer:{...offer},price:{score:.63,prices:[{},{}],spread:0,until:now+10000},availability:{club:"ABC",until:now+20000}};
 const log={sport_key:"hockey_nhl",player_id:"p1",player_name:offer.player,
   games:Array.from({length:20},(_,i)=>({event_id:i+1,status:"final",season_type:"regular",team_abbr:"ABC",commence_time:iso(-86400000*(i+1)),stats:{shots_on_goal:3}}))};
 // Normalized identity comes from the actual helper.
 const {normal}=await import("./sport-checks.js");
 const item={time:now-1000,log};
 const cacheKey=JSON.stringify(["hockey_nhl","evt1","p1",normal(offer.player)]);
 await store.put("free-history/v1",JSON.stringify([[cacheKey,item]]));
 const result=await enrich([c],store,()=>assert.fail("extra provider read"),now,0);
 assert.equal(result.calls,0);
 const saved=await store.get("free-history/v1");
 assert.equal(saved[0][1].time,item.time);
 assert.equal(saved.find(([id])=>id==="rolling")[1].samples[0][1].length,20);
});

test("complete cached history seeds rolling research and overlapping later log extends to thirty without new calls",async t=>{
 t.mock.method(Date,"now",()=>now);
 const store=kv(),{normal}=await import("./sport-checks.js");
 const line={...offer,id:"x",sides:[{tier:"standard",side:"more"}]};
 const candidate=()=>({line,sport:offer.sport,offer:{...offer},price:{score:.63,prices:[{},{}],spread:0,until:now+10000},availability:{club:"ABC",until:now+20000}});
 const games=Array.from({length:30},(_,i)=>({event_id:i+1,status:"final",season_type:"regular",team_abbr:"ABC",commence_time:iso(-86400000*(i+1)),stats:{shots_on_goal:3}}));
 const log={sport_key:offer.sport,player_id:"p1",player_name:offer.player,games};
 const cacheKey=JSON.stringify([offer.sport,offer.eventId,offer.playerId,normal(offer.player)]);
 await store.put("free-history/v1",JSON.stringify([[cacheKey,{time:now-1000,log}]]));
 await enrich([candidate()],store,()=>assert.fail("extra read"),now,0);
 const saved=await store.get("free-history/v1");
 const rolling=saved.find(([id])=>id==="rolling");
 assert.equal(rolling?.[1].samples[0][1].length,30);
 const short={...log,games:games.slice(0,20)};
 await store.put("free-history/v1",JSON.stringify([[cacheKey,{time:now-500,log:short}],rolling]));
 const next=candidate();
 await enrich([next],store,()=>assert.fail("extra read"),now,0);
 assert.equal(next.offer.history.rates.find(r=>r.n===30)?.hits,30);
 const conflict={...short,games:short.games.map((g,i)=>i===0?{...g,stats:{shots_on_goal:1}}:g)};
 await store.put("free-history/v1",JSON.stringify([[cacheKey,{time:now-100,log:conflict}],rolling]));
 const disputed=candidate();
 await enrich([disputed],store,()=>assert.fail("extra read"),now,0);
 assert.equal(disputed.offer.history.rates.some(r=>r.n===30),false);
});

test("retained scheduled offer accepts fresh exact game availability evidence but does not grant verification",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider access"));
 const {recheckRetainedAvailability}=await import("./free-board.js");
 const o={...offer,sport:"basketball_nba",league:"NBA",market:"Points",player:"Example Player",availabilityContext:{homeName:"Boston Celtics",awayName:"New York Knicks"},
   blockers:["availability_unverified","history_unverified"]};
 const key="availability/live/v1/"+Math.floor(now/900000);
 const report={status:"ok",records:[{athlete:o.player,athleteId:o.playerId,eventId:o.eventId,team:"BOS",statusCategory:"available",status:"Available",sourceUpdatedAt:iso(-1000)}]};
 const store=new Map([[key,{observedAt:iso(0),reports:{nba:report}}],["free-roster/v1/"+o.sport,{games:[]}]]);
 const rows=[o];
 await recheckRetainedAvailability({PRIZEPICKS_BOARD:store},rows,now,new Set(rows));
 assert.equal(rows[0].clearance,"Game report available");
 assert.ok(rows[0].confirmedUntil>now);
 assert.ok(rows[0].blockers.includes("full_reassessment_required"));
 assert.ok(rows[0].blockers.includes("history_unverified"));
 assert.equal(rows[0].score,undefined);
 const readOnly=[o];
 await recheckRetainedAvailability({PRIZEPICKS_BOARD:store},readOnly,now);
 assert.equal(readOnly[0].confirmedUntil,undefined);
 report.records[0].eventId="wrong";
 const wrong=[o];
 await recheckRetainedAvailability({PRIZEPICKS_BOARD:store},wrong,now,new Set(wrong));
 assert.equal(wrong[0].confirmedUntil,undefined);
});


test("scheduled retained availability accepts fresh exact positive report without cached lineup, never absent or expired evidence",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider access"));
 const {recheckRetainedAvailability}=await import("./free-board.js");
 const o={...offer,sport:"basketball_nba",league:"NBA",market:"Points",player:"Example Player",
   availabilityContext:{homeName:"Boston Celtics",awayName:"New York Knicks"},blockers:["availability_unverified","history_unverified"]};
 const positive={athlete:o.player,athleteId:o.playerId,eventId:o.eventId,team:"BOS",statusCategory:"available",status:"Available",sourceUpdatedAt:iso(-1000)};
 const key="availability/live/v1/"+Math.floor(now/900000);
 const run=async(records,roster,readOnly=false)=>{
   const report={status:"ok",records},store=new Map([[key,{observedAt:iso(0),reports:{nba:report}}]]);
   if(roster!==undefined)store.set("free-roster/v1/"+o.sport,roster);
   const rows=[o];
   await recheckRetainedAvailability({PRIZEPICKS_BOARD:store},rows,now,readOnly?null:new Set(rows));
   return rows[0];
 };
 const cleared=await run([positive]);
 assert.equal(cleared.clearance,"Game report available");
 assert.ok(cleared.confirmedUntil>now);
 assert.ok(cleared.blockers.includes("full_reassessment_required"));
 assert.ok(cleared.blockers.includes("history_unverified"));
 assert.equal(cleared.score,undefined);
 for(const records of [[],[{...positive,eventId:"other"}],[{...positive,team:"LAL"}],[{...positive,sourceUpdatedAt:iso(-1800000)}]])
   assert.equal((await run(records)).confirmedUntil,undefined);
 assert.equal((await run([positive],undefined,true)).confirmedUntil,undefined);
 assert.equal((await run([positive],{games:"malformed"})).confirmedUntil,undefined);
 assert.equal((await run([positive,{...positive,status:"Out",statusCategory:"out"}])).confirmedUntil,undefined);
});

test("an empty newer exact log cannot hide a still-fresh nonempty exact history from another event",async t=>{
 t.mock.method(Date,"now",()=>now);
 const store=kv(),{normal}=await import("./sport-checks.js");
 const key=event=>JSON.stringify([offer.sport,event,offer.playerId,normal(offer.player)]);
 const log={sport_key:offer.sport,player_id:offer.playerId,player_name:offer.player,
   games:Array.from({length:10},(_,i)=>({event_id:"past"+i,status:"final",season_type:"regular",
     team_abbr:"ABC",commence_time:iso(-86400000*(i+1)),stats:{shots_on_goal:3}}))};
 const original={time:now-3600000,log},empty={time:now-1000,log:{...log,games:[]}};
 await store.put("free-history/v1",JSON.stringify([[key("old"),original],[key(offer.eventId),empty]]));
 const make=eventId=>({line:{...offer,eventId,id:"x",sides:[{tier:"standard",side:"more"}]},sport:offer.sport,
   offer:{...offer},price:{score:.63,prices:[{},{}],spread:0,until:now+10000},availability:{club:"ABC",until:now+20000}});
 const same=make(offer.eventId),other=make("third");
 assert.deepEqual(await enrich([same,other],store,()=>assert.fail("extra read"),now,0),{calls:0,reused:2,assessed:2});
 assert.equal(same.offer.history.games,10);
 assert.equal(other.offer.history.games,10);
 assert.equal((await store.get("free-history/v1")).find(([k])=>k===key("old"))[1].time,original.time);
 const expired=make(offer.eventId);
 await store.put("free-history/v1",JSON.stringify([[key("old"),{...original,time:now-6*3600000}],[key(offer.eventId),empty]]));
 await enrich([expired],store,()=>assert.fail("extra read"),now,0);
 assert.equal(expired.offer.history.games,0);
});

test("scheduled exact two-book Standard comparison counts only common sides, separates entrants and losses, and publishes no IDs",async()=>{
 const {exactEvidenceCohort,compareExactEvidence}=await import("./prop-audit.js");
 const later=now+60000;
 const quotes=["fanduel","draftkings"].map(book=>({book,over:-140,under:120,more:.56,at:iso(-1000)}));
 const row=(playerId,fields={})=>({...offer,playerId,books:2,quotes,consensus:{n:2,probability:.56},...fields});
 const gained=row("gain"),lost=row("lose",{confirmedUntil:later+1000,clearance:"Game report available",history:{games:8}});
 const prior=[gained,lost,row("gone"),row("change-line")];
 const next=[{...gained,history:{games:8},confirmedUntil:later+1000,clearance:"Game report available"},
   {...lost,history:{games:1},blockers:["availability_hold"]},row("new"),row("change-line",{line:3.5}),
   row("one-book",{quotes:quotes.slice(0,1)}),row("no-evidence",{observedAt:iso(-1800000)})];
 const comparison=compareExactEvidence(exactEvidenceCohort(prior,now),exactEvidenceCohort(next,later));
 assert.equal(comparison.baseline,4);assert.equal(comparison.current,4);assert.equal(comparison.same,2);
 assert.equal(comparison.departed,2);assert.equal(comparison.entered,2);
 assert.deepEqual(comparison.history4Plus,{before:1,after:1,gained:1,lost:1});
 assert.deepEqual(comparison.confirmed,{before:1,after:1,gained:1,lost:1});
 assert.equal(compareExactEvidence(null,exactEvidenceCohort(next,later)).status,"baseline_only");
 assert.deepEqual(publishPicks({status:"current",offers:[],evidenceComparison:comparison},later).evidenceComparison,comparison);
 assert.doesNotMatch(JSON.stringify(comparison),/playerId|Fixture Player|change-line/);
});

test("NBA rebound grading requires unique exact full-game components and rejects disagreement",()=>{
 const at=Date.parse("2026-12-22T15:00Z"),start=new Date(at).toISOString();
 const grade=(stats,patch={})=>{
   const row={sport:"basketball_nba",league:"NBA",market:"Rebounds",period:"Full game",playerId:"42",
     player:"Test Player",eventId:"123",eventStart:start,capturedAt:at-1,result:"pending",side:"MORE",line:4.5,...patch};
   settle(row,{sport_key:row.sport,id:123,commence_time:start,status:"final",stats},at+10000);
   return row.result;
 };
 const stat=(stat_type,stat_value)=>({player_id:42,player_name:"Test Player",stat_type,stat_value});
 const a=stat("offensive_rebounds",0),b=stat("defensive_rebounds",5);
 assert.equal(grade([a,b]),"win");
 assert.equal(grade([a,b],{side:"LESS"}),"loss");
 assert.equal(grade([a,b],{line:5}),"push");
 for(const stats of [[a],[a,a,b],[a,{...b,player_id:43}],[a,b,stat("rebounds",6)],[a,{...b,stat_value:-1}]])
   assert.equal(grade(stats),"pending");
 for(const patch of [{period:"First half"},{playerId:null}])assert.equal(grade([a,b],patch),"pending");
});

test("NBA PRA grades exact split rebounds without bypassing duplicate or contradictory totals",()=>{
  const start=iso(-10000);
  const grade=extra=>{
    const row={sport:"basketball_nba",league:"NBA",market:"Points + Rebounds + Assists",period:"Full game",
      playerId:"42",player:"Test Player",eventId:"123",eventStart:start,capturedAt:now-20000,result:"pending",side:"MORE",line:14.5};
    const stats=[["points",10],["assists",2],["offensive_rebounds",0],["defensive_rebounds",3],...extra]
      .map(([stat_type,stat_value])=>({player_id:42,player_name:row.player,stat_type,stat_value}));
    settle(row,{sport_key:row.sport,id:123,commence_time:start,status:"final",stats},now);
    return row.result;
  };
  assert.equal(grade([]),"win");
  for(const extra of [[["rebounds",4]],[["points_rebounds_assists",16]],[["points_rebounds_assists",null]],[["rebounds",3],["rebounds",3]],
    [["points",10]],[["defensive_rebounds",3]]])assert.equal(grade(extra),"pending");
});

test("thrown final lookup keeps the publication, records a safe failure and honors cooldown",async()=>{
 const store=kv(),at=now+21600000;
 await track(store,{offers:[offer]},()=>assert.fail(),now);
 let calls=0;
 const next={...offer,eventId:"evt2",eventStart:iso(23000000),observedAt:iso(21599000),quoteExpiry:at+900000};
 await track(store,{offers:[next]},async()=>{calls++;throw Error("sensitive provider detail");},at);
 const state=await store.get("prop-tracker/v1");
 assert.equal(state.lastGradeRun.lookup,"unavailable");
 assert.equal(state.rows.find(r=>r.eventId==="evt1").result,"pending");
 assert.ok(state.rows.some(r=>r.eventId==="evt2"));
 assert.doesNotMatch(JSON.stringify(state),/sensitive provider detail/);
 await track(store,{offers:[]},async()=>{calls++;return box;},at+1000);
 assert.equal(calls,1);
});

test("the durable paper event cooldown also applies to a primary row without lastCheck",async()=>{
 const store=kv(),at=now+21600000;
 await track(store,{offers:[offer]},()=>assert.fail(),now);
 const state=await store.get("prop-tracker/v1");
 const {eventKey}=await import("./settled-history.js");
 state.paperChecks={[eventKey(offer)]:at-5000};
 await store.put("prop-tracker/v1",JSON.stringify(state));
 let calls=0;
 await track(store,{offers:[]},async()=>{calls++;return box;},at);
 assert.equal(calls,0);
 await track(store,{offers:[]},async()=>{calls++;return box;},at+21600000);
 assert.equal(calls,1);
 assert.equal((await store.get("prop-tracker/v1")).lastGradeRun.lookup,"final");
});

test("live grading rejects conflicting labels for one athlete before outcomes and DNP voids",()=>{
  const grade=(stats,playerId="42")=>{
    const row={...offer,sport:"basketball_nba",league:"NBA",market:"Points",player:"José Test",playerId,
      capturedAt:now,result:"pending"};
    settle(row,{...box,sport_key:row.sport,stats},now+21600000);
    return row.result;
  };
  const points={player_id:42,player_name:"Jose Test",stat_type:"points",stat_value:3};
  const other={...points,stat_type:"assists",player_name:"Another Player"};
  const dnp={...points,stat_value:0,played:false};
  assert.equal(grade([points,other]),"pending");
  assert.equal(grade([other,dnp]),"pending");
  assert.equal(grade([points,{...other,player_id:43}]),"win");
  assert.equal(grade([points,{...other,player_name:"José Test"}]),"win");
  assert.equal(grade([dnp]),"void");
  // A name-only legacy row cannot choose between two IDs by market availability.
  const homonym={...other,player_id:43,player_name:"José Test"};
  assert.equal(grade([points,homonym],null),"pending");
  assert.equal(grade([points,homonym]),"win");
});

test("exact NBA finals can settle a rebound split from total and complement only",()=>{
 const sport="basketball_nba";
 for(const [market,other,stat] of [["Offensive rebounds","defensive_rebounds","offensive_rebounds"],
     ["Defensive rebounds","offensive_rebounds","defensive_rebounds"]]){
   const run=(pairs,patch={})=>{
     const row={...offer,sport,league:"NBA",market,capturedAt:now,result:"pending",...patch};
     settle(row,{...box,sport_key:sport,stats:pairs.map(([stat_type,stat_value,player_id="p1"])=>({
       player_id,player_name:offer.player,stat_type,stat_value}))},now+21600000);
     return row;
   };
   const total=["rebounds",8],part=[other,5];
   assert.equal(run([total,part]).result,"win");
   assert.equal(run([total,[other,8]]).actual,0);
   for(const pairs of [[total],[part],[total,part,total],[total,part,part],[total,[other,5,"p2"]],
     [total,[other,9]],[total,[other,1.5]],[total,[stat,9]],[total,part,[stat,4]],[total,part,[stat,null]]])
     assert.equal(run(pairs).result,"pending");
   for(const patch of [{period:"First half"},{playerId:null},{league:"CBB"}])
     assert.equal(run([total,part],patch).result,"pending");
 }
});

test("finals and cancellations require an explicit event-time offset",()=>{
 const at=now+7*3600000;
 for(const status of ["final","cancelled"]){
  const row={...offer,capturedAt:now,result:"pending"};
  settle(row,{...box,status,commence_time:offer.eventStart.slice(0,-1)},at);
  assert.equal(row.result,"pending");
  const local=new Date(Date.parse(offer.eventStart)-8*3600000).toISOString().replace("Z","-08:00");
  settle(row,{...box,status,commence_time:local},at);
  assert.equal(row.result,status==="final"?"win":"void");
 }
});

test("a scheduled final for an exact sibling start recovers pending rolling forecasts without regrading older results",async()=>{
 const key="prop-tracker/v1",store=kv(),after=now+6*3600000;
 const older={...offer,kind:"lean",consensus:.56,capturedAt:now,result:"pending"};
 const sibling={...older,eventStart:iso(660000)};
 const settled={...sibling,market:"Shots on goal",line:1.5,result:"loss",actual:0,gradedAt:after-1000};
 const wrongPlayer={...sibling,playerId:"another",player:"Other Skater"};
 const wrongEvent={...sibling,eventId:"another-event"};
 await store.put(key,JSON.stringify({rows:[older,sibling,settled,wrongPlayer,wrongEvent],
   topTenRows:[{...sibling,kind:"top_ten"}]}));
 const snapshot={offers:[]},returned={...box,commence_time:sibling.eventStart};
 let calls=0;
 await track(store,snapshot,path=>{calls++;assert.equal(path,"hockey_nhl/events/evt1/stats");return returned;},after);
 const state=await store.get(key);
 assert.equal(calls,1);
 assert.equal(state.rows[0].result,"pending");
 assert.equal(state.rows[1].result,"win");
 assert.equal(state.rows[1].actual,3);
 assert.equal(state.topTenRows[0].result,"win");
 assert.equal(state.rows[2].result,"loss");
 assert.equal(state.rows[2].actual,0);
 assert.equal(state.rows[2].gradedAt,after-1000);
 assert.equal(state.rows[3].result,"pending");
 assert.equal(state.rows[4].result,"pending");
 assert.equal(state.settledHistory?.length,1);
 assert.equal(state.settledHistory[0].key,JSON.stringify([offer.sport,offer.eventId,Date.parse(sibling.eventStart)]));
 assert.equal(state.settledHistory[0].observed,after);
 assert.equal(snapshot.models.gradingQueue.lookup,"event_mismatch");
 assert.deepEqual(snapshot.models.gradingQueue.eventMismatch,{reason:"start_mismatch",sport:older.sport,
   requestedStart:older.eventStart,returnedStart:sibling.eventStart,deltaMinutes:1,returnedStatus:"final"});
 assert.deepEqual(state.lastGradeRun.eventMismatch,snapshot.models.gradingQueue.eventMismatch);
 assert.equal(snapshot.models.gradingQueue.exactSiblingTrackerRecovered,2);
 assert.equal(state.lastGradeRun.exactSiblingTrackerRecovered,2);
 assert.equal(state.paperChecks[JSON.stringify([offer.sport,offer.eventId,Date.parse(sibling.eventStart)])],after);
});

test("sibling rolling recovery rejects wrong provider events, unqualified clocks, and non-final responses",async()=>{
 const key="prop-tracker/v1",after=now+6*3600000;
 const older={...offer,kind:"lean",consensus:.56,capturedAt:now,result:"pending"};
 const sibling={...older,eventStart:iso(660000)};
 for(const [changes,reason] of [[{id:"other"},"event_id_mismatch"],[{sport_key:"football_nfl"},"sport_mismatch"],
   [{status:"in_progress"},"start_mismatch"],[{failure:"unavailable"},undefined],
   [{commence_time:sibling.eventStart.slice(0,-1)},"invalid_returned_start"],[{commence_time:iso(720000)},"start_mismatch"]]){
   const store=kv();await store.put(key,JSON.stringify({rows:[older,sibling]}));
   const snapshot={offers:[]};let calls=0;
   await track(store,snapshot,()=>{calls++;return {...box,commence_time:sibling.eventStart,...changes};},after);
   const state=await store.get(key);
   assert.equal(calls,1);
   assert.equal(state.rows[1].result,"pending");
   assert.equal(snapshot.models.gradingQueue.exactSiblingTrackerRecovered??0,0);
   const diagnostic=snapshot.models.gradingQueue.eventMismatch;
   assert.equal(diagnostic?.reason,reason);
   if(diagnostic){
     assert.equal(diagnostic.sport,older.sport);
     assert.equal(diagnostic.eventId,undefined);
     assert.equal(diagnostic.playerId,undefined);
     assert.equal(diagnostic.stats,undefined);
     if(reason!=="start_mismatch"){assert.equal(diagnostic.returnedStart,undefined);assert.equal(diagnostic.deltaMinutes,undefined);}
   }
 }
});
