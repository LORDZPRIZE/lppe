import test from "node:test";
import assert from "node:assert/strict";
import {combinedFeed} from "./free-board.js";
import {publishPicks} from "./prop-research-feed.js";

const now=Date.parse("2026-12-18T20:15:00Z"),iso=n=>new Date(now+n).toISOString();
const row={sport:"hockey_nhl",league:"NHL",eventId:"game",playerId:"p1",player:"Test Player",
  team:"BOS",eventStart:iso(3600000),observedAt:iso(-900000),market:"Shots on goal",
  side:"MORE",period:"Full game",tier:"standard",line:2.5,score:.63,reference:.63,books:2,
  confirmedUntil:now+600000,expiresAt:now+600000,quoteExpiry:now+600000,clearance:"Confirmed active",
  consensus:{n:2,probability:.63,agree:2,spread:.02},blockers:[]};
const snapshot={checkedAt:iso(-900000),offers:[row]};
const status={athlete:"Test Player",athleteId:"p1",eventId:"game",status:"Out",statusCategory:"out"};
const setup=(reports,stamp=iso(-1000),offers=[row])=>{
  const board={...snapshot,offers};
  const cache=new Map([["free-board/v1",board],
    ["availability/live/v1/"+Math.floor(Date.parse(stamp)/900000),{observedAt:stamp,reports}]]);
  return {env:{PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async key=>cache.get(key)}},board};
};
test("newer injury snapshot holds retained odds across all output lists without altering prior capture",async t=>{
  const network=t.mock.method(globalThis,"fetch",()=>assert.fail("No provider calls on a cached read"));
  const {env,board}=setup({nhl:{status:"ok",records:[status]},nba:{status:"ok",records:[]}},iso(-1000),
    [row,{...row,player:"Alias Name",market:"Goals"},{...row,league:"NBA",sport:"basketball_nba"}]);
  const feed=await combinedFeed(env,()=>assert.fail(),now);
  const [held,alias,unrelated]=feed.offers;
  for(const o of [held,alias]){
    assert.ok(o.blockers.includes("availability_hold"));
    assert.equal(o.score,undefined);assert.equal(o.confirmedUntil,undefined);
    assert.equal(o.clearance,undefined);
  }
  assert.equal(unrelated.score,.63);
  const published=publishPicks(feed,now);
  assert.ok(![...published.picks,...published.research,...published.topTen].some(o=>o.league==="NHL"));
  assert.equal(board.offers[0].score,.63);
  assert.equal(board.offers[0].confirmedUntil,now+600000);
  assert.equal(network.mock.callCount(),0);
});
test("a different explicit event or stale report cannot alter clearance",async()=>{
  for(const [record,stamp] of [[{...status,eventId:"other"},iso(-1000)],[status,iso(-1800001)]]){
    const {env}=setup({nhl:{status:"ok",records:[record]}},stamp);
    assert.equal((await combinedFeed(env,()=>assert.fail(),now)).offers[0].score,.63);
  }
});
test("newer failed report withdraws earlier clearance but does not invent a scratch",async()=>{
  const {env}=setup({nhl:{status:"error"}});
  const [o]=(await combinedFeed(env,()=>assert.fail(),now)).offers;
  assert.equal(o.score,undefined);assert.equal(o.confirmedUntil,undefined);
  assert.ok(o.blockers.includes("injury_report_unavailable"));
  assert.ok(!o.blockers.includes("availability_hold"));
});
test("empty healthy report does not clear a player or remove an earlier hold",async()=>{
  const held={...row,score:undefined,confirmedUntil:undefined,blockers:["availability_hold"]};
  const {env}=setup({nhl:{status:"ok",records:[]}},iso(-1000),[held]);
  const [o]=(await combinedFeed(env,()=>assert.fail(),now)).offers;
  assert.equal(o.score,undefined);assert.deepEqual(o.blockers,["availability_hold"]);
});
test("contradictory raw status or workload restriction remains adverse despite an active status code",async()=>{
  for(const patch of [{status:"Game_Time_Decision"},{status:"Healthy scratch"},{status:"Active",details:"Workload restriction"}]){
    const {env}=setup({nhl:{status:"ok",records:[{...status,statusCategory:"active",...patch}]}});
    const [o]=(await combinedFeed(env,()=>assert.fail(),now)).offers;
    assert.ok(o.blockers.includes("availability_hold"));
  }
});
test("a current positive injury status without lineup confirmation never confers clearance",async()=>{
  const missing={...row,score:undefined,confirmedUntil:undefined,blockers:["availability_unverified"]};
  const {env}=setup({nhl:{status:"ok",records:[{...status,status:"Active",statusCategory:"active"}]}},iso(-1000),[missing]);
  const [o]=(await combinedFeed(env,()=>assert.fail(),now)).offers;
  assert.equal(o.score,undefined);assert.equal(o.confirmedUntil,undefined);
});
test("official NBA game designation is applied only to its own event",async()=>{
  const nba={...row,sport:"basketball_nba",league:"NBA"};
  for(const dt of [3600000,7200000]){
    const {env}=setup({nba:{status:"ok",records:[{...status,status:"Active",statusCategory:"active",
      official:{status:"Questionable",game:iso(dt),at:iso(-1000)}}]}},iso(-1000),[nba]);
    const [o]=(await combinedFeed(env,()=>assert.fail(),now)).offers;
    assert.equal(o.blockers.includes("availability_hold"),dt===3600000);
  }
});

test("retained college board applies namespaced athlete holds without a name match",async()=>{
 const offer={...row,sport:"basketball_ncaab",league:"CBB",playerId:"espn:42"};
 const hold={...status,athleteId:42,athlete:"Different spelling",conference:true};
 for(const [r,expected] of [[hold,true],[{...hold,conference:false},false],[{...hold,eventId:"other"},false]]){
   const {env}=setup({ncaam:{status:"ok",records:[r]}},iso(-1000),[offer]);
   const [o]= (await combinedFeed(env,()=>assert.fail("provider access"),now)).offers;
   assert.equal(o.blockers.includes("availability_hold"),expected);
   if(expected)assert.equal(o.expiresAt,undefined);
 }
});
test("retained positive report with a conflicting athlete label withdraws clearance",async()=>{
 const {env}=setup({nhl:{status:"ok",records:[{...status,athlete:"Wrong name",status:"Available",statusCategory:"available"}]}});
 const [o]= (await combinedFeed(env,()=>assert.fail("provider access"),now)).offers;
 assert.ok(o.blockers.includes("player_id_conflict"));
 assert.equal(o.score,undefined);assert.equal(o.confirmedUntil,undefined);
});

test("a conflicting exact game and athlete club revokes retained clearance without mutating the archive",async()=>{
  const report={...status,statusCategory:"active",status:"Active",team:"NYR"};
  const read=async r=>{
    const {env}=setup({nhl:{status:"ok",records:[r]}});
    return (await combinedFeed(env,()=>assert.fail(),now)).offers[0];
  };
  const blocked=await read(report);
  assert.ok(blocked.blockers.includes("player_id_conflict"));
  assert.equal(blocked.confirmedUntil,undefined);
  assert.equal(blocked.score,undefined);
  assert.equal(row.score,.63);
  for(const patch of [{team:"BOS"},{eventId:"other"},{eventId:null}]){
    assert.equal((await read({...report,...patch})).score,.63);
  }
});
