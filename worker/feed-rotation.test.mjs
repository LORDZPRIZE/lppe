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
