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
  const get=async path=>({sport_key:"hockey_nhl",player_name:"Player"+path.split("/")[2].slice(1),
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
