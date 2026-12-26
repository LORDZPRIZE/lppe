import test from "node:test";
import assert from "node:assert/strict";
import {shouldReadOfficialNBAReport,officialGameReports} from "./nba-official-report.js";
import {nbaExplicitGameClearance} from "./prop-evidence.js";

const now=Date.parse("2026-12-26T18:45:00Z"),minute=60000;
const iso=delta=>new Date(now+delta).toISOString();
const offer={league:"NBA",sport:"basketball_nba",player:"Fixture Player",playerId:"nba:55",eventId:"odds-game",
  team:"BOS",opponent:"MIA",eventStart:iso(105*minute),observedAt:iso(-minute),market:"Points",period:"Full game",
  line:12.5,sides:[{side:"more",tier:"standard"}]};

test("scheduled public NBA report includes the observed 105-minute near-tip opportunity",()=>{
  assert.equal(shouldReadOfficialNBAReport([offer],now,true),true);
  assert.equal(shouldReadOfficialNBAReport([{...offer,eventStart:iso(120*minute)}],now,true),true);
});
test("report acquisition remains scheduled, same Pacific slate and bounded",()=>{
  const read=(extra,rotate=true,t=now)=>shouldReadOfficialNBAReport([{...offer,...extra}],t,rotate);
  assert.equal(read({},false),false);
  assert.equal(read({league:"NHL"}),false);
  assert.equal(read({eventStart:iso(120*minute+1)}),false);
  assert.equal(read({eventStart:iso(0)}),false);
  assert.equal(read({eventStart:"2026-12-26T20:30:00"}),false);
  const late=Date.parse("2026-12-27T07:30:00Z");
  assert.equal(read({eventStart:"2026-12-27T08:30:00Z"},true,late),false);
  assert.equal(shouldReadOfficialNBAReport([],now,true),false);
});
test("early official read still requires fresh exact event, athlete, club and explicit Available",()=>{
  const game={id:"independent-game",start:offer.eventStart,teams:["BOS","MIA"]};
  const athlete={id:"55",player:offer.player,team:"BOS"};
  const row={date:"12/26/2026",tip:"03:30",matchup:"BOS@MIA",team:"BOS",player:offer.player,status:"Available"};
  const report={publishedAt:iso(-5*minute),rows:[row]};
  const check=(r,player=athlete,g=game)=>nbaExplicitGameClearance(offer,{schedule:[game],players:[athlete],
    gameReports:officialGameReports(offer,g,player,r,now),availability:{reports:[]}},now);
  assert.deepEqual(check(report),{until:now+25*minute,source:"NBA official available"});
  assert.equal(check({...report,publishedAt:iso(-30*minute)}),null);
  for(const change of [{status:"Questionable"},{team:"MIA"},{tip:"03:45"},{player:"Other Player"},{date:"12/27/2026"}])
    assert.equal(check({...report,rows:[{...row,...change}]}),null);
  assert.equal(check({...report,rows:[]}),null);
  assert.equal(check({...report,rows:[row,{...row,status:"Out"}]}),null);
});
