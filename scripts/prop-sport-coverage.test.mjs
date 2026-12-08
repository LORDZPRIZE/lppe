import test from "node:test";
import assert from "node:assert/strict";
import {summarizeSportCoverage} from "../prop-sport-coverage.js";

const now=Date.parse("2026-12-08T23:35:00Z");
const iso=time=>new Date(time).toISOString();
const pick=(id,extra={})=>({id,league:"NBA",line:18.5,observedAt:iso(now-10*60000),
 eventStart:iso(now+25*60000),sides:[{side:"more",tier:"standard"},{side:"less",tier:"standard"}],...extra});
const get=(board,opts={},sport="NBA")=>summarizeSportCoverage(board,{now,...opts}).sports.find(row=>row.sport===sport);

test("deduplicates exact NBA offers and both sides; holds and expired checks do not clear",()=>{
 const board={connected:true,scope:"nba",partial:true,lines:[
  pick("clear"),pick("clear",{sides:[{side:"MORE",tier:"STANDARD"}]}),pick("hold"),pick("expired")
 ]};
 const decide=(row,b,checkedAt)=>{
  assert.equal(b,board);
  assert.equal(checkedAt,now);
  if(row.id==="expired") return {status:"eligible",expiresAt:now};
  return row.side==="more" ? {status:"eligible",expiresAt:now+1000} : {status:"pass",reason:"stats_opposes"};
 };
 const row=get(board,{decide,hold:line=>line.id==="hold"});
 assert.equal(row.offers,3);
 assert.equal(row.checkedOffers,3);
 assert.equal(row.checkedSides,6);
 assert.equal(row.clearedSides,1);
 assert.deepEqual(Object.fromEntries(row.reasons.map(x=>[x.code,x.count])),{assessment_expired:2,availability_hold:2,stats_opposes:1});
 const report=summarizeSportCoverage(board,{now,decide});
 assert.equal(report.partial,true);
 assert.equal(report.expiresAt,now+1000);
 assert.equal(get(board,{},"NFL").coverage,"outside_scope");
});

test("fresh, started, stale, future-timestamp and invalid offers are distinguished",()=>{
 const board={lines:[pick("fresh"),pick("past",{eventStart:iso(now)}),pick("old",{observedAt:iso(now-30*60000)}),
 pick("future-obs",{observedAt:iso(now+1)}),pick("no-date",{eventStart:null}),pick("no-sides",{sides:[]})]};
 const row=get(board);
 assert.equal(row.offers,6);
 assert.equal(row.checkedOffers,1);
 assert.equal(row.checkedSides,2);
 assert.deepEqual(Object.fromEntries(row.reasons.map(x=>[x.code,x.count])),{
  assessment_unavailable:2,game_started:2,game_time_unverified:2,observation_unverified:2,offer_stale:2,side_unavailable:1});
});

test("no data means unobserved, and a shared snapshot never treats other sports as NBA",()=>{
 const board={lines:[pick("nfl",{league:"NFL"})]};
 const never=()=>assert.fail("no evaluation should run");
 assert.equal(get(board,{decide:never},"NFL").coverage,"research_only");
 assert.equal(get(board,{},"NFL").clearedSides,0);
 assert.equal(get(board,{},"NHL").coverage,"missing");
 assert.equal(get({...board,savedBoard:true},{decide:never},"NFL").coverage,"saved");
 assert.equal(get({...board,scheduled:true},{decide:never},"NFL").coverage,"waiting");
 assert.equal(get(null,{decide:never}).coverage,"unavailable");
 assert.equal(get({...board,readFailed:true},{decide:never},"NFL").coverage,"unavailable");
});
