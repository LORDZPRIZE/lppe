import test from "node:test";
import assert from "node:assert/strict";
import {claimFeed} from "./feed-rotation.js";
import {explorationPlan} from "./propline-markets.js";
import {collectFreeBoard} from "./free-board.js";
const start=Date.parse("2026-12-17T21:15Z");
function ledger(){
 const state=new Map();
 state.put=state.set;
 state.transaction=fn=>fn(state);
 return state;
}
test("two half-hour scans per hour cover seven rotating feeds before repeating, even after gaps",async()=>{
 const state=ledger(),attempts=[];
 for(let i=0;i<21;i++){
   const time=start+i*1800000+(i>=4?7200000:0);
   attempts.push(await claimFeed(state,time));
   assert.equal(await claimFeed(state,time),null);
   assert.equal(await claimFeed(state,time-900000),null);
 }
 for(let i=0;i<=14;i++)assert.deepEqual(new Set(attempts.slice(i,i+7)),new Set(explorationPlan));
});
test("failed rotation ledger skips optional work",async()=>{
 assert.equal(await claimFeed({transaction:async()=>{throw Error("unavailable")}},start),null);
});
test("scheduled collector changes feeds across half-hour slots within the existing request limit",async t=>{
 const state=ledger(),kv=new Map(),calls=[];
 let time=start,remaining=200;
 t.mock.method(Date,"now",()=>time);
 t.mock.method(globalThis,"fetch",async url=>{
   calls.push(url);
   return Response.json([],{headers:{"X-Daily-Limit":"1000","X-Daily-Remaining":String(remaining)}});
 });
 const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async k=>kv.get(k),put:async(k,v)=>kv.set(k,JSON.parse(v))}};
 const seen=[];
 for(let i=0;i<8;i++){
   time=start+i*1800000;remaining=i===2?0:200;
   calls.length=0;
   await collectFreeBoard(env,time,()=>assert.fail(),state);
   const board=kv.get("free-board/v1");
   assert.equal(calls.length,remaining?10:9);
   if(!remaining){assert.equal(board.rotationCheck,"quota_unconfirmed");continue;}
   seen.push(board.rotationCheck);
   assert.ok(calls.at(-1).includes(board.rotationCheck));
 }
 assert.deepEqual(new Set(seen),new Set(explorationPlan));
});

import {PROPLINE_SPORTS} from "./player-availability.js";
import {dataHealth} from "./data-health.js";
test("idle targeted slot uses one reserved free read only with same-slot quota and preserves board age",async t=>{
 const stamp=new Date(start).toISOString(),state=ledger(),kv=new Map(),calls=[];
 const original={slot:start-900000,checkedAt:new Date(start-900000).toISOString(),offers:[],rotation:[]};
 kv.set("free-board/v1",original);
 kv.put=(k,v)=>kv.set(k,JSON.parse(v));
 const env={PRIZEPICKS_BOARD:kv,PROPLINE_API_KEY:"fixture"};
 t.mock.method(Date,"now",()=>start+1000);
 t.mock.method(globalThis,"fetch",async url=>{calls.push(url);return Response.json([])});
 const run=()=>collectFreeBoard(env,start,()=>assert.fail(),state,"coverage");
 const reports=Object.fromEntries(Object.keys(PROPLINE_SPORTS).map(k=>[k,{status:"ok",freeHeadroom:true}]));
 const sample={observedAt:stamp,reports};
 kv.set("availability/live/v1/"+Math.floor(start/900000),sample);
 await run();
 state.set("coverageReads",{slot:start,day:stamp.slice(0,10),count:1});
 sample.observedAt=original.checkedAt;await run();
 sample.observedAt=stamp;reports.nfl.freeHeadroom=false;await run();
 reports.nfl.freeHeadroom=true;state.set("propLineResume",start+2000);await run();
 assert.equal(calls.length,0);
 state.delete("propLineResume");await run();await run();
 assert.equal(calls.length,1);assert.equal(kv.get("free-board/v1"),original);
 const health=await dataHealth(env,explorationPlan,start+2000);
 assert.equal(health.targetCheckedAt,new Date(start+1000).toISOString());
 assert.ok(explorationPlan.includes(health.targetFeed));
 assert.equal(health.cache.boardCheckedAt,original.checkedAt);
 assert.equal(health.sports.filter(s=>s.checkedAt).length,1);
});
test("first production cycle starts with the oldest archived observation",async()=>{
 const seed=Object.fromEntries(explorationPlan.map((sport,i)=>[sport+":odds",{latest:{sport,checkedAt:new Date(start-(i+1)*60000).toISOString()}}]));
 const state=ledger();
 assert.equal(await claimFeed(state,start,seed),explorationPlan.at(-1));
 assert.equal(await claimFeed(state,start+900000,seed),explorationPlan.at(-2));
});
test("an unsuccessful targeted check preserves the last successful timestamp and board age",async()=>{
 const old=new Date(start-3600000).toISOString(),recent=new Date(start).toISOString();
 const prior={sport:"tennis",kind:"odds",checkedAt:old,status:"current"};
 const failed={...prior,checkedAt:recent,status:"unavailable"};
 const kv=new Map([["prop-tracker/v1",{coverageLedger:{"tennis:odds":{latest:prior,lastSuccessful:prior}}}],["target-checks/v1",{checkedAt:recent,ledger:{"tennis:odds":{latest:failed}}}]]);
 const health=await dataHealth({PRIZEPICKS_BOARD:kv},["tennis"],start+10);
 assert.equal(health.sports[0].status,"failed");assert.equal(health.sports[0].lastSuccessfulAt,old);
 assert.equal(health.sports[0].freshness,"stale");assert.equal(health.cache.boardCheckedAt,null);
});
