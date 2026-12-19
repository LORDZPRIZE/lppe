import test from "node:test";
import assert from "node:assert/strict";
import {standardEntries} from "../verified-picks.js";
const now=Date.parse("2026-12-18T22:00:00Z"),stamp=new Date(now).toISOString();
function leg(i,p=.6) {
  return {league:"NBA",team:"T"+i,player:"Sample "+i,playerId:i+1,market:"Points",side:i%2?"LESS":"MORE",
    line:12.5,eventId:"event"+i,eventStart:new Date(now+3600000).toISOString(),observedAt:stamp,
    quoteExpiry:now+120000,confirmedUntil:now+90000,expiresAt:now+180000,tier:"standard",verified:true,
    quotes:["book1","book2"].map(book=>({book,over:100,under:-115,at:stamp})),
    consensus:{probability:p,n:2,agree:2,spread:.03}};
}
const board=(...rows)=>({status:"current",checkedAt:stamp,topTen:rows});
test("3 to 6 multiply the listed sides exactly once, including LESS, and refresh at clearance expiry",()=>{
  const data=board(...Array.from({length:6},(_,i)=>leg(i)));
  const r=standardEntries(data,now);
  assert.equal(r.until,now+90000);
  for(let n=3;n<=6;n++) {
    const x=r.entries[n];
    assert.equal(x.rows.length,n);
    assert(Math.abs(x.probability-.6**n)<1e-10);
    assert.equal(x.research,false);
    assert.equal(x.breakEven,1/x.probability);
  }
  assert.deepEqual(standardEntries(data,now+90000).entries,{});
});
test("search considers non-greedy alternatives from published sport lists",()=>{
  const data=board(leg(0,.75),{...leg(1,.74),playerId:1},leg(2,.65),leg(3,.51));
  data.topTenBySport=[{rows:[{...leg(4,.7),eventId:"event0"}]}];
  const r=standardEntries(data,now);
  assert.deepEqual(r.entries[3].rows.map(o=>o.player),["Sample 1","Sample 4","Sample 2"]);
  assert.equal(r.entries[4].rows.length,4);
  assert(!r.entries[5]);
});
test("hold, conflicts, promotions, partial or duplicate quotes and related legs cannot fill an entry",()=>{
  const p=leg(2);
  for(const changes of [{tier:"goblin"},{tier:"demon"},{team:"T0"},{player:"Sample 1"},{playerId:1},
    {eventId:"event0"},{eventStart:stamp},{confirmedUntil:now},{line:4},{quoteExpiry:now},{expiresAt:now},
    {blockers:["history_opposes"]},{blockers:["availability_hold"]},{blockers:["books_disagree"]},
    {consensus:{...p.consensus,n:1}},{consensus:{...p.consensus,agree:1}},{quotes:[p.quotes[0],p.quotes[0]]},
    {quotes:[p.quotes[0],{...p.quotes[1],at:new Date(now-1800001).toISOString()}]}])
    assert.deepEqual(standardEntries(board(leg(0),leg(1),{...p,...changes}),now).entries,{},JSON.stringify(changes));
});
test("research is separate and stale or failed boards clear immediately",()=>{
  const data=board(leg(0),leg(1),{...leg(2),verified:false,blockers:["history_unverified"]});
  assert(standardEntries(data,now).entries[3].research);
  assert.deepEqual(standardEntries(data,now,true).entries,{});
  for (const patch of [{status:"stale"},{readFailed:true},{checkedAt:new Date(now-1800000).toISOString()}])
    assert(standardEntries({...data,...patch},now).unavailable);
});

import {entryPool} from "../worker/sport-views.js";
function researchLeg(i,p=.6) {
 const r=leg(i,p);
 return {...r,league:["NHL","NFL","CFB","NBA","CBB","MLB"][i%6],
  team:undefined,eventStart:new Date(now+86400000).toISOString(),
  verified:false,confirmedUntil:undefined,expiresAt:undefined,blockers:["availability_unverified","history_unverified"],
  consensus:{probability:p,n:1,agree:1,spread:0},quotes:[{...r.quotes[0],more:r.side==="MORE"?p:1-p}]};
}
test("all four sizes use the best upcoming standard props across leagues without requiring verification",()=>{
 const offers=Array.from({length:6},(_,i)=>researchLeg(i,.7-.02*i));
 const data={...board(leg(9,.51)),entryPool:entryPool({status:"current",offers},now)};
 const result=standardEntries(data,now);
 for(const n of [3,4,5,6]){
  const entry=result.entries[n];
  assert.equal(entry.research,true);
  assert.deepEqual(entry.rows.map(r=>r.league),offers.slice(0,n).map(r=>r.league));
  assert.equal(entry.probability,offers.slice(0,n).reduce((a,r)=>a*r.consensus.probability,1));
 }
 assert.deepEqual(standardEntries(data,now,true).entries,{});
 assert.deepEqual(standardEntries(data,now+120000).entries,{});
});
test("additional feed blocks cross-market injury holds, stale prices, promotions and duplicated quotes",()=>{
 const r=researchLeg(0);
 for(const patch of [{tier:"goblin"},{tier:"demon"},{quotes:[]},{quoteExpiry:now},{eventStart:stamp},
   {suspended:true},{blockers:["ambiguous_player"]},{blockers:["books_disagree"]},{available:false},
   {quotes:[{...r.quotes[0],at:new Date(now-1800001).toISOString()}]}])
   assert.deepEqual(entryPool({status:"current",offers:[{...r,...patch}]},now),[]);
 const hold={...r,market:"Shots",blockers:["availability_hold"]};
 assert.deepEqual(entryPool({status:"current",offers:[r,hold]},now),[]);
 assert.deepEqual(entryPool({status:"stale",offers:[r]},now),[]);
});
