import test from "node:test";
import assert from "node:assert/strict";
import {settle,track} from "./pick-tracker.js";
import {retainFinal,attachSettledHistory,cachedFinal} from "./settled-history.js";
import {evidenceLines} from "../prop-panels.js";
const hour=3600000,now=Date.parse("2026-12-17T21:00:00Z"),iso=t=>new Date(t).toISOString();
const row=(eventId="g",extra={})=>({kind:"top_ten",sport:"basketball_nba",league:"NBA",eventId,playerId:"nba:123",player:"Player",
 eventStart:iso(now-9*hour),observedAt:iso(now-10*hour),capturedAt:now-10*hour,market:"Points",period:"Full game",
 tier:"standard",side:"MORE",line:10.5,consensus:.6,books:3,result:"pending",rank:1,...extra});
const stat=(extra={})=>({player_id:"nba:123",player_name:"Player",stat_type:"points",stat_value:14,...extra});
const box=(r,stats=[stat()],extra={})=>({id:r.eventId,sport_key:r.sport,commence_time:r.eventStart,status:"final",stats,...extra});
const active=(extra={})=>({...row("next"),eventStart:iso(now+2*hour),observedAt:iso(now+1000),reference:.60,
 consensus:{probability:.60,n:3},quoteExpiry:now+hour,...extra});
