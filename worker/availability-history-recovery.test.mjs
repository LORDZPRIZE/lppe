import test from "node:test";
import assert from "node:assert/strict";
import {confirmed} from "./sport-checks.js";
import {enrich} from "./history-cache.js";

const now=Date.parse("2026-12-22T15:00:00Z"),iso=n=>new Date(now+n).toISOString();
const line={league:"NBA",sport:"basketball_nba",player:"Test Player",playerId:"42",eventId:"123",team:"BOS",opponent:"MIA",
  homeName:"Boston Celtics",awayName:"Miami Heat",eventStart:iso(7200000),market:"Points",period:"Full game",
  line:2.5,id:"offer",sides:[{side:"more",tier:"standard"}]};
const declaration={athlete:"Test Player",athleteId:"42",team:"BOS",status:"Available",statusCategory:"available",
  official:{status:"Available",game:line.eventStart,at:iso(-10000)}};

test("consistent repeated official NBA clearance preserves the newest genuine source time",()=>{
  const newer={...declaration,team:"Boston Celtics",official:{...declaration.official,at:iso(-5000)}};
  const check=records=>confirmed(line,null,{status:"ok",observedAt:iso(-1000),records},now);
  assert.equal(check([declaration,newer]).until,now+1795000);
  assert.equal(check([declaration,{...newer,official:{...newer.official,at:iso(1000)}}]).until,now+1790000);
  for(const patch of [{team:"MIA"},{athleteId:"43"},{athlete:"Someone Else"},{statusCategory:"questionable"},
    {official:{...newer.official,status:"Questionable"}}]){
    assert.equal(check([declaration,{...newer,...patch}]).until,undefined);
  }
  // Neither silence nor two stale rows can grant clearance.
  assert.equal(check([]).until,undefined);
  const stale={...declaration,official:{...declaration.official,at:iso(-1900000)}};
  assert.equal(check([stale,stale]).until,undefined);
});

test("canonicalized numeric and string cache IDs prefer valid nonempty history over empty cooldown",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const games=Array.from({length:20},(_,i)=>({event_id:"past"+i,commence_time:iso(-(i+1)*86400000),
    team_abbr:"BOS",status:"final",season_type:"regular",stats:{points:4}}));
  const log={sport_key:line.sport,player_name:line.player,player_id:42,games};
  const full={time:now-120000,log};
  const empty={time:now-60000,log:{...log,games:[]}};
  const numericKey=JSON.stringify([line.sport,123,42,"testplayer"]);
  const stringKey=JSON.stringify([line.sport,"123","42","testplayer"]);
  for(const entries of [[[numericKey,full],[stringKey,empty]],[[stringKey,empty],[numericKey,full]]]){
    const offer={books:2,blockers:["history_unverified"]};
    const result=await enrich([{line,sport:line.sport,offer,price:{score:.63,spread:.02,until:now+600000,
      prices:[{more:.63},{more:.63}]},availability:{until:now+600000,club:"BOS"}}],
      {get:async()=>entries,put:async()=>{}},()=>assert.fail("extra provider lookup"),now,0);
    assert.equal(result.calls,0);
    assert.equal(offer.history.games,20);
    assert.deepEqual(offer.history.rates.map(x=>x.n),[5,10,15,20]);
  }
});

