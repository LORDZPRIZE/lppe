import assert from "node:assert/strict";
import {test} from "node:test";
import {auditSubmittedProps} from "./audit-submitted-props.mjs";
const startAt="2026-12-30T20:00:00Z", submittedAt="2026-12-30T19:55:00Z";
const observedAt="2026-12-30T19:30:00Z",capturedAt="2026-12-30T19:35:00Z";
const id={sport:"NBA",eventId:"synthetic-event",playerId:"synthetic-athlete",market:"points",period:"full",startAt};
const offer={...id,offerId:"synthetic-offer",side:"MORE",tier:"standard",line:10.5};
const submission={...offer,observationId:"obs-1",entryId:"entry-1",submittedAt,evidence:"private-submission",grade:"win"};
const quoteExpiresAt="2026-12-30T20:00:00Z";
const forecast={...offer,quoteExpiresAt,modelVersion:"frozen-v1",observedAt,capturedAt,evidence:"private-forecast",source:"model",probability:.8,projection:12};
const final={...id,status:"final",value:11,settledAt:"2026-12-30T23:00:00Z",evidence:"official-box",sourceType:"official"};
const benchmark={...offer,quoteExpiresAt,observedAt,capturedAt,evidence:"independent-book",source:"book",moreDecimal:2,lessDecimal:2,projection:10.5};
const run=(overrides={})=>auditSubmittedProps({submissions:[submission],forecasts:[forecast],finals:[final],benchmarks:[benchmark],
  modelVersion:"frozen-v1",asOf:"2026-12-31T08:00:00Z",...overrides});
test("exact submitted and independent forecast pair scores same sample; projection errors by market",()=>{
  const r=run();assert.equal(r.reasons.paired,1);assert.equal(r.paired.model.n,1);assert.equal(r.paired.benchmark.n,1);
  assert(Math.abs(r.paired.model.brier-.04)<1e-12);assert.equal(r.paired.benchmark.brier,.25);
  assert(Math.abs(r.paired.model.logLoss+Math.log(.8))<1e-12);
  assert.equal(r.projection[0].modelMAE,1);assert.equal(r.projection[0].benchmarkMAE,.5);
  assert.equal(r.paired.model.calibration.find(x=>x.n).lower,.8);
});
test("screenshots without exact identity and submission clock stay descriptive",()=>{
  const r=run({submissions:[{observationId:"screen-1",grade:"loss"},{observationId:"screen-2",grade:"dnp"}]});
  assert.equal(r.submitted.grades.loss,1);assert.equal(r.submitted.grades.dnp,1);
  assert.equal(r.reasons.missing_exact_submission_evidence,2);assert.equal(r.paired.model.n,0);
});
test("duplicate screenshot and repeated prop are separate denominators; earliest freezes",()=>{
  const r=run({submissions:[{...submission,observationId:"obs-2",entryId:"entry-2",offerId:"alt",submittedAt:"2026-12-30T19:59:00Z"},submission,{...submission}]});
  assert.equal(r.counts.duplicateObservations,1);assert.equal(r.submitted.grades.win,2);
  assert.equal(r.counts.repeatExactOffers,1);assert.equal(r.paired.model.n,1);
});
test("conflicting observations, finals and simultaneous forecasts fail closed",()=>{
  assert.equal(run({submissions:[submission,{...submission,grade:"loss"}]}).reasons.conflicting_observation,1);
  assert.equal(run({finals:[final,{...final,value:12}]}).reasons.missing_or_conflicting_official_final,1);
  assert.equal(run({forecasts:[forecast,{...forecast,probability:.99}]}).reasons.missing_or_conflicting_pregame_forecast,1);
});
test("wrong exact event/athlete/start, line, tier, offer, market or period never joins",()=>{
  for(const delta of [{eventId:"wrong"},{playerId:"wrong"},{sport:"NHL"},{startAt:"2026-12-30T21:00:00Z"},{line:11.5},{tier:"alternate"},{offerId:"other"},{period:"first"},{market:"rebounds"},{side:"LESS"}]){
    assert.equal(run({forecasts:[{...forecast,...delta}]}).paired.model.n,0);
  }
});
test("no look ahead or timestamp substitution and first observation is retained",()=>{
  for(const delta of [{capturedAt:"2026-12-30T19:56:00Z"},{observedAt:"2026-12-30T19:40:00Z"},{capturedAt:"2026-12-30T19:35:00"},{modelVersion:"other"},{quoteExpiresAt:submittedAt}])
    assert.equal(run({forecasts:[{...forecast,...delta}]}).paired.model.n,0);
  assert.equal(run({forecasts:[{...forecast,capturedAt:"2026-12-30T19:40:00Z",probability:.99},forecast]}).paired.model.expected,.8);
});
test("void, DNP, push, integer lines, conflicts and unofficial finals not calibration losses",()=>{
  for(const status of ["dnp","void"])assert.equal(run({submissions:[{...submission,grade:status}],finals:[{...final,status}]}).reasons.non_binary_final,1);
  assert.equal(run({submissions:[{...submission,grade:"loss"}]}).reasons.submitted_official_grade_conflict,1);
  assert.equal(run({finals:[{...final,sourceType:"screenshot"}]}).paired.model.n,0);
  assert.equal(run({submissions:[{...submission,line:11,grade:"push"}]}).reasons.non_binary_final,1);
  assert.equal(run({submissions:[{...submission,line:10}],forecasts:[{...forecast,line:10}]}).reasons.non_half_line,1);
});
test("benchmark must have exact independent contemporaneous two-sided evidence",()=>{
  for(const delta of [{source:"model"},{observedAt:"2026-12-30T19:31:00Z"},{moreDecimal:1},{lessDecimal:null},{line:9.5},{capturedAt:"2026-12-30T19:58:00Z"},{quoteExpiresAt:submittedAt}]){
    const r=run({benchmarks:[{...benchmark,...delta}]});assert.equal(r.reasons.model_only,1);assert.equal(r.paired.model.n,0);assert.equal(r.modelOnlyAndPaired.n,1);
  }
});

test("official DNP retains pregame availability separately without inferring what was knowable",()=>{
  const overrides={submissions:[{...submission,grade:"dnp"}],finals:[{...final,status:"dnp"}]};
  const r=run({...overrides,forecasts:[{...forecast,availability:"confirmed"}]});
  assert.equal(r.availabilityFindings.official_dnp_with_pregame_record,1);
  assert.equal(r.rows[0].availability,"confirmed");assert.equal(r.paired.model.n,0);
  assert.equal(run({...overrides,forecasts:[]}).availabilityFindings.official_dnp_missing_pregame_record,1);
});