function kvFor(state){
 const values=new Map([["prop-tracker/v1",structuredClone(state)]]);
 return {get:k=>values.get(k),put:(k,v)=>values.set(k,JSON.parse(v))};
}
const blank=()=>({offers:[],checkedAt:iso(now),coverageChecks:[]});
test("Top 10-only grading uses at most one existing full-scan lookup, only with explicit free headroom",async ctx=>{
 ctx.mock.method(globalThis,"fetch",()=>{throw Error("unexpected provider call")});
 const r=row(),kv=kvFor({rows:[],topTenRows:[r,row("next")]});
 const calls=[],lookup=async path=>{calls.push(path);return box(r);};
 await track(kv,blank(),lookup,now,false,null,true);
 await track(kv,blank(),lookup,now,true,null,false);
 assert.deepEqual(calls,[]);
 const snapshot=blank();
 await track(kv,snapshot,lookup,now,true,null,true);
 assert.deepEqual(calls,["basketball_nba/events/g/stats"]);
 assert.equal(kv.get("prop-tracker/v1").topTenRows[0].result,"win");
 assert.equal(snapshot.models.gradingQueue.topTenOnly,true);
 assert.equal(snapshot.models.settledHistory.events,1);
});
test("oldest unchecked event across regular and Top 10 queues; no duplicate event calls and shared cooldown for new side",async()=>{
 const a=row("g",{kind:"lean"}),b=row("older",{eventStart:iso(now-12*hour),capturedAt:now-13*hour,observedAt:iso(now-13*hour)});
 const kv=kvFor({rows:[a],topTenRows:[b,{...a,kind:"top_ten"}]});
 const calls=[],lookup=async path=>{calls.push(path);return null;};
 await track(kv,blank(),lookup,now,true,null,true);
 assert.equal(calls[0],"basketball_nba/events/older/stats");
 await track(kv,blank(),lookup,now+hour,true,null,true);
 assert.equal(calls[1],"basketball_nba/events/g/stats");
 kv.get("prop-tracker/v1").topTenRows.push({...b,line:12.5});
 await track(kv,blank(),lookup,now+2*hour,true,null,true);
 assert.equal(calls.length,2);
 await track(kv,blank(),lookup,now+6*hour,true,null,true);
 assert.equal(calls[2],"basketball_nba/events/older/stats");
});
test("matching finals settle regular and Top 10 together and capture each athlete/stat once",async()=>{
 const r=row(),kv=kvFor({rows:[{...r,kind:"lean"}],topTenRows:[r,{...r,line:16.5}]});
 const snapshot=blank();
 await track(kv,snapshot,async()=>box(r,[stat(),stat({player_id:"nba:456",player_name:"Other",stat_value:7})]),now,true,null,true);
 const state=kv.get("prop-tracker/v1");
 assert.equal(state.rows[0].result,"win");
 assert.deepEqual(state.topTenRows.map(r=>r.result),["win","loss"]);
 assert.equal(state.settledHistory.length,1);assert.equal(snapshot.models.settledHistory.stats,2);
});
test("final-only research matches stable player, sport, full game, exact stat and capture chronology without upgrading picks",()=>{
 const r=row(),state={};
 assert.equal(retainFinal(state,box(r),r,now),true);
 const offers=[active(),active({playerId:"wrong"}),active({market:"Rebounds"}),active({period:"1st half"}),
  active({player:"Other"}),active({observedAt:iso(now-1)}),active({eventId:"g"}),active({tier:"goblin"})];
 const before=structuredClone(offers[0]);
 const summary=attachSettledHistory(state,offers,now+2000);
 assert.equal(summary.matchingSides,1);
 assert.equal(offers[0].settledHistory.games,1);assert.equal(offers[0].settledHistory.mean,14);
 const {settledHistory,...unchanged}=offers[0];assert.deepEqual(unchanged,before);
 assert.ok(offers.slice(1).every(o=>!o.settledHistory));
 assert.match(evidenceLines(offers[0],now+2000).join(" "),/partial sample, research only/);
});
test("reject nonfinal, wrong identity, DNP, duplicate stats and conflicting player names; corrections replace the old observation",()=>{
 const r=row(),state={};
 for(const b of [box(r,[stat()],{status:"live"}),box(r,[stat()],{id:"other"}),box(r,[stat()],{sport_key:"hockey_nhl"}),
  box(r,[stat()],{commence_time:iso(now-8*hour)}),box(r,[stat({did_not_play:true})]),box(r,[stat(),stat()]),
  box(r,[stat(),stat({stat_type:"rebounds",player_name:"Other"})])]) assert.equal(retainFinal(state,b,r,now),false);
 assert.equal(retainFinal(state,box(r),r,now),true);
 assert.equal(retainFinal(state,box(r,[stat({stat_value:8})]),r,now+hour),true);
 const o=active({observedAt:iso(now+hour+1)});
 assert.equal(attachSettledHistory(state,[o],now+hour+2).stats,1);
 assert.equal(o.settledHistory.mean,8);
 assert.equal(retainFinal(state,box(r,[]),r,now+hour+3),false);
 assert.equal(attachSettledHistory(state,[o],now+hour+4).events,0);
 assert.equal(o.settledHistory,undefined);
});
test("malformed paths, future and aged Top 10 records cannot create speculative calls",async()=>{
 const kv=kvFor({rows:[],topTenRows:[row("../x"),row("future",{eventStart:iso(now+hour)}),
  row("too-old",{eventStart:iso(now-80*hour),capturedAt:now-81*hour,observedAt:iso(now-81*hour)})]});
 let calls=0;await track(kv,blank(),async()=>{calls++;return null;},now,true,null,true);
 assert.equal(calls,0);
 assert.equal(kv.get("prop-tracker/v1").topTenRows[2].result,"unresolved");
});
test("retained exact boxes repair pending rolling and confidence grades, never rewrite settled outcomes",async()=>{
 const r=row("g",{eventStart:iso(now-80*hour),capturedAt:now-81*hour,observedAt:iso(now-81*hour),result:"unresolved"});
 const known={...r,result:"loss",actual:8,gradedAt:now-70*hour};
 const state={rows:[{...r,kind:"lean"}, {...known,kind:"verified"}],topTenRows:[r,{...r,market:"Rebounds"}],
   confidenceStudy:{version:"confidence-ranking-v1",events:[{sport:r.sport,eventId:r.eventId,eventStart:r.eventStart,capturedAt:r.capturedAt,
     baseline:{...r},challenger:{...known}}]}};
 assert(retainFinal(state,box(r),r,now-1000));
 const kv=kvFor(state),d={prepare:()=>({bind:()=>({all:async()=>({results:[]}),run:async()=>({})})}),batch:async()=>[]};
 const snapshot=blank();
 await track(kv,snapshot,()=>assert.fail("extra lookup"),now,true,d,false);
 const s=kv.get("prop-tracker/v1");
 assert.equal(s.rows[0].result,"win");
 assert.equal(s.rows[1].result,"loss");
 assert.equal(s.topTenRows[0].result,"win");
 assert.equal(s.topTenRows[1].result,"unresolved");
 assert.equal(s.confidenceStudy.events[0].baseline.result,"win");
 assert.equal(s.confidenceStudy.events[0].challenger.result,"loss");
 assert.equal(snapshot.models.gradingQueue.cachedTrackerRecovered,3);
});

