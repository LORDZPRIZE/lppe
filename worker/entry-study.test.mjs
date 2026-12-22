import test from "node:test";
import assert from "node:assert/strict";
import {freeze,replay,summary,gradeStudy,legs,page,report,studyKey,identity,daily} from "./entry-study.js";
import {settle} from "./pick-tracker.js";
const now=Date.parse("2026-12-18T17:00:00Z");
const stamp=t=>new Date(t).toISOString();
function pool(t=now){
  return Array.from({length:6},(_,i)=>[1,5].map(n=>{
    const p=n===1?.61:.55;
    return {sport:"basketball_nba",league:"NBA",eventId:"g"+i,eventStart:stamp(t+3600000),player:"Player "+i,
      playerId:"p"+i,market:n===1?"Points":"Rebounds",period:"Full game",side:"MORE",line:8.5,tier:"standard",
      observedAt:stamp(t),quoteExpiry:t+600000,consensus:{n,probability:p,agree:n,spread:0},
      quotes:Array.from({length:n},(_,j)=>({book:"source"+j,at:stamp(t),over:-140,under:120,more:p}))};
  })).flat();
}
const board=t=>({status:"current",checkedAt:stamp(t),entryPool:pool(t)});
test("freeze paired entries once per PT day and size, from 9am, excluding stale scans",async()=>{
  assert.equal(freeze([],board(now-1),now-1).length,0);
  assert.equal(freeze([],board(now),now+1800000).length,0);
  const pairs=freeze([],board(now),now);
  assert.equal(pairs.length,4);
  for(const p of pairs){
    assert.equal(p.books.length,p.size);
    assert(p.books.every(r=>r.n===5));
    assert(p.probability.every(r=>r.n===1));
  }
  assert.deepEqual(freeze(pairs.slice(0,3),board(now),now+1).map(p=>p.size),[6]);
  assert.equal(freeze(pairs,board(now+86400000),now+86400000).length,4);
  await daily({get:async()=>pairs},async()=>assert.fail(),now);
});
test("settle exact finals and require both entries completely graded, omit voids and ties",()=>{
  const pairs=freeze([],board(now),now),rows=legs(pairs),results={};
  assert.equal(rows.length,12);
  for(let i=0;i<6;i++){
    const box={status:"final",id:"g"+i,sport_key:"basketball_nba",commence_time:stamp(now+3600000),
      stats:["points","rebounds"].map(stat_type=>({stat_type,player_id:"p"+i,player_name:"Player "+i,
        stat_value:stat_type==="points"&&i===1?6:10}))};
    gradeStudy(rows,results,{...box,id:"wrong"},now+36000000,settle);
    assert.equal(Object.keys(results).length,2*i);
    gradeStudy(rows,results,box,now+36000000,settle);
  }
  for(const x of summary(pairs,results)){
    assert.equal(x.n,1);assert.equal(x.books,1);assert.equal(x.probability,0);
  }
  results[identity(pairs[0].books[0])]="pending";
  assert.equal(summary(pairs,results)[0].pending,1);
  for(const v of ["push","void"]){
    results[identity(pairs[0].books[0])]=v;
    assert.equal(summary(pairs,results)[0].excluded,1);
  }
});
test("historical replay does not join scans or use results to choose the slate",async()=>{
  const rows=pool().slice(0,10).map(r=>({...r,captured_at:now,event_id:r.eventId,event_start:r.eventStart,
    player_id:r.playerId,observed_at:r.observedAt,market_probability:r.consensus.probability,books:r.consensus.n,
    quotes_json:JSON.stringify(r.quotes),result:r.market==="Points"?"win":"loss"}));
  assert.equal(replay(rows.map((r,i)=>({...r,captured_at:now+i}))).rows[0].pairs,0);
  const s=replay(rows.concat(rows.map(r=>({...r,captured_at:now+30000,result:"win"}))));
  assert.equal(s.rows[0].probability,1);assert.equal(s.rows[0].books,0);assert.equal(s.rows[3].n,0);
  const r=await report({PRIZEPICKS_BOARD:{get:async k=>k===studyKey?freeze([],board(now),now):{}},
    PRIZEPICKS_HISTORY_DB:{prepare:()=>({bind:()=>({all:async()=>({results:rows})})})}});
  assert.equal(r.daily[3].pending,1);assert.match(page(r),/Limited historical replay/);
});

import {threeWay} from "./entry-study.js";
test("balanced trial requires corroborated prices and leaves the paired history intact",()=>{
 const first=board(now);
 const singles=first.entryPool.filter(r=>r.consensus.n===1);
 assert.equal(freeze([],{...first,entryPool:singles},now)[0].balanced,undefined);
 const pairs=freeze([],first,now);
 const p=pairs[0];
 assert.equal(p.balanced.length,3);
 assert(p.balanced.every(r=>r.n===5&&r.p===.55));
 assert.equal(threeWay([{...p,balanced:undefined}],{})[0].eligible,0);
 const results=Object.fromEntries(legs(pairs).map(r=>[identity(r),"win"]));
 assert.equal(threeWay(pairs,results)[0].balanced,1);
 results[identity(p.probability[0])]="pending";
 assert.equal(threeWay(pairs,results)[0].n,0);
 results[identity(p.probability[0])]="void";
 assert.equal(threeWay(pairs,results)[0].excluded,1);
});
test("entry comparison reports uncertainty and complete-pair coverage without declaring a winning size",()=>{
 const pairs=freeze([],board(now),now);
 const results=Object.fromEntries(legs(pairs).map(r=>[identity(r),"win"]));
 const complete=summary(pairs,results)[0];
 assert.equal(complete.coverage,1);
 assert.equal(complete.booksInterval[1],1);
 assert(complete.booksInterval[0]<.5);
 assert.deepEqual(complete.probabilityInterval,complete.booksInterval);
 delete results[identity(pairs[0].books[0])];
 const pending=summary(pairs,results)[0];
 assert.equal(pending.coverage,0);
 assert.equal(pending.booksInterval,null);
 assert.match(page({daily:summary(pairs,results)}),/95% Wilson/);
});
