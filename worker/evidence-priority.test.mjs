import test from "node:test";
import assert from "node:assert/strict";
import {confirmed} from "./sport-checks.js";
import {enrich} from "./history-cache.js";

const now=Date.parse("2026-12-21T16:45:00Z"), iso=(delta)=>new Date(now+delta).toISOString();
const line={id:"projection",league:"NFL",playerId:"p1",eventId:"event",eventStart:iso(7200000),
  player:"Example Player",homeName:"Kansas City Chiefs",awayName:"Denver Broncos",
  observedAt:iso(-1000),market:"Receptions",period:"Full game",line:2.5,sides:[{side:"more",tier:"standard"}]};
const positive={athlete:line.player,athleteId:line.playerId,eventId:line.eventId,team:"KC",
  status:"Available",statusCategory:"available",sourceUpdatedAt:iso(-10000)};
const report=records=>({status:"ok",observedAt:iso(-1000),records});

test("consistent duplicate positive declarations do not suppress exact game clearance",()=>{
  const other={...positive,team:"Kansas City Chiefs",sourceUpdatedAt:iso(-5000),details:"Duplicate event report"};
  assert.equal(confirmed(line,null,report([positive,other]),now).until,now-5000+1800000);
  assert.equal(confirmed(line,null,report([positive,{...other,team:"DEN"}]),now).until,undefined);
  assert.equal(confirmed(line,null,report([{...positive,sourceUpdatedAt:iso(-1900000)}]),now).until,undefined);
  assert.equal(confirmed(line,null,report([positive,{...other,status:"Out",statusCategory:"out"}]),now).reason,"availability_hold");
  assert.equal(confirmed(line,null,report([]),now).until,undefined);
  assert.equal(confirmed(line,null,report([positive,{...other,sourceUpdatedAt:iso(5000)}]),now).until,now-10000+1800000);
});

const nfl="football_nfl",nhl="hockey_nhl";
const candidate=(name,id,sport,score,active)=>({sport,
  line:{...line,player:name,playerId:id,league:sport===nfl?"NFL":"NHL",
    market:sport===nfl?"Receptions":"Shots on goal"},
  price:{score,spread:.02,until:now+600000,prices:[{more:score},{more:score}]},
  availability:active?{until:now+600000,club:"KC"}:{reason:"availability_unverified"},
  offer:{books:2,blockers:["history_unverified"]}});
const verifiedLog=(c,count=12)=>({sport_key:c.sport,player_id:c.line.playerId,player_name:c.line.player,
  games:Array.from({length:count},(_,i)=>({event_id:"past"+i,commence_time:iso(-(i+1)*86400000),team_abbr:"KC",
    status:"final",season_type:"regular",stats:{receptions:i<8?4:1,shots_on_goal:i<8?4:1}}))});
const cache=(rows=[])=>({get:async()=>rows,put:async()=>{}});
test("all verification-ready players get existing history slots before weak cross-sport candidates",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const a=candidate("Ready A","a",nfl,.63,true),b=candidate("Ready B","b",nfl,.62,true),
    c=candidate("Weak C","c",nhl,.51,false);
  const wanted=[a,b,c],calls=[];
  const result=await enrich(wanted,cache(),async path=>{
    const match=wanted.find(x=>path.includes(encodeURIComponent(x.line.player)));
    calls.push(match.line.player);return verifiedLog(match);
  },now,2);
  assert.deepEqual(calls,["Ready A","Ready B"]);
  assert.equal(result.calls,2);
  assert.equal(result.assessed,2);
  assert.ok(a.offer.score>=.6 && b.offer.score>=.6);
});
test("empty player logs retry after a short cooldown instead of suppressing research for six hours",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const a=candidate("Ready A","a",nfl,.63,true);
  const key=JSON.stringify([a.sport,a.line.eventId,a.line.playerId,"readya"]);
  const empty={time:now-31*60000,log:verifiedLog(a,0)};
  let calls=0;
  const lookup=async()=>{calls++;return verifiedLog(a)};
  const result=await enrich([a],cache([[key,empty]]),lookup,now,1);
  assert.equal(calls,1);
  assert.equal(result.assessed,1);
  assert.equal(a.offer.history.games,12);
  const b=candidate("Ready A","a",nfl,.63,true);
  calls=0;
  await enrich([b],cache([[key,{...empty,time:now-10*60000}]]),lookup,now,1);
  assert.equal(calls,0);
});
test("cached evidence reuse never consumes a provider slot or renews evidence age",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const a=candidate("Ready A","a",nfl,.63,true);
  const key=JSON.stringify([a.sport,"prior-event",a.line.playerId,"readya"]);
  await enrich([a],cache([[key,{time:now-5*3600000,log:verifiedLog(a)}]]),()=>assert.fail("lookup"),now,0);
  assert.equal(a.offer.history.games,12);
  const b=candidate("Ready A","a",nfl,.63,true);
  await enrich([b],cache([[key,{time:now-6*3600000,log:verifiedLog(b)}]]),()=>assert.fail("lookup"),now,0);
  assert.equal(b.offer.history,undefined);
});

test("numeric and string event/player IDs reuse exact event logs without a request",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const a=candidate("Ready A","42",nfl,.63,true);
  a.line.eventId="123";
  const log=verifiedLog(a);delete log.player_id;
  const oldKey=JSON.stringify([nfl,123,42,"readya"]);
  const result=await enrich([a],cache([[oldKey,{time:now-60000,log}]]),()=>assert.fail("lookup"),now,0);
  assert.equal(result.calls,0);assert.equal(a.offer.history.games,12);
});
test("newer exact-player game log wins over an older empty event cache",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const a=candidate("Ready A","a",nfl,.63,true);
  const key=JSON.stringify([nfl,a.line.eventId,"a","readya"]);
  const other=JSON.stringify([nfl,"other-event","a","readya"]);
  await enrich([a],cache([[key,{time:now-120000,log:verifiedLog(a,0)}],
    [other,{time:now-60000,log:verifiedLog(a)}]]),()=>assert.fail("lookup"),now,0);
  assert.equal(a.offer.history.games,12);
});
