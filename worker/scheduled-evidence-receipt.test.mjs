import test from "node:test";
import assert from "node:assert/strict";
import {combinedFeed} from "./free-board.js";
import {publishPicks} from "./prop-research-feed.js";
import {track} from "./pick-tracker.js";
import {compareExactEvidence} from "./prop-audit.js";

const at=Date.parse("2026-12-27T03:45:30Z");
const row={history:true,history5:true,history10:true,history15:false,history20:false,confirmed:false};
const comparison=compareExactEvidence(
 {at:at-900000,rows:new Map([["private-id",{...row,history10:false}]])},
 {at,rows:new Map([["private-id",row]])});
const board={checkedAt:new Date(at-1000).toISOString(),offers:[],evidenceComparison:comparison};
const make=()=>{const mem=new Map();return {mem,kv:{get:async k=>mem.get(k),put:async(k,v)=>mem.set(k,JSON.parse(v))}}};
test("expired board keeps its historical aggregate receipt separate from live evidence",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("provider calls forbidden"));
 const {mem,kv}=make();
 mem.set("free-board/v1",board);
 const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:kv};
 const live=publishPicks(await combinedFeed(env,null,at),at);
 assert.deepEqual(live.evidenceComparison,comparison);
 const later=at+3600000;
 const expired=publishPicks(await combinedFeed(env,null,later),later);
 assert.equal(expired.status,"stale");
 assert.equal(expired.evidenceComparison,null);
 assert.deepEqual(expired.lastScheduledEvidenceComparison,{boardCheckedAt:board.checkedAt,comparison});
 assert.equal(expired.picks.length,0);
 assert.doesNotMatch(JSON.stringify(expired.lastScheduledEvidenceComparison),/private-id/);
});
test("tracker keeps receipt after board eviction and does not replace it with missing or older evidence",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("provider calls forbidden"));
 const {mem,kv}=make();
 await track(kv,{...board},()=>assert.fail("no grading"),at,false);
 const receipt={boardCheckedAt:board.checkedAt,comparison};
 assert.deepEqual(mem.get("prop-tracker/v1").lastScheduledEvidenceComparison,receipt);
 await track(kv,{offers:[],checkedAt:new Date(at+900000).toISOString()},()=>assert.fail(),at+900000,false);
 const older=at-900000;
 await track(kv,{offers:[],checkedAt:new Date(older-1000).toISOString(),evidenceComparison:{...comparison,beforeAt:older-900000,afterAt:older}},()=>assert.fail(),at+900000,false);
 const later=at+3*3600000;
 const p=publishPicks(await combinedFeed({PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:kv},null,later),later);
 assert.deepEqual(p.lastScheduledEvidenceComparison,receipt);
 assert.equal(p.picks.length,0);
 assert.equal(p.evidenceComparison,null);
});
test("future or unrelated receipt cannot override the valid archived measurement",async()=>{
 const {latestScheduledEvidence}=await import("./prop-audit.js");
 const archive={boardCheckedAt:board.checkedAt,comparison};
 for(const changed of [
   {...comparison,afterAt:at+1},
   {...comparison,scope:"unknown"},
   {...comparison,status:"unknown"}
 ]) assert.deepEqual(latestScheduledEvidence({...board,evidenceComparison:changed},archive,at),archive);
 assert.equal(latestScheduledEvidence({...board,checkedAt:new Date(at+1).toISOString()},null,at),null);
});
test("new native board cannot redate an older supplemental comparison or grading receipt",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("provider calls forbidden"));
 const {mem,kv}=make();
 const now=at+900000, nativeAt=new Date(now-1000).toISOString();
 const grading={boardCheckedAt:board.checkedAt,attempted:false,dueEvents:12};
 mem.set("free-board/v1",{...board,slot:at-30000,evidenceMeasuredAt:at,focus:"hockey_nhl",models:{gradingQueue:grading}});
 const read=async()=>({connected:true,lastSuccessfulCheckAt:nativeAt,lines:[{league:"NBA",player:"Fixture",market:"Points",period:"Full game",line:12.5,observedAt:nativeAt,eventStart:new Date(now+3600000).toISOString(),sides:[{side:"more",tier:"standard"}]}]});
 const p=publishPicks(await combinedFeed({PROPLINE_API_KEY:"fixture",PRIZEPICKS_API_KEY:"fixture",PRIZEPICKS_BOARD:kv},read,now),now);
 assert.equal(p.checkedAt,nativeAt);
 assert.deepEqual(p.scheduledEvidence,{
  nativeCheckedAt:nativeAt,supplementalCheckedAt:board.checkedAt,supplementalSlot:new Date(at-30000).toISOString(),supplementalStatus:"published",
  comparison:{status:"current_supplemental",boardCheckedAt:board.checkedAt,kind:"compared"},
  grading:{status:"current_supplemental",boardCheckedAt:board.checkedAt,attempted:false},
  latestBoardHasSupplementalEvidence:false
 });
 assert.deepEqual(p.evidenceComparison,comparison);
 assert.equal(p.picks.length,0);
});
test("new supplemental checkpoint cannot inherit a previous receipt as current proof",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("provider calls forbidden"));
 const {mem,kv}=make(), now=at+3600000, latest=new Date(now-1000).toISOString();
 mem.set("free-board/v1",board);
 mem.set("free-board/partial-v1",{checkedAt:latest,slot:now-30000,offers:[],incomplete:true});
 mem.set("prop-tracker/v1",{lastScheduledEvidenceComparison:{boardCheckedAt:board.checkedAt,comparison},gradingSummary:{boardCheckedAt:board.checkedAt,attempted:true}});
 const p=publishPicks(await combinedFeed({PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:kv},null,now),now);
 assert.equal(p.scheduledEvidence.supplementalStatus,"checkpoint");
 assert.equal(p.scheduledEvidence.comparison.status,"historical");
 assert.equal(p.scheduledEvidence.grading.status,"historical");
 assert.equal(p.scheduledEvidence.latestBoardHasSupplementalEvidence,false);
 assert.equal(p.evidenceComparison,null);
 assert.equal(p.lastScheduledEvidenceComparison.boardCheckedAt,board.checkedAt);
});
test("same timestamp alone cannot make an older measurement certify a new supplemental snapshot",async()=>{
 const {scheduledEvidenceStatus}=await import("./prop-audit.js");
 const receipt={boardCheckedAt:board.checkedAt,comparison};
 const snapshot={...board,evidenceMeasuredAt:at+1};
 const status=scheduledEvidenceStatus(snapshot,null,receipt,{boardCheckedAt:new Date(at+10).toISOString(),attempted:true},at+5);
 assert.equal(status.comparison.status,"historical");
 assert.equal(status.latestBoardHasSupplementalEvidence,false);
 assert.deepEqual(status.grading,{status:"unavailable",boardCheckedAt:null,attempted:null});
 const matching=scheduledEvidenceStatus({...snapshot,evidenceMeasuredAt:at},null,receipt,{boardCheckedAt:board.checkedAt,attempted:false},at+5);
 assert.equal(matching.comparison.status,"current_supplemental");
 assert.equal(matching.latestBoardHasSupplementalEvidence,true);
 assert.equal(matching.grading.attempted,false);
});

