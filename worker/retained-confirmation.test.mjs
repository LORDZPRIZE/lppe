import test from "node:test";
import assert from "node:assert/strict";
import {recheckRetainedAvailability} from "./free-board.js";
const now=Date.parse("2026-12-21T17:00:00Z"),iso=d=>new Date(now+d).toISOString();
const offer={sport:"football_nfl",league:"NFL",eventId:"game",playerId:"p1",player:"Example Player",
  availabilityContext:{homeName:"Kansas City Chiefs",awayName:"Denver Broncos"},eventStart:iso(7200000),
  tier:"standard",books:2,quoteExpiry:now+600000,observedAt:iso(-60000),market:"Receptions",
  blockers:["availability_unverified","history_unverified"],rosterIssue:"lineup_expected"};
const player={player_id:"p1",player_name:"Example Player",status:"confirmed",role:"active"};
const team={team_abbr:"KC",status:"confirmed",updated_at:iso(-1000),players:[player]};
const game={event_id:"game",commence_time:offer.eventStart,teams:[team]};
const setup=(games=[game],records=[],status="ok")=>({PRIZEPICKS_BOARD:{get:async key=>
  key.startsWith("availability/live/v1/")?{observedAt:iso(-1000),reports:{nfl:{status,records}}}:
  key==="free-roster/v1/football_nfl"?{games}:null}});
test("scheduled writer reuses a confirmed lineup but never grants verification",async t=>{
  t.mock.method(globalThis,"fetch",()=>assert.fail("provider call"));
  const rows=[offer];
  await recheckRetainedAvailability(setup(),rows,now,new Set(rows));
  assert.equal(rows[0].confirmedUntil,now+1799000);
  assert.deepEqual(rows[0].blockers,["history_unverified","full_reassessment_required"]);
  assert.equal(rows[0].rosterIssue,undefined);assert.equal(rows[0].score,undefined);
  assert.equal(offer.confirmedUntil,undefined);
});
test("read path remains revoke-only, even with newly confirmed roster",async()=>{
  const rows=[offer];await recheckRetainedAvailability(setup(),rows,now);
  assert.equal(rows[0].confirmedUntil,undefined);
});
test("expected, stale, wrong event, wrong club, adverse and failed reports stay unconfirmed",async()=>{
  const cases=[
    [setup([{...game,teams:[{...team,status:"expected"}]}]),offer],
    [setup([{...game,teams:[{...team,updated_at:iso(-1800001)}]}]),offer],
    [setup([{...game,event_id:"wrong"}]),offer],
    [setup([{...game,teams:[{...team,team_abbr:"BUF"}]}]),offer],
    [setup([game],[{athlete:"Example Player",athleteId:"p1",eventId:"game",status:"Out",statusCategory:"out"}]),offer],
    [setup([game],[],"error"),offer],
    [setup(),{...offer,blockers:["availability_hold"]}],
    [setup(),{...offer,quoteExpiry:now}],
  ];
  for(const [env,row] of cases){
    const rows=[row];await recheckRetainedAvailability(env,rows,now,new Set(rows));
    assert.equal(rows[0].confirmedUntil,undefined);
  }
});

test("scheduled retained college sides can reuse a current exact conference participation report without lineup or provider calls",async t=>{
  t.mock.method(globalThis,"fetch",()=>assert.fail("provider call"));
  const college={...offer,sport:"football_ncaaf",league:"CFB",playerId:"espn:12345",rosterIssue:"no_lineup_feed",
    availabilityContext:{homeName:"Example State",awayName:"Example University"}};
  const good={athlete:college.player,athleteId:"12345",conference:true,eventId:college.eventId,team:"Example State",
    status:"Available",statusCategory:"available",sourceUpdatedAt:iso(-1000)};
  const setup=(records,status="ok")=>({PRIZEPICKS_BOARD:{get:async key=>{
    assert.ok(key.startsWith("availability/live/v1/"),"unexpected cache read "+key);
    return {observedAt:iso(-1000),reports:{cfb:{status,records}}};
  }}});
  const rows=[college];await recheckRetainedAvailability(setup([good]),rows,now,new Set(rows));
  assert.equal(rows[0].confirmedUntil,now+1799000);
  assert.equal(rows[0].clearance,"Game report available");
  assert.deepEqual(rows[0].blockers,["history_unverified","full_reassessment_required"]);
  assert.equal(rows[0].score,undefined);
  for(const records of [[],[{...good,conference:false}],[{...good,eventId:"other"}],[{...good,team:"EXS"}],
    [{...good,sourceUpdatedAt:iso(-1800001)}],[{...good,status:"Probable",statusCategory:"probable"}],
    [good,{...good,status:"Out",statusCategory:"out"}],[good,{...good,team:"OTHER"}]]) {
    const r=[college];await recheckRetainedAvailability(setup(records),r,now,new Set(r));
    assert.equal(r[0].confirmedUntil,undefined);
  }
  const readOnly=[college];await recheckRetainedAvailability(setup([good]),readOnly,now);
  assert.equal(readOnly[0].confirmedUntil,undefined);
});

