import test from "node:test";
import assert from "node:assert/strict";
import {captureConfidence,confidenceSummary,shadowSelections,settleConfidence,ageConfidence} from "./confidence-study.js";
import {track,settle} from "./pick-tracker.js";
import {publishPicks} from "./prop-research-feed.js";
const t=Date.parse("2026-12-17T20:00:00Z"),iso=x=>new Date(t+x).toISOString();
const offer=(id,{p=.61,prices=[.52,.61,.68],old=-1200000,confirmed=false,history=0,...extra}={})=>({
  sport:"basketball_nba",league:"NBA",eventId:"g",eventStart:iso(7200000),player:"Player "+id,playerId:id,
  market:"Points",period:"Full game",line:15.5,side:"MORE",tier:"standard",observedAt:iso(old),quoteExpiry:t+old+1800000,
  consensus:{probability:p,n:prices.length,agree:prices.filter(x=>x>.5).length,spread:Math.max(...prices)-Math.min(...prices)},
  reference:p,books:prices.length,quotes:prices.map((more,i)=>({book:["fanduel","draftkings","betmgm"][i],more,over:-135,under:115,at:iso(old)})),
  ...(confirmed?{confirmedUntil:t+600000}:{}),...(history?{history:{games:history}}:{}),
  blockers:["history_unverified"],...extra});
const a=offer("a"),b=offer("b",{p:.57,prices:[.56,.57,.58],old:-60000,confirmed:true,history:12});

test("confidence ranking favors corroborated current evidence without changing market probability or live order",()=>{
 const feed={status:"current",offers:[a,b]},board=publishPicks(feed,t),before=structuredClone(board.topTen);
 const research=shadowSelections([a,b],[a],t);
 assert.equal(research.challenger[0].o.playerId,"b");
 assert.equal(research.challenger[0].p,b.consensus.probability);
 assert.equal(research.baseline[0].p,a.consensus.probability);
 captureConfidence({rows:[]},feed.offers,board.topTen,t);
 assert.deepEqual(publishPicks(feed,t).topTen,before);
 assert.deepEqual(feed.offers,[a,b]);
});
test("challenge fails closed for stale or duplicate books, alternate tiers, whole lines and hard holds",()=>{
 const unverified=[offer("old",{old:-1800000}),offer("whole",{line:16}),offer("goblin",{tier:"goblin"}),
   offer("dup",{quotes:[{...a.quotes[0],book:"unibet"},{...a.quotes[1],book:"ballybet"},{...a.quotes[2],book:"betparx"}]}),
   offer("held",{blockers:["availability_hold"]}),offer("held",{line:16.5}),offer("missing",{playerId:null}),
   offer("not_todays",{eventStart:iso(86400000)}),offer("started",{eventStart:iso(-1000)})];
 const result=shadowSelections([a,...unverified],[a],t);
 assert.equal(result.challenger.length,1);assert.equal(result.challenger[0].o.playerId,"a");
});
test("first paired game is frozen; later observations do not replace the selection",()=>{
 const state={};captureConfidence(state,[a,b],[a],t);
 assert.equal(state.confidenceStudy.events.length,1);
 const frozen=structuredClone(state.confidenceStudy.events[0]);
 captureConfidence(state,[b],[b],t+1000);
 assert.deepEqual(state.confidenceStudy.events,[frozen]);
 assert.equal(confidenceSummary(state.confidenceStudy,t+1000).distinctPairs,1);
 assert.equal(confidenceSummary(state.confidenceStudy,t+1000).status,"collecting_evidence");
});
const box={id:"g",sport_key:a.sport,commence_time:a.eventStart,status:"final",
 stats:[{player_id:"a",player_name:a.player,stat_type:"points",stat_value:10},
 {player_id:"b",player_name:b.player,stat_type:"points",stat_value:20}]};
const graded=t+10*3600000;
test("shared final grades both frozen selections, mismatches and absence do not invent outcomes",()=>{
 const state={};captureConfidence(state,[a,b],[a],t);
 settleConfidence(state.confidenceStudy,{...box,id:"wrong"},graded,settle);
 assert.equal(state.confidenceStudy.events[0].baseline.result,"pending");
 settleConfidence(state.confidenceStudy,box,graded,settle);
 const summary=confidenceSummary(state.confidenceStudy,graded);
 assert.equal(summary.gradedPairs,1);assert.equal(summary.paired.challengerWins,1);assert.equal(summary.paired.baselineWins,0);
 assert.equal(summary.status,"collecting_evidence");
});
test("unresolved first forecasts stay visible; identical choices and ungraded results cannot pass",()=>{
 const state={};captureConfidence(state,[a],[a],t);
 settleConfidence(state.confidenceStudy,box,graded,settle);
 assert.equal(confidenceSummary(state.confidenceStudy,graded).distinctPairs,0);
 const next={...a,eventId:"other"};
 captureConfidence(state,[next],[next],t+1);
 ageConfidence(state.confidenceStudy,t+80*3600000);
 const summary=confidenceSummary(state.confidenceStudy,t+80*3600000);
 assert.equal(summary.baseline.unresolved,1);assert.equal(summary.gradedPairs,0);
});
test("promotion review requires 50 distinct paired games, sufficient settlement, and improved hit rate plus both losses",()=>{
 const state={};captureConfidence(state,[a,b],[a],t);
 settleConfidence(state.confidenceStudy,box,graded,settle);
 const one=state.confidenceStudy.events[0];
 state.confidenceStudy.events=Array.from({length:49},(_,i)=>({...structuredClone(one),key:"g"+i,eventId:"g"+i,
  baseline:{...one.baseline,eventId:"g"+i},challenger:{...one.challenger,eventId:"g"+i}}));
 assert.equal(confidenceSummary(state.confidenceStudy,graded).status,"collecting_evidence");
 state.confidenceStudy.events.push({...structuredClone(one),key:"g50",eventId:"g50",
  baseline:{...one.baseline,eventId:"g50"},challenger:{...one.challenger,eventId:"g50"}});
 assert.equal(confidenceSummary(state.confidenceStudy,graded).status,"eligible_for_review");
 state.confidenceStudy.events[49].challenger.result="pending";
 assert.equal(confidenceSummary(state.confidenceStudy,graded).status,"collecting_evidence");
});
test("production tracker uses its original one grading lookup and never requests a challenger-only event",async ctx=>{
 const state={rows:[{...a,kind:"lean",capturedAt:t,consensus:a.consensus.probability,result:"pending",modelVersion:"pregame-v4"}]};
 captureConfidence(state,[a,b],[a],t);
 const other=offer("c",{eventId:"shadow-only"});
 captureConfidence(state,[other],[other],t+1);
 const kv=new Map([["prop-tracker/v1",state]]);
 kv.put=(k,v)=>kv.set(k,JSON.parse(v));
 const calls=[];
 ctx.mock.method(globalThis,"fetch",()=>{throw Error("unexpected provider network");});
 const snapshot={checkedAt:iso(graded-t),offers:[],coverageChecks:[]};
 await track(kv,snapshot,async path=>{calls.push(path);return box;},graded,true);
 assert.deepEqual(calls,["basketball_nba/events/g/stats"]);
 assert.equal(snapshot.models.confidenceChallenger.gradedPairs,1);
 assert.equal(kv.get("prop-tracker/v1").confidenceStudy.events.find(x=>x.eventId==="shadow-only").baseline.result,"pending");
});
