import test from "node:test";
import assert from "node:assert/strict";
import {auditPaperProps} from "./benchmark-prop-paper.mjs";

const fixture=()=>{
 const legs=Array.from({length:6},(_,i)=>({eventId:"game-"+i,playerId:"p"+i,offerId:"o"+i,market:"points",period:"full_game",side:"MORE",tier:"standard",line:9.5,observedAt:"2026-12-08T23:40:00Z",startAt:"2026-12-09T00:00:00Z"}));
 return {holdoutFrom:"2026-12-08T00:00:00Z",cards:[{id:"single",mode:"paper",policy:"frozen-v1",capturedAt:"2026-12-08T23:50:00Z",
   stakeCents:540,payoutCentsByHits:[0,0,0,0,281,1000,3000],payoutEvidence:"fixture",legs}],
   results:legs.map(({eventId,playerId,market,period},i)=>({eventId,playerId,market,period,value:i<4?10:7,status:"final",evidence:"fixture",settledAt:"2026-12-09T04:00:00Z"}))};
};
test("paper audit treats four hits with a return below stake as a loss",()=>{
 const audit=auditPaperProps(fixture());
 assert.equal(audit.rows[0].hits,4);
 assert.equal(audit.rows[0].netCents,-259);
 assert.equal(audit.summary[0].roi,-259/540);
});
test("paper audit withholds ROI for pushes, incomplete results, and duplicate confirmations",()=>{
 const x=fixture();
 x.results[0].value=9.5;
 assert.equal(auditPaperProps(x).rows[0].reason,"adjusted_payout_needs_official_terms");
 assert.equal(auditPaperProps(x).summary[0].roi,null);
 x.results.push(x.results[1]);
 assert.equal(auditPaperProps(x).rows[0].reason,"unverified_result");
});
test("paper audit excludes late, actual, and duplicate entries",()=>{
 const x=fixture(), original=x.cards[0];
 x.cards.push({...original,id:"duplicate"},{...original,id:"entered",mode:"real"},
  {...original,id:"post-lock",capturedAt:"2026-12-09T00:00:00Z"});
 const report=auditPaperProps(x);
 assert.equal(report.excluded,3);
 assert.equal(report.summary[0].graded,1);
});