test("cached replay preserves the veto from contradictory direct totals",()=>{
 const r=row("g",{market:"Points + Rebounds + Assists",line:28.5});
 const other=row("g",{playerId:"nba:456",player:"Teammate"});
 const stats=[
  stat({stat_value:22}),stat({stat_type:"rebounds",stat_value:6}),stat({stat_type:"assists",stat_value:7}),
  stat({stat_type:"points_rebounds_assists",stat_value:32}),stat({stat_type:"points_rebounds_assists",stat_value:38}),
  stat({player_id:other.playerId,player_name:other.player})
 ];
 const final=box(r,stats),state={};
 settle(r,final,now);
 assert.equal(r.result,"pending");
 assert.equal(retainFinal(state,final,r,now),true);
 const cached=cachedFinal(state.settledHistory[0],now);
 settle(r,cached,now);
 settle(other,cached,now);
 assert.equal(r.result,"pending");
 assert.equal(other.result,"win");
});

test("retained research withholds reused event IDs only after both exact starts were observed",()=>{
 const r=row(),rescheduled=row("g",{eventStart:iso(now-8*hour)});
 const teammate={player_id:"nba:456",player_name:"Teammate",stat_value:20};
 const independent=row("independent",{eventStart:iso(now-7*hour)});
 const state={};
 assert(retainFinal(state,box(r,[stat(),stat(teammate)]),r,now-4*hour));
 assert(retainFinal(state,box(independent,[stat({stat_value:17})]),independent,now-3*hour));
 assert(retainFinal(state,box(rescheduled,[stat({stat_value:8})]),rescheduled,now-2*hour));
 const early=active({observedAt:iso(now-2.5*hour)}),late=active({observedAt:iso(now)});
 const other=active({playerId:teammate.player_id,player:teammate.player_name,observedAt:iso(now)});
 const summary=attachSettledHistory(state,[early,late,other],now);
 assert.equal(summary.events,3);
 assert.equal(early.settledHistory.games,2);
 assert.equal(early.settledHistory.mean,15.5);
 assert.equal(late.settledHistory.games,1);
 assert.equal(late.settledHistory.mean,17);
 assert.equal(other.settledHistory.games,1);
 assert.equal(other.settledHistory.mean,20);
 assert.equal(state.settledHistory.length,3);
 for(const [forecast,expected] of [[r,14],[rescheduled,8]]){
   const retained=state.settledHistory.find(g=>g.eventId===forecast.eventId&&g.start===Date.parse(forecast.eventStart));
   settle(forecast,cachedFinal(retained,now),now);
   assert.equal(forecast.actual,expected);
 }
});

test("retained research withholds simultaneous finals before filtering the displayed market",()=>{
 for(const [sport,firstMarket,firstStat,otherMarket,otherStat] of [
  ["basketball_nba","Points","points","Rebounds","rebounds"],
  ["hockey_nhl","Shots on goal","shots_on_goal","Assists","assists"],
  ["football_nfl","Receptions","receptions","Receiving yards","receiving_yards"]
 ]){
   const r=row("g",{sport,market:firstMarket});
   const alias={...r,eventId:"alias",eventStart:r.eventStart.replace("12:00:00.000Z","07:00:00-05:00")};
   const state={};
   assert(retainFinal(state,box(r,[stat({stat_type:firstStat,stat_value:4})]),r,now-3*hour));
   assert(retainFinal(state,box(alias,[stat({stat_type:otherStat,stat_value:3})]),alias,now-2*hour));
   const early=active({sport,market:firstMarket,observedAt:iso(now-2.5*hour)});
   const late=active({sport,market:firstMarket,observedAt:iso(now)});
   const other=active({sport,market:otherMarket,observedAt:iso(now)});
   assert.equal(attachSettledHistory(state,[early,late,other],now).matchingSides,1,sport);
   assert.equal(early.settledHistory.games,1,sport);
   assert.equal(late.settledHistory,undefined,sport);
   assert.equal(other.settledHistory,undefined,sport);
   assert.equal(state.settledHistory.length,2,sport);
 }
});

