import test from "node:test";
import assert from "node:assert/strict";
import {planRotations,reconcileRotations} from "./rotation-history.js";

test("eight games use two four-match batches, rechecking schedule and ignoring stale roster fields",async()=>{
  const now=Date.parse("2026-12-12T17:00Z");
  let saved=null;
  const kv={get:async()=>saved,put:async(k,v)=>{saved=JSON.parse(v)}};
  const slate=new Map(Array.from({length:8},(_,i)=>["pair"+i,now+3600000*(i+2)]));
  const games=[...slate].map(([id,time])=>({id,start:new Date(time).toISOString()}));
  const results=games.map(g=>({schedule:[g],players:[{player:"A",id:g.id,team:"MIA",status:"active",
    games:[0,1,2,3].map(i=>({date:new Date(now-(i+1)*86400000).toISOString(),minutes:31,values:[1,2,3,4]}))}]}));
  const a=await planRotations(kv,slate,now);
  assert.equal(a.focused.length,4);
  await reconcileRotations(kv,a,results.slice(0,4),games,now);
  const b=await planRotations(kv,slate,now+1800000);
  assert.deepEqual(b.focused.map(([pair])=>pair),games.slice(4).map(g=>g.id));
  const reused=await reconcileRotations(kv,b,results.slice(4),games.slice(1),now+1800000);
  assert.equal(reused.length,3);
  assert.ok(reused.every(part=>part.players[0].status===undefined&&part.players[0].id!=="pair0"));
  assert.deepEqual((await planRotations(kv,slate,now+4*3600000)).current,{});
});
