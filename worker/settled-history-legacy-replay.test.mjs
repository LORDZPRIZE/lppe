import test from "node:test";
import assert from "node:assert/strict";
import {cachedFinal,attachSettledHistory} from "./settled-history.js";
import {settle} from "./pick-tracker.js";

const now=Date.parse("2026-12-26T18:00:00Z"),sport="basketball_nba";
const start=now-86400000,observed=now-7200000;
const key=JSON.stringify([sport,"past",start]);
const athlete="nba:123",teammate="nba:456";
const points=[athlete,"fixtureplayer","points",14];
const rebounds=[athlete,"fixtureplayer","rebounds",6];
const assists=[athlete,"fixtureplayer","assists",7];
const other=[teammate,"teammate","points",15];
const game=values=>({key,sport,eventId:"past",start,observed,values});
const offer=(id=athlete,name="Fixture Player",market="Points")=>({sport,playerId:id,player:name,eventId:"next",
  eventStart:new Date(now+3600000).toISOString(),observedAt:new Date(now-1000).toISOString(),
  period:"Full game",tier:"standard",side:"MORE",line:10.5,market});

const grade=(id,name,market)=>({sport,league:"NBA",playerId:id,player:name,eventId:"past",
  eventStart:new Date(start).toISOString(),capturedAt:start-1000,period:"Full game",market,
  side:"MORE",line:10.5,result:"pending"});

for(const [label,invalid] of [
  ["duplicate identical stat",points],
  ["duplicate conflicting direct stat",[athlete,"fixtureplayer","points",8]],
  ["conflicting name on another stat",[athlete,"differentplayer","steals",1]]
])test("legacy final replay quarantines "+label+" without discarding the teammate",()=>{
  const bad=game([points,rebounds,assists,invalid,other]);
  const box=cachedFinal(bad,now);
  assert.deepEqual(box.stats,[{player_id:teammate,player_name:"teammate",stat_type:"points",stat_value:15}]);
  const g=grade(athlete,"Fixture Player","Rebounds"),tGrade=grade(teammate,"Teammate","Points");
  settle(g,box,now);
  settle(tGrade,box,now);
  assert.equal(g.result,"pending");
  assert.equal(g.actual,undefined);
  assert.equal(tGrade.result,"win");
  assert.equal(tGrade.actual,15);
  const p=offer(),r=offer(athlete,"Fixture Player","Rebounds"),t=offer(teammate,"Teammate");
  const result=attachSettledHistory({settledHistory:[bad]},[p,r,t],now);
  assert.equal(result.stats,1);
  assert.equal(result.matchingSides,1);
  assert.equal(p.settledHistory,undefined);
  assert.equal(r.settledHistory,undefined);
  assert.equal(t.settledHistory.games,1);
  assert.equal(t.settledHistory.mean,15);
});
test("valid unique retained multiple-market stats remain usable",()=>{
  const g=game([points,rebounds,assists,other]),box=cachedFinal(g,now);
  assert.equal(box.stats.length,4);
  const p=offer(),r=offer(athlete,"Fixture Player","Rebounds"),t=offer(teammate,"Teammate");
  assert.equal(attachSettledHistory({settledHistory:[g]},[p,r,t],now).matchingSides,3);
  assert.equal(p.settledHistory.games,1);
  assert.equal(p.settledHistory.mean,14);
  assert.equal(r.settledHistory.mean,6);
});