test("retained research counts identical exact final copies once and holds contradictory copies as of publication",()=>{
 const r=row(),state={};
 assert(retainFinal(state,box(r),r,now-4*hour));
 const first=structuredClone(state.settledHistory[0]);
 const copy={...structuredClone(first),observed:now-3*hour};
 const conflict={...structuredClone(first),observed:now-2*hour};
 conflict.values[0][3]=8;
 state.settledHistory.push(copy,conflict);
 const independent=row("independent",{eventStart:iso(now-7*hour)});
 assert(retainFinal(state,box(independent,[stat({stat_value:17})]),independent,now-3.5*hour));
 const early=active({observedAt:iso(now-2.5*hour)}),late=active({observedAt:iso(now)});
 const summary=attachSettledHistory(state,[early,late],now);
 assert.equal(summary.matchingSides,2);
 assert.equal(early.settledHistory.games,2);
 assert.equal(early.settledHistory.mean,15.5);
 assert.equal(late.settledHistory.games,1);
 assert.equal(late.settledHistory.mean,17);
});

test("retained research tolerates reordered duplicate tuples but not conflicting participation vetoes",()=>{
 const r=row(),state={};
 assert(retainFinal(state,box(r,[stat(),stat({stat_type:"rebounds",stat_value:3})]),r,now-4*hour));
 const first=state.settledHistory[0];
 state.settledHistory.push({...structuredClone(first),observed:now-3*hour,values:[...first.values].reverse()});
 state.settledHistory.push({...structuredClone(first),observed:now-2*hour,values:[],blockedPlayers:[r.playerId]});
 const early=active({observedAt:iso(now-2.5*hour)}),late=active({observedAt:iso(now)});
 assert.equal(attachSettledHistory(state,[early,late],now).matchingSides,1);
 assert.equal(early.settledHistory.games,1);
 assert.equal(early.settledHistory.mean,14);
 assert.equal(late.settledHistory,undefined);
});

test("same-ID nameless final rows preserve live identity and participation vetoes during cache replay",()=>{
  const r=row(),other=row("g",{playerId:"nba:456",player:"Teammate"});
  for(const adverse of [
    stat({player_name:null,stat_type:"minutes",stat_value:0,did_not_play:true}),
    stat({player_name:" ",stat_value:8}),
    stat({player_name:undefined,stat_type:"rebounds",stat_value:3})
  ]){
    const state={},final=box(r,[stat(),adverse,stat({player_id:other.playerId,player_name:other.player})]);
    const live={...r};settle(live,final,now);
    assert.equal(live.result,"pending");
    assert.equal(retainFinal(state,final,r,now),true);
    assert.deepEqual(state.settledHistory[0].blockedPlayers,[r.playerId]);
    const cached=cachedFinal(state.settledHistory[0],now);
    const replay={...r};settle(replay,cached,now);
    assert.equal(replay.result,"pending");
    settle(other,cached,now);assert.equal(other.result,"win");
    const offers=[active(),active({playerId:other.playerId,player:other.player})];
    assert.equal(attachSettledHistory(state,offers,now+2000).matchingSides,1);
    assert.equal(offers[0].settledHistory,undefined);
    assert.equal(offers[1].settledHistory.mean,14);
    other.result="pending";
    // A later authoritative complete final may replace the veto.
    assert.equal(retainFinal(state,box(r,[stat()]),r,now+hour),true);
    assert.equal(state.settledHistory[0].blockedPlayers,undefined);
  }
});
