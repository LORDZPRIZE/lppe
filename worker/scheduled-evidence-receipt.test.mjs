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
