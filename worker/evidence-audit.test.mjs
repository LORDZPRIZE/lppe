import {test} from "node:test";
import assert from "node:assert/strict";
import {auditEvidence} from "./evidence-audit.js";
import {workloadTrial} from "./prop-matchups.js";
import {payoutTrial} from "../verified-picks.js";
const t=Date.parse("2026-12-01T10:00:00Z"),iso=x=>new Date(x).toISOString();
function row(i){
 const at=t+i*3600000;
 return {sport:"football_nfl",market:"Receptions",eventId:String(i),tier:"standard",period:"Full game",capturedAt:at,
   eventStart:iso(at+600000),observedAt:iso(at-5000),side:"MORE",line:3.5,actual:4,consensus:.55,gradedAt:at+3000000,
   result:"win",prices:[["a",.6,-150,150,iso(at)],["b",.5,100,-100,iso(at)]],
   lastPrice:{at:iso(at+400000),line:3.5,prices:["a","b"].map(b=>[b,-150,150,iso(at+300000)])}};
}
test("book weights use strictly earlier grades, same market and first event only",()=>{
 const rows=Array.from({length:31},(_,i)=>row(i)),now=t+40*3600000;
 const a=auditEvidence([...rows,...rows],now);
 assert.equal(a.weighted.n,1);assert(a.weighted.mean<0);assert.equal(a.books[0].book,"a");
 assert.equal(a.late.n,31);assert(Math.abs(a.late.mean-.05)<1e-9);
 rows[0].gradedAt=rows[30].capturedAt;
 assert.equal(auditEvidence(rows,now).weighted.n,0);
 rows[30].market="Passing yards";
 assert.equal(auditEvidence(rows,now).weighted.n,0);
});
test("no price movement from different lines, stale prices or repeated sources",()=>{
 const a=row(1),b=row(2),c=row(3);
 a.lastPrice.line=2.5;b.lastPrice.prices[1][0]="a";c.lastPrice.prices[0][3]=iso(t);
 assert.equal(auditEvidence([a,b,c],t+1e8).late.n,0);
});
test("workload scenarios use measured volume without imputing missing targets",()=>{
 const rows=Array.from({length:8},(_,i)=>({at:t+i*86400000,value:5,volume:10,unit:"targets"}));
 const forecast=()=>workloadTrial(rows,{eventStart:iso(t+8*86400000),line:4.5},null,{usage:"targets",recent:10,base:10});
 assert(Math.abs(forecast().mean-5)<1e-10);assert.equal(forecast().restHours,24);assert.equal(forecast().more,1);
 rows[3].volume=null;assert.equal(forecast(),undefined);
});
test("multiplier scenarios preserve marginals, include partial payouts and reject missing terms",()=>{
 const p=[.5,.5,.5],a=payoutTrial(p,[0,0,0,8]);
 assert.equal(a.base,0);assert(a.shared>0);assert(a.opposed<0);
 assert.equal(payoutTrial(p,[0,0,1,5]).base,0);
 assert.equal(payoutTrial(p,[0,0,5]),null);
 assert.equal(payoutTrial(p,[0,0,-1,5]),null);
});

test("audit rejects unverifiable raw prices and nonphysical grades before source or model scoring",()=>{
 const bad=row(1),invalid=row(2),valid=row(3);
 bad.prices=[["a",.6,100,-100,iso(bad.capturedAt)],["b",.5,null,-100,iso(bad.capturedAt)]];
 invalid.actual=3.75; invalid.simChance=.75; valid.simChance=.75;
 const a=auditEvidence([bad,invalid,valid],t+1e8);
 assert.equal(a.missing,1);
 assert.equal(a.late.n,2);
 assert.equal(a.simulation.n,1);
 assert.equal(a.bookGroups,2);
});