test("scheduled lineup reuse preserves the athlete club and rejects a conflicting retained team",async()=>{
  const rows=[offer,{...offer,team:"DEN"}];
  await recheckRetainedAvailability(setup(),rows,now,new Set(rows));
  assert.equal(rows[0].team,"KC");
  assert.equal(rows[1].confirmedUntil,undefined);
  assert.ok(rows[1].blockers.includes("player_id_conflict"));
});

test("scheduled retained NBA side may use fresh exact official clearance with a compatible general positive report",async t=>{
  t.mock.method(globalThis,"fetch",()=>assert.fail("provider call"));
  const nba={...offer,sport:"basketball_nba",league:"NBA",team:"BOS",opponent:"MIA",
    availabilityContext:{homeName:"Boston Celtics",awayName:"Miami Heat"}};
  const general={athlete:nba.player,athleteId:nba.playerId,team:"BOS",status:"Available",statusCategory:"available"};
  const official={...general,official:{status:"Available",game:nba.eventStart,at:iso(-2000)}};
  const env=(records)=>({PRIZEPICKS_BOARD:{get:async key=>key.startsWith("availability/live/v1/")?
    {observedAt:iso(-1000),reports:{nba:{status:"ok",records}}}:null}});
  const rows=[nba];
  await recheckRetainedAvailability(env([general,official]),rows,now,new Set(rows));
  assert.equal(rows[0].confirmedUntil,now+1798000);
  assert.equal(rows[0].clearance,"NBA official available");
  assert.ok(rows[0].blockers.includes("full_reassessment_required"));
  assert.equal(rows[0].score,undefined);
  const readOnly=[nba];await recheckRetainedAvailability(env([general,official]),readOnly,now);
  assert.equal(readOnly[0].confirmedUntil,undefined);
  for(const records of [[general],[official,{...general,team:"MIA"}],[official,{...general,status:"Out",statusCategory:"out"}]]){
    const blocked=[nba];await recheckRetainedAvailability(env(records),blocked,now,new Set(blocked));
    assert.equal(blocked[0].confirmedUntil,undefined);
  }
});

test("a newer shared availability snapshot missing the retained league revokes older clearance",async t=>{
  t.mock.method(globalThis,"fetch",()=>assert.fail("provider call"));
  const row={...offer,team:"KC",confirmedUntil:now+1200000,clearance:"Confirmed active",
    score:.65,expiresAt:now+600000,blockers:[]};
  const receipt=(observedAt,reports)=>({PRIZEPICKS_BOARD:{get:async key=>
    key.startsWith("availability/live/v1/")?{observedAt,reports}:null}});
  for(const reports of [{},{nba:{status:"ok",records:[]}},{nfl:null}]){
    for(const writer of [false,true]){
      const rows=[row];
      await recheckRetainedAvailability(receipt(iso(-1000),reports),rows,now,writer?new Set(rows):null);
      assert.equal(rows[0].confirmedUntil,undefined);
      assert.equal(rows[0].score,undefined);
      assert.ok(rows[0].blockers.includes("injury_report_unavailable"));
    }
  }
  const intact=[row];
  await recheckRetainedAvailability(receipt(iso(-1000),{nfl:{status:"ok",records:[]}}),intact,now);
  assert.equal(intact[0].confirmedUntil,row.confirmedUntil);
  const older=[row];
  await recheckRetainedAvailability(receipt(iso(-900000),{}),older,now);
  assert.equal(older[0].confirmedUntil,row.confirmedUntil);
});

