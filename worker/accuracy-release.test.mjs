import test from "node:test";
import assert from "node:assert/strict";
import {availabilityReportHold} from "./sport-checks.js";
import {auditEvidence} from "./evidence-audit.js";
import {calibrationStudy,report} from "./paper-test.js";
import {gameFeatures,workloadTrial} from "./prop-matchups.js";
import {roleScenarios} from "./prop-validation.js";
import {contrasts,dependence} from "./entry-study.js";
const start=Date.parse("2026-12-21T08:00Z"),iso=t=>new Date(t).toISOString();
test("negation is local and cannot nullify a second restriction",()=>{
 const hold=details=>availabilityReportHold({statusCategory:"active",details});
 assert.equal(hold("No minutes restriction"),null);
 for(const note of ["No minutes limit but capped at 20 minutes","Pitch-count cap","snap count restrictions"])
   assert.equal(hold(note),"workload_restriction");
});
test("market and side calibration cannot borrow contemporaneous or unrelated outcomes",()=>{
 const rows=Array.from({length:21},(_,i)=>{
   const t=start+i*10000;
   return {sport:"nba",market:"Points",event_id:String(i),captured_at:t,event_start:iso(t+1),
     observed_at:iso(t),graded_at:t+2,actual:2,line:1.5,result:"win",tier:"standard",p:.55,books:2,side:"MORE"};
 });
 const trial=()=>calibrationStudy(rows,start+1e6).marketTrial;
 assert.equal(trial().n,1);
 rows[0].market="Rebounds";assert.equal(trial().n,0);
 rows[0].market="Points";rows[0].graded_at=rows.at(-1).captured_at;assert.equal(trial().n,0);
 assert.equal(report(rows.map(r=>({...r,result:null})),start+1e9).grading.backlog[0].old,21);
});
test("closing proxy requires independent books and no superseding line",()=>{
 const r={sport:"nba",eventId:"1",market:"Points",tier:"standard",period:"Full game",side:"LESS",
   line:3.5,consensus:.55,capturedAt:start,observedAt:iso(start),eventStart:iso(start+600000)};
 const audit=books=>{
   r.prices=books.map(b=>[b,110/210,110,-110,iso(start)]);
   r.lastPrice={at:iso(start+500000),line:r.line,prices:books.map(b=>[b,120,-120,iso(start+490000)])};
   return auditEvidence([r],start+700000);
 };
 assert.equal(audit(["unibet","ballybet"]).closing.n,0);
 assert.equal(audit(["unibet","fanduel"]).closing.n,1);
 r.lastLine=4.5;r.lastAt=iso(start+550000);
 assert.equal(audit(["unibet","fanduel"]).closing.n,0);
});
test("unstable passing workload is damped and neutral NBA baseline isolates pace",()=>{
 const log=Array.from({length:8},(_,i)=>({...gameFeatures({stats:{passing_attempts:i%2?20:40}},{market:"Interceptions thrown"}),value:1,at:i*1000}));
 const t=workloadTrial(log,{line:.5,eventStart:iso(start)},null,{usage:"passing_attempts",base:30,recent:40});
 assert(t.volume>30&&t.volume<35);
 const s=roleScenarios(Array(6).fill({minutes:30,values:[20]}),[0],{environment:{pace:100,n:5},opposingEnvironment:{pace:110,n:5},side:"MORE",line:20.5});
 assert.equal(s.neutralChance,0);assert.equal(s.more,1);
});
test("entry study deduplicates leg pairs, excludes unresolved days and scores paired ties",()=>{
 const rows=[1,2,3,4].map(i=>({sport:"nba",eventId:i===2?1:i,playerId:i,capturedAt:start,eventStart:iso(start+1),p:.6,result:i===4?"loss":"win"}));
 const pair={size:3,books:rows.slice(0,3),probability:rows.slice(1),balanced:rows.slice(0,3)};
 const [same,other]=dependence([pair,pair]);
 assert.equal(same.n,1);assert.equal(other.n,4);
 assert.equal(contrasts([pair],{})[0].left,1);assert.equal(contrasts([pair],{})[1].ties,1);
 rows[3].result="pending";assert.equal(contrasts([pair],{})[0].left,0);
});
