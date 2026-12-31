import test from "node:test";
import assert from "node:assert/strict";
import {recheckRetainedAvailability} from "./free-board.js";
const now=Date.parse("2026-12-30T18:30:00Z"),iso=ms=>new Date(now+ms).toISOString();
const o={sport:"basketball_nba",league:"NBA",player:"Test Player",playerId:"p",eventId:"e",eventStart:iso(3600000),
 team:"BOS",opponent:"MIA",availabilityContext:{homeName:"Boston Celtics",awayName:"Miami Heat"},tier:"standard",
 observedAt:iso(-200000),quoteExpiry:now+1000000,confirmedUntil:now+1200000,clearanceEvidenceAt:now-600000,clearance:"Confirmed starter",score:65,expiresAt:now+1000000,blockers:[]};
const player={player_name:"Test Player",player_id:"p",status:"out",role:"inactive"};
const roster=(g={},t={},p={})=>({games:[{event_id:"e",commence_time:o.eventStart,...g,teams:[{team_abbr:"BOS",updated_at:iso(-100000),players:[{...player,...p}],...t}]}]});
const run=async (data,rows=[o],scheduled=false)=>{
 let reads=0,puts=0;
 const env={PRIZEPICKS_BOARD:{get:async k=>{if(k==="free-roster/v1/basketball_nba"){reads++;return data;}return null;},put:async()=>{puts++;}}};
 let offers=rows.map(x=>({...x}));
 await recheckRetainedAvailability(env,offers,now,scheduled?new Set(offers):null);
 return {offers,reads,puts};
};
test("a newer exact cached scratch revokes existing clearance on delivery and scheduled writer",async()=>{
 for(const scheduled of [false,true]){
  const {offers,reads,puts}=await run(roster(),[o,{...o,market:"Assists"}],scheduled);
  assert.equal(reads,1);assert.equal(puts,0);
  for(const row of offers){assert.equal(row.confirmedUntil,undefined);assert.equal(row.score,undefined);
   assert.ok(row.blockers.includes("availability_hold"));assert.equal(row.rosterIssue,"roster_hold");}
 }
});
test("old, future, wrong-event, wrong-club and mismatched-athlete rows cannot revoke newer exact clearance",async()=>{
 for(const data of [roster({}, {updated_at:iso(-700000)}),roster({}, {updated_at:iso(1000)}),
  roster({event_id:"other"}),roster({commence_time:iso(7200000)}),roster({}, {team_abbr:"MIA"}),
  roster({}, {},{player_id:"other"}),roster({}, {},{player_name:"Other Player"}),roster({}, {},{updated_at:iso(-700000)}),
  roster({}, {},{updated_at:"invalid"}),roster({}, {},{status:"confirmed",role:"starter"})]){
  const {offers}=await run(data);assert.equal(offers[0].confirmedUntil,o.confirmedUntil);
 }
});
test("no cached roster read is added for offers that are not currently cleared",async()=>{
 const {reads,offers}=await run(roster(),[{...o,confirmedUntil:undefined,score:undefined}]);
 assert.equal(reads,0);assert.equal(offers[0].confirmedUntil,undefined);
});

test("event-only lineup rows leave clearance unchanged and allow a later exact scratch", async () => {
  const eventOnly = {event_id: o.eventId, commence_time: o.eventStart};
  for (const scheduled of [false, true]) {
    const eventOnlyResult = await run({games: [eventOnly]}, [o], scheduled);
    assert.equal(eventOnlyResult.offers[0].confirmedUntil, o.confirmedUntil);
    const scratchResult = await run({games: [eventOnly, ...roster().games]}, [o], scheduled);
    assert.equal(scratchResult.offers[0].confirmedUntil, undefined);
    assert.equal(scratchResult.offers[0].rosterIssue, "roster_hold");
    assert.equal(scratchResult.reads, 1);
  }
});
