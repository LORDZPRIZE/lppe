import test from "node:test";
import assert from "node:assert/strict";
import {coverageInventory} from "./prop-coverage-inventory.js";
import {publishPicks} from "./prop-research-feed.js";

const now=Date.parse("2026-12-31T17:00:00Z");
const row={league:"NBA",eventId:"event1",playerId:"athlete1",player:"Example",eventStart:"2026-12-31T20:00:00Z",
  market:"Points",period:"Full game",tier:"standard",line:14.5,side:"MORE",observedAt:"2026-12-31T16:59:00Z",
  consensus:{probability:.62,n:2},quoteExpiry:now+10000,history:{games:6},clearance:"Confirmed active",confirmedUntil:now+10000};
const inventory=offers=>coverageInventory(offers,{},now,o=>o.approved===true,[],{includePlayerCoverage:true}).find(x=>x.league==="NBA");

test("counts observed ID-keyed player-events and markets without exposing player identifiers",()=>{
  const rows=[row,{...row,side:"LESS"},{...row,side:"LESS"},
    {...row,line:15.5,tier:"goblin"},
    {...row,market:"Rebounds",line:5.5,history:undefined,clearance:undefined},
    {...row,playerId:"athlete2",player:"Example",consensus:undefined,history:undefined,clearance:undefined},
    {...row,eventId:"event2",eventStart:"2026-12-31T21:00:00Z",approved:true},
    {...row,playerId:undefined,player:"Unknown"},
    {...row,eventId:undefined,playerId:"athlete3",player:"Missing event"}];
  const out=inventory(rows);
  assert.equal(out.sides,8);
  assert.deepEqual(out.playerCoverage,{
    scope:"observed_id_keyed_player_events",idKeyedSides:6,unresolvedIdentitySides:2,
    playerEvents:3,playerEventMarkets:4,playerEventMarketPeriodsTiers:5,
    playerEventLines:5,linesWithBothDirections:1,linesWithOneDirection:4,
    playerEventsWithTwoBooks:2,playerEventsWithHistory:2,playerEventsWithClearance:2,
    playerEventsWithVerifiedSide:1
  });
  const serialized=JSON.stringify(out.playerCoverage);
  assert.ok(!serialized.includes("athlete")&&!serialized.includes("event1")&&!serialized.includes("Example"));
});

test("does not treat name-only, blank, non-pregame or malformed-clock rows as ID-keyed coverage",()=>{
  const rows=[{...row,playerId:undefined}, {...row,playerId:" "}, {...row,playerId:"x",eventId:undefined},
    {...row,playerId:"y",eventStart:"2026-12-31T16:00:00Z"}, {...row,playerId:"z",eventStart:"bad"},
    {...row,playerId:"w",eventStart:"2026-12-31T20:00:00"}];
  const out=inventory(rows);
  assert.equal(out.playerCoverage.idKeyedSides,0);
  assert.equal(out.playerCoverage.unresolvedIdentitySides,out.sides);
  assert.equal(out.playerCoverage.playerEvents,0);
});

test("empty league coverage stays zero and does not invent unseen markets or players",()=>{
  const out=inventory([]);
  assert.equal(out.status,"not_observed");
  assert.equal(out.playerCoverage.playerEvents,0);
  assert.equal(out.playerCoverage.playerEventLines,0);
  assert.equal(out.playerCoverage.linesWithBothDirections,0);
});

test("opt-in paper diagnostic respects current board and leaves default output unchanged",()=>{
  const feed={status:"current",offers:[row,{...row,side:"LESS"},{...row,playerId:"stale",observedAt:"2026-12-31T15:00:00Z"},
    {...row,playerId:"started",eventStart:"2026-12-31T16:00:00Z"}]};
  const baseline=publishPicks(feed,now);
  const withAudit=publishPicks(feed,now,{includePlayerCoverage:true});
  assert.ok(baseline.coverageInventory.every(l=>!("playerCoverage" in l)));
  assert.equal(withAudit.coverageInventory.find(l=>l.league==="NBA").playerCoverage.idKeyedSides,2);
  assert.deepEqual({...withAudit,coverageInventory:withAudit.coverageInventory.map(({playerCoverage,...v})=>v)},baseline);
});

import {auditPlayerCoverage} from "../scripts/audit-player-coverage.mjs";
test("offline audit rejects stale or missing capture clocks, excludes suspended offers, and emits aggregate data only",()=>{
  const at=new Date(now).toISOString();
  const board={status:"current",checkedAt:"2026-12-31T16:59:00Z",offers:[row,{...row,side:"LESS",suspended:true}]};
  const out=auditPlayerCoverage(board,at,{now});
  assert.equal(out.excludedExplicitOfferState,1);
  assert.equal(out.leagues.find(l=>l.league==="NBA").playerCoverage.linesWithBothDirections,0);
  assert.ok(!JSON.stringify(out).includes("athlete1")&&!JSON.stringify(out).includes("event1"));
  for(const wrong of [{...board,checkedAt:"2026-12-31T16:00:00Z"},{...board,checkedAt:"2026-12-31T17:01:00Z"},{...board,status:"stale"}])
    assert.throws(()=>auditPlayerCoverage(wrong,at,{now}),/original capture clock/);
  assert.throws(()=>auditPlayerCoverage(board,undefined,{now}),/original capture clock/);
  assert.throws(()=>auditPlayerCoverage(board,at,{now:now-1}),/original capture clock/);
});