test("read-only retained clearance is revoked for an invalid exact matchup even without fresh injury data",async()=>{
 const cleared={...offer,team:"KC",confirmedUntil:now+1200000,clearance:"Confirmed active",
  score:.65,expiresAt:now+600000,blockers:[]};
 const env={PRIZEPICKS_BOARD:{get:async()=>null}};
 for(const match of [{homeName:"KC",awayName:"Kansas City Chiefs"},{homeName:"Kansas City Chiefs"}]){
   const rows=[{...cleared,availabilityContext:match}];
   await recheckRetainedAvailability(env,rows,now);
   assert.equal(rows[0].confirmedUntil,undefined);
   assert.equal(rows[0].score,undefined);
 }
 const rows=[cleared];await recheckRetainedAvailability(env,rows,now);
 assert.equal(rows[0].confirmedUntil,cleared.confirmedUntil);
});

test("a same-tip official club conflict revokes retained clearance without a paid request",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("provider call"));
 const nba={...offer,sport:"basketball_nba",league:"NBA",team:"BOS",opponent:"MIA",
   availabilityContext:{homeName:"Boston Celtics",awayName:"Miami Heat"},
   confirmedUntil:now+600000,clearance:"Confirmed active",blockers:[],score:.62,expiresAt:now+500000};
 const official={athlete:nba.player,athleteId:nba.playerId,team:"MIA",status:"Available",statusCategory:"available",
   official:{status:"Available",game:nba.eventStart,at:iso(-2000)}};
 const env=records=>({PRIZEPICKS_BOARD:{get:async k=>k.startsWith("availability/live/v1/")?
   {observedAt:iso(-1000),reports:{nba:{status:"ok",records}}}:null}});
 for(const [record,blocked] of [[official,true],[{...official,team:"Boston Celtics"},false],
   [{...official,official:{...official.official,game:iso(10800000)}},false]]) {
   const rows=[nba];await recheckRetainedAvailability(env([record]),rows,now);
   assert.equal(rows[0].confirmedUntil,blocked?undefined:nba.confirmedUntil);
   assert.equal(rows[0].score,blocked?undefined:nba.score);
   if(blocked)assert.ok(rows[0].blockers.includes("player_id_conflict"));
 }
});

test("an official same-tip competing athlete ID in the advertised matchup revokes retained clearance",async t=>{
 t.mock.method(globalThis,"fetch",()=>assert.fail("provider call"));
 const nba={...offer,sport:"basketball_nba",league:"NBA",team:"BOS",opponent:"MIA",
   availabilityContext:{homeName:"Boston Celtics",awayName:"Miami Heat"},
   confirmedUntil:now+600000,clearance:"Confirmed active",blockers:[],score:.62,expiresAt:now+500000};
 const competing={athlete:nba.player,athleteId:"other",team:"BOS",status:"Available",statusCategory:"available",
   official:{status:"Available",game:nba.eventStart,at:iso(-2000)}};
 const env=records=>({PRIZEPICKS_BOARD:{get:async k=>k.startsWith("availability/live/v1/")?
   {observedAt:iso(-1000),reports:{nba:{status:"ok",records}}}:null}});
 for(const [record,blocked] of [[competing,true],[{...competing,team:"LAL"},false],
   [{...competing,official:{...competing.official,game:iso(10800000)}},false]]) {
   const rows=[nba];await recheckRetainedAvailability(env([record]),rows,now);
   assert.equal(rows[0].confirmedUntil,blocked?undefined:nba.confirmedUntil);
   assert.equal(rows[0].score,blocked?undefined:nba.score);
   if(blocked)assert.ok(rows[0].blockers.includes("player_id_conflict"));
 }
});

test("cache-only reads revoke college clearance with a contradictory advertised club",async t=>{
  t.mock.method(globalThis,"fetch",()=>assert.fail("provider call"));
  const row={...offer,sport:"football_ncaaf",league:"CFB",team:"Unrelated College",
    availabilityContext:{homeName:"Example State",awayName:"Example University"},
    playerId:"espn:12345",confirmedUntil:now+1200000,clearance:"Game report available",
    score:.65,expiresAt:now+600000,blockers:[]};
  const rows=[row];await recheckRetainedAvailability({PRIZEPICKS_BOARD:{get:async()=>null}},rows,now);
  assert.equal(rows[0].confirmedUntil,undefined);
  assert.equal(rows[0].score,undefined);
  assert.ok(rows[0].blockers.includes("player_id_conflict"));
});
