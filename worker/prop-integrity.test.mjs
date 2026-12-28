import test from "node:test";
import assert from "node:assert/strict";
import {coverageDiagnostics} from "./prop-audit.js";
import {capture,settle} from "./pick-tracker.js";
import {firstPublications} from "./prop-performance.js";
import {validateHistory} from "./prop-validation.js";
const now=Date.parse("2026-12-15T20:00Z"),iso=t=>new Date(now+t).toISOString();
const offer={sport:"basketball_nba",league:"NBA",eventId:"event",player:"Same Name",playerId:"one",
  line:10.5,market:"Points",side:"MORE",period:"Full game",tier:"standard",observedAt:iso(-100),eventStart:iso(600000),
  books:2,quoteExpiry:now+10000,reference:.62,consensus:{probability:.62,n:2,agree:2,spread:.01},history:{games:6}};
test("independent sport counts distinguish actual current confirmations from scores and holds",()=>{
  const rows=[{...offer,score:.62},{...offer,confirmedUntil:now+1000,clearance:"Confirmed active"},
    {...offer,confirmedUntil:now+1000,blockers:["availability_hold"]},
    {...offer,confirmedUntil:now-1},{...offer,league:"NFL",books:1}];
  const [nba,nfl]=coverageDiagnostics(rows,now);
  assert.equal(nba.matched,4);assert.equal(nba.confirmed,1);assert.equal(nba.history,4);
  assert.equal(nba.aboveThreshold,4);assert.equal(nba.missingConfirmation.reduce((n,x)=>n+x[1],0),3);
  assert.equal(nfl.exact,1);assert.equal(nfl.matched,0);
});
test("same names with different provider player IDs remain separate in the tracker",()=>{
  const s={rows:[]};capture(s,{offers:[offer]},now);
  capture(s,{offers:[{...offer,playerId:"two",observedAt:iso(100)}]},now+100);
  assert.deepEqual(s.rows.map(r=>r.playerId),["one","two"]);
});
test("known player cannot be graded using a name-only row, and contradictory DNP stays pending",()=>{
  const row={...offer,capturedAt:now,result:"pending"};
  const stat={player_id:"one",player_name:offer.player,stat_type:"points",stat_value:12};
  const grade=stats=>settle(row,{id:offer.eventId,sport_key:offer.sport,commence_time:offer.eventStart,status:"final",stats},now+7200000);
  grade([{...stat,player_id:undefined}]);assert.equal(row.result,"pending");
  grade([stat,{...stat,stat_type:"rebounds",stat_value:0,did_not_play:true}]);assert.equal(row.result,"pending");
  grade([{...stat,stat_type:"rebounds",stat_value:0,did_not_play:true}]);assert.equal(row.result,"void");
});
test("edition outcomes are derived against original edition line even on archive replay",()=>{
  const row={...offer,capturedAt:now,result:"win",actual:12,kind:"lean",consensus:.62,gradedAt:now+7200000,
    editions:[{kind:"verified",tier:"standard",side:"MORE",line:13.5,observedAt:iso(100),capturedAt:now+100,probability:.64}]};
  const [original,edition]=firstPublications([row]);
  assert.equal(original.result,"win");assert.equal(edition.result,"loss");
  const grouped=validateHistory([original,edition],now+7300000);
  assert.equal(grouped.find(g=>g.kind==="lean").reliability[0].observed,1);
  assert.equal(grouped.find(g=>g.kind==="verified").reliability[0].observed,0);
});
