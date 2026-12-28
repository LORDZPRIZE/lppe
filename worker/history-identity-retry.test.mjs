import test from "node:test";
import assert from "node:assert/strict";
import {enrich} from "./history-cache.js";

const now=Date.parse("2026-12-26T17:30:00Z");
const sport="football_nfl", player="Fixture Player", playerId="p1", eventId="game";
const iso=delta=>new Date(now+delta).toISOString();
const cacheKey="free-history/v1";
const id=JSON.stringify([sport,eventId,playerId,"fixtureplayer"]);
const athlete=JSON.stringify([sport,playerId,"fixtureplayer"]);
const log={sport_key:sport,player_id:playerId,player_name:player,games:Array.from({length:9},(_,i)=>({
  event_id:"past"+i,commence_time:iso(-(i+1)*86400000),team_abbr:"KC",
  status:"final",season_type:"regular",stats:{receptions:i<7?4:1,...(i<5?{rushing_yards:25}:{})}
}))};
function candidate(market,score=.7,player="Fixture Player",playerId="p1") {
  const line={id:"line-"+market,eventId,playerId,player,league:"NFL",team:"KC",opponent:"DEN",
    eventStart:iso(3600000),observedAt:iso(-1000),market,period:"Full game",
    line:market==="Receptions"?2.5:20.5,sides:[{side:"more",tier:"standard"}]};
  return {sport,line,offer:{books:2,blockers:["history_unverified"]},
    price:{score,until:now+50000,spread:0,prices:[{more:score},{more:score}]},
    availability:{club:"KC",until:now+50000}};
}
function fixture() {
  const otherId=JSON.stringify([sport,eventId,"p2","otherplayer"]);
  const otherLog={...log,player_id:"p2",player_name:"Other Player"};
  const cache=new Map([[cacheKey,[[id,{time:now-3600000,log}],[otherId,{time:now-3600000,log:otherLog}]]]]);
  return {cache,kv:{get:async k=>cache.get(k),put:async(k,v)=>cache.set(k,JSON.parse(v))}};
}
for(const [reason,response] of [
  ["player_id_conflict",{...log,player_id:"different-player"}],
  ["ambiguous_player",{failure:"ambiguous_player"}],
  ["history_identity_mismatch",{...log,player_name:"Different Player"}]
]) test("definitive short retry "+reason+" withdraws previously assessed siblings and exact cache",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const {cache,kv}=fixture(),strong=candidate("Receptions"),short=candidate("Rushing yards",.65);
  const other=candidate("Receptions",.68,"Other Player","p2");
  const calls=[];
  const result=await enrich([strong,short,other],kv,async p=>{calls.push(p);return response},now,1,{retryShort:true});
  assert.equal(calls.length,1);
  assert.equal(result.assessed,1);
  assert.equal(other.offer.history?.games,9);
  assert.ok(other.offer.score>0);
  for(const {offer} of [strong,short]){
    assert.deepEqual(offer.blockers,[reason]);
    assert.equal(offer.history,undefined);
    assert.equal(offer.score,undefined);
  }
  const saved=cache.get(cacheKey);
  assert.ok(!saved.some(([key])=>key===id));
  assert.ok(saved.some(([key,v])=>key===JSON.stringify([sport,eventId,"p2","otherplayer"])&&v.log.player_id==="p2"));
  assert.ok(!saved.some(([key,v])=>key==="rolling"&&v.samples.some(([k])=>JSON.parse(k)[1]===playerId)));
  if(reason==="ambiguous_player")assert.ok(saved.some(([key,v])=>key==="lookup-failures"&&v.items.some(([k])=>k===athlete)));
  const next=candidate("Receptions");
  await enrich([next],kv,()=>assert.fail("cache-only scan must not call provider"),now+1000,0);
  assert.equal(next.offer.history,undefined);
  assert.equal(next.offer.score,undefined);
});
test("transient short retry keeps exact sibling research and genuine prior cache age",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const {cache,kv}=fixture(),strong=candidate("Receptions"),short=candidate("Rushing yards",.65);
  const result=await enrich([strong,short],kv,async()=>({failure:"provider_http_503"}),now,1,{retryShort:true});
  assert.equal(result.assessed,1);
  assert.equal(strong.offer.history?.games,9);
  assert.ok(strong.offer.score>0);
  assert.equal(short.offer.history?.games,5);
  assert.equal(cache.get(cacheKey).find(([key])=>key===id)[1].time,now-3600000);
});

test("an improving short retry cannot replace exact history when another current market loses its valid games",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  for(const preserve of [false,true]){
    const {cache,kv}=fixture(),strong=candidate("Receptions"),short=candidate("Rushing yards",.65);
    const response={...log,games:log.games.map(g=>({...g,stats:{
      ...(preserve?g.stats:{}),rushing_yards:25
    }}))};
    const result=await enrich([strong,short],kv,async()=>response,now,1,{retryShort:true});
    assert.equal(result.calls,1);
    const nextStrong=candidate("Receptions"),nextShort=candidate("Rushing yards",.65);
    await enrich([nextStrong,nextShort],kv,()=>assert.fail("cache-only replay"),now+1000,0);
    assert.equal(nextStrong.offer.history?.games,9);
    assert.equal(nextShort.offer.history?.games,preserve?9:5);
    assert.equal(cache.get(cacheKey).find(([k])=>k===id)[1].time,preserve?now:now-3600000);
    if(!preserve)assert.equal(result.misses.history_short_retry_sibling_loss,1);
  }
});

test("short retry preserves a sibling consecutive window even when its raw game count is unchanged",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const {cache,kv}=fixture(),strong=candidate("Receptions"),short=candidate("Rushing yards",.65);
  const response={...log,games:[...log.games.map((g,i)=>({...g,stats:{
    ...(i===0?{}:g.stats),rushing_yards:25
  }})),{...log.games.at(-1),event_id:"older",commence_time:iso(-10*86400000),stats:{receptions:4,rushing_yards:25}}]};
  const result=await enrich([strong,short],kv,async()=>response,now,1,{retryShort:true});
  assert.equal(result.calls,1);
  assert.equal(result.misses.history_short_retry_sibling_loss,1);
  assert.equal(cache.get(cacheKey).find(([k])=>k===id)[1].time,now-3600000);
  assert.deepEqual(strong.offer.history.rates.map(w=>w.n),[5]);
  assert.equal(short.offer.history.games,5);
});