test("departure keeps measured cohort totals separate from paired transitions and empty slots cannot erase the last nonempty receipt",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("provider calls forbidden"));
 const {mem,kv}=make();
 const cleared={...row,confirmed:true};
 const prior={at,rows:new Map([["private-cleared",cleared],["private-hold",row]])};
 const base=compareExactEvidence(null,prior);
 assert.equal(base.currentConfirmed,1);
 assert.equal(base.currentHistory4Plus,2);
 assert.equal(base.baselineConfirmed,undefined);
 const departureAt=at+900000;
 const empty={at:departureAt,rows:new Map()};
 const departure=compareExactEvidence(prior,empty);
 assert.deepEqual(departure.confirmed,{before:0,after:0,gained:0,lost:0});
 assert.equal(departure.baselineConfirmed,1);
 assert.equal(departure.currentConfirmed,0);
 assert.equal(departure.baselineHistory4Plus,2);
 assert.equal(departure.currentHistory4Plus,0);
 const snapshot=(comparison)=>({offers:[],checkedAt:new Date(comparison.afterAt-1000).toISOString(),evidenceComparison:comparison});
 const departingBoard=snapshot(departure);
 await track(kv,snapshot(base),()=>assert.fail("no grading"),at,false);
 await track(kv,departingBoard,()=>assert.fail("no grading"),departureAt,false);
 const next=compareExactEvidence(empty,{at:departureAt+900000,rows:new Map()});
 const latest=snapshot(next);
 await track(kv,latest,()=>assert.fail("no grading"),next.afterAt,false);
 const receipt={boardCheckedAt:departingBoard.checkedAt,comparison:departure};
 assert.deepEqual(mem.get("prop-tracker/v1").lastNonemptyScheduledEvidenceComparison,receipt);
 assert.deepEqual(mem.get("prop-tracker/v1").lastScheduledEvidenceComparison,{boardCheckedAt:latest.checkedAt,comparison:next});
 // Even an evicted snapshot cannot redate retained evidence or authorize picks.
 const p=publishPicks(await combinedFeed({PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:kv},null,next.afterAt+3600000),next.afterAt+3600000);
 assert.deepEqual(p.lastNonemptyScheduledEvidenceComparison,receipt);
 assert.equal(p.evidenceComparison,null);
 assert.equal(p.picks.length,0);
 assert.doesNotMatch(JSON.stringify(p.lastNonemptyScheduledEvidenceComparison),/private-cleared|private-hold/);
});

test("older-schema nonempty receipt is retained on migration without inventing absolute confirmations",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("provider calls forbidden"));
 const {mem,kv}=make();
 const legacy={...comparison};
 for(const k of ["baselineConfirmed","currentConfirmed","baselineHistory4Plus","currentHistory4Plus"])delete legacy[k];
 const receipt={boardCheckedAt:board.checkedAt,comparison:legacy};
 mem.set("prop-tracker/v1",{rows:[],lastScheduledEvidenceComparison:receipt});
 const later=at+900000;
 const empty=compareExactEvidence(null,{at:later,rows:new Map()});
 await track(kv,{offers:[],checkedAt:new Date(later-1000).toISOString(),evidenceComparison:empty},()=>assert.fail("no grading"),later,false);
 const state=mem.get("prop-tracker/v1");
 assert.deepEqual(state.lastNonemptyScheduledEvidenceComparison,receipt);
 assert.equal(state.lastNonemptyScheduledEvidenceComparison.comparison.currentConfirmed,undefined);
 assert.equal(state.lastScheduledEvidenceComparison.comparison.currentConfirmed,0);
});
