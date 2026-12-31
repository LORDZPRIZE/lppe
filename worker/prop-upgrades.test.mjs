import test from "node:test";
import assert from "node:assert/strict";
import {confirmed,priceIndex,consensus,historyCheck,evaluate} from "./sport-checks.js";
import {supplementNBA} from "./free-board.js";
import {contextEstimate,movement,rollingNBA} from "./prop-insights.js";
import {roleScenarios} from "./prop-validation.js";
import {settle,replayThresholds} from "./pick-tracker.js";
import {retainFinal,attachSettledHistory} from "./settled-history.js";
import {researchTier} from "../verified-picks.js";
import {publishPicks} from "./prop-research-feed.js";

const now=Date.parse("2026-12-14T19:00:00Z"),iso=ms=>new Date(now+ms).toISOString();
const l={league:"NBA",player:"Test Player",playerId:"p",id:"pr",market:"Points",period:"Full game",
  line:10.5,eventId:"e",team:"BOS",opponent:"MIA",observedAt:iso(-100),eventStart:iso(3600000),
  sides:[{side:"more",tier:"standard"}]};
const record={athlete:l.player,athleteId:"p",team:"BOS",eventId:"e",sourceUpdatedAt:iso(-500),statusCategory:"active",status:"Active"};
const availability=(records,role="starter")=>confirmed(l,{games:[{event_id:"e",teams:[{team_abbr:"BOS",
  updated_at:iso(-1000),status:"expected",players:[{player_name:l.player,player_id:"p",status:"expected",role}]}]}]},
  {status:"ok",observedAt:iso(-100),records},now);
test("projected roster alone cannot qualify, explicit fresh clearance can",()=>{
  assert.equal(availability([record]).until,now+1800000-500);
  for(const patch of [{eventId:"b"},{team:"MIA"},{athleteId:"other"},{status:"Expected"},{sourceUpdatedAt:iso(-1500)}])
    assert.ok(!availability([{...record,...patch}]).until);
  assert.ok(!availability([]).until);
  assert.ok(!availability([record],"out").until);
  assert.equal(availability([record,{...record,statusCategory:"out"}]).reason,"availability_hold");
});
const cached=["MORE","LESS"].map(side=>({source:"sportsbook",bookmakerKey:"bovada",player:l.player,eventId:"vendor",
  homeTeam:"BOS",awayTeam:"MIA",market:l.market,line:l.line,eventStart:l.eventStart,updatedAt:iso(-50),side,
  americanOdds:side==="MORE"?-180:155}));
test("cache joins reject ambiguous, expired, shifted games and duplicate books",()=>{
  for(const patch of [{awayTeam:"CHI"},{updatedAt:iso(-1800000)},{eventStart:iso(3500000)},{bookmakerKey:"prizepicks"}])
    assert.equal(supplementNBA([l],[],cached.map(q=>({...q,...patch})),now).length,0);
  assert.equal(supplementNBA([l],[],[...cached,{...cached[0],eventId:"other"}],now).length,0);
  assert.equal(supplementNBA([l],[{eventId:"e",bookmakerKey:"bovada"}],cached,now).length,0);
});
test("independent cached book plus fresh clearance can produce a verified side",()=>{
  const primary=cached.map(q=>({...l,...q,bookmakerKey:"fanduel",eventId:"e"}));
  const quotes=[...primary,...supplementNBA([l],primary,cached,now)];
  const p=consensus(l,priceIndex(quotes,now),now);
  assert.equal(p.prices.length,2);
  const a=availability([record]);
  const decision=evaluate(l,p,a,{support:.62},now);
  const feed={status:"current",offers:[{...l,...decision,side:"MORE",tier:"standard",confirmedUntil:a.until,quoteExpiry:p.until}]};
  assert.equal(publishPicks(feed,now).picks.length,1);
  assert.equal(publishPicks(feed,a.until).picks.length,0);
});
test("30-game history does not change the 20-game verification model",async()=>{
  const games=Array.from({length:30},(_,i)=>({event_id:String(i+1),commence_time:iso(-(i+1)*86400000),
    team_abbr:"BOS",season_type:"regular",status:"final",stats:{points:i<20?15:5}}));
  const h=historyCheck(l,{games,sport_key:"basketball",player_name:l.player},"basketball",now,"BOS");
  assert.equal(h.games,20);
  assert.equal(h.rates.at(-1).n,30);
  assert.equal(h.rates.at(-1).hits,20);
  const player={id:"p",team:"BOS",games:games.map(g=>({date:g.commence_time,minutes:25,values:[15,2,2,2]}))};
  await rollingNBA([player],{get:async()=>[],put:async()=>{}},now,String);
  assert.equal(player.rolling30.length,30);
  assert.equal(player.rolling.length,20);
});
test("simulation caps matchup and absence shifts and requires comparable games",()=>{
  const values=[30,30,10,10,10];
  const games=values.map((n,i)=>({date:iso(-(i+1)*86400000),minutes:30,values:[n],nextOpponent:"A",
    opponent:i<2?"A":"B",played:new Set(i>=2?["x"]:[]),inactive:i<2?["x"]:[]}));
  const c=contextEstimate(games,values,now,true,["x"]);
  assert.ok(c.matchupDelta>0&&c.absenceDelta>0);
  const sim=roleScenarios(games,[0],{...l,context:c,side:"MORE"});
  assert.ok(sim.mean>sim.baseline && sim.shift<=c.base*.1);
  assert.equal(contextEstimate(games,values,now,true,[]).absenceDelta,0);
});
test("line movement is directional and thresholds exclude duplicates, pushes and hindsight",()=>{
  const o={...l,tier:"standard",sport:"basketball_nba",side:"LESS"};
  movement([o],[{...o,line:9.5,observedAt:iso(-600100)}]);
  assert.deepEqual(o.move,{minutes:10,change:-1});
  const r={...o,consensus:.57,result:"win",actual:8,capturedAt:now,gradedAt:now+7200000};
  const cuts=replayThresholds([r,r,{...r,eventId:2,result:"push"},{...r,eventId:3,capturedAt:now+3600000}],r.gradedAt);
  assert.deepEqual(cuts.map(x=>x.n),[1,1,0,0]);
  assert.equal(cuts[1].wins,1);
  assert.deepEqual([.51,.52,.55,.6,.65,null].map(researchTier),["Pass","Lean","Promising","Strong","Elite",""]);
});
test("PRA grading requires three unique matching final components",()=>{
  const row={...l,market:"Points + Rebounds + Assists",sport:"basketball_nba",capturedAt:now,result:"pending",side:"MORE"};
  const stats=["points","rebounds","assists"].map(stat_type=>({player_id:"p",player_name:l.player,stat_type,stat_value:5}));
  const grade=stats=>settle(row,{id:"e",status:"final",sport_key:row.sport,commence_time:l.eventStart,stats},now+7200000);
  grade(stats.slice(1));grade([...stats,stats[0]]);
  assert.equal(row.result,"pending");
  grade(stats);assert.equal(row.result,"win");
});

import {combinedFeed} from "./free-board.js";
import {diagnose} from "./board-review.js";
test("pre-upgrade boards replay the archive without requesting prices",async()=>{
  const row={...l,sport:"basketball_nba",side:"MORE",actual:14,consensus:.56,capturedAt:now,gradedAt:now+7200000,result:"win"};
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async k=>k==="prop-tracker/v1"?
    {rows:[row,{...row,eventId:"old",capturedAt:now-31*86400000,observedAt:iso(-32*86400000)}]}:
    {checkedAt:iso(7200000),offers:[],results:{},models:{scoreEvidenceVersion:"legacy",study:[],cutoffs:[{n:99}],probabilityScores:[{n:99}]}}}};
  const feed=await combinedFeed(env,()=>assert.fail(),now+7200000);
  assert.deepEqual(publishPicks(feed,now+7200000).models.cutoffs.map(c=>c.n),[1,1,0,0]);
});
test("opposite side historical windows exclude ties and mismatched offers",()=>{
  const side={...l,line:10,side:"LESS",tier:"standard",blockers:["history_unverified"]};
  const other={...side,side:"MORE",history:{rates:[{n:10,hits:6,pushes:1}]}};
  const check=patch=>diagnose({status:"current",offers:[side,{...other,...patch}]},"Test Player",now)[0];
  assert.equal(check({}).history.hits,3);
  assert.deepEqual(check({}).reasons,["history_unverified"]);
  for(const patch of [{line:11},{eventId:"other"},{playerId:"x"},{tier:"demon"},{observedAt:iso(-500)}])
    assert.equal(check(patch).history,undefined);
});
import {rollingRates} from "./history-cache.js";
test("non-NBA research chains only overlapping same-club finals without new calls",()=>{
  const samples=new Map(),line={...l,league:"NHL",market:"Shots on goal"};
  const log=start=>({player_id:"p",player_name:l.player,sport_key:"hockey_nhl",games:Array.from({length:20},(_,i)=>({
    event_id:i+start,commence_time:iso(-(i+start)*86400000),team_abbr:"BOS",season_type:"regular",status:"final",stats:{shots_on_goal:12}
  }))});
  const run=(offset,club="BOS")=>rollingRates(samples,line,"hockey_nhl",log(offset),club,now);
  assert.equal(run(11),undefined);
  assert.equal(run(1,"MIA"),undefined);
  assert.deepEqual(run(1),{n:30,hits:30,pushes:0});
  assert.equal(run(50),undefined);
});

test("cached book expands exact market coverage without mixing sources within a pair",()=>{
  const other=cached.map(q=>({...q,eventId:l.eventId,player:"Other Player",bookmakerKey:"bovada",period:"Full game"}));
  assert.equal(supplementNBA([l],other,cached,now).length,2);
  const partial={...cached[0],eventId:l.eventId,period:"Full game"};
  assert.equal(supplementNBA([l],[partial],cached,now).length,0);
});

test("legacy outcomes are withheld when the archive cannot be read",async()=>{
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async k=>k==="prop-tracker/v1"?null:
    {checkedAt:iso(7200000),offers:[],results:{},models:{scoreEvidenceVersion:"legacy",study:[{label:"old"}],cutoffs:[{n:99}],probabilityScores:[{n:99}],quality:[{n:99}],topTenPerformance:[{n:99}],walkForward:[{n:99}]},historicalCoverage:[{exactSides:99}]}}};
  const feed=await combinedFeed(env,()=>assert.fail(),now+7200000);
  for(const key of ["cutoffs","study","probabilityScores","quality","topTenPerformance","walkForward"]) assert.equal(feed.models[key],undefined);
  assert.deepEqual(feed.historicalCoverage,[]);
});

test("stale or wrong-tip primary prices cannot hide a fresh exact cached book",()=>{
 const fd=cached.map(q=>({...q,league:"NBA",period:l.period,eventId:l.eventId,bookmakerKey:"fanduel"}));
 for(const patch of [{updatedAt:iso(-1800000)},{eventStart:iso(3500000)},{updatedAt:iso(500)}]){
  const unusable=cached.map(q=>({...q,league:"NBA",period:l.period,eventId:l.eventId,...patch}));
  const primary=[...fd,...unusable],extra=supplementNBA([l],primary,cached,now);
  assert.equal(extra.length,2);
  assert.ok(extra.every(q=>q.updatedAt===cached[0].updatedAt&&q.eventStart===l.eventStart));
  const result=consensus(l,priceIndex([...primary,...extra],now),now);
  assert.deepEqual(result.prices.map(p=>p.book).sort(),["bovada","fanduel"]);
  assert.ok(result.prices.every(p=>p.at===cached[0].updatedAt));
 }
 // Equivalent explicit offsets refer to the same tip; a fresh partial
 // primary pair still prevents combining prices from different feeds.
 const partial={...cached[0],eventId:l.eventId,period:l.period,eventStart:"2026-12-14T12:00:00-08:00"};
 assert.equal(supplementNBA([l],[partial],cached,now).length,0);
});
test("cached NBA price join cannot upgrade an ambiguous local event clock",()=>{
 const local=value=>{
  const d=new Date(value),pad=n=>String(n).padStart(2,"0");
  return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())+"T"+pad(d.getHours())+":"+pad(d.getMinutes())+":"+pad(d.getSeconds());
 };
 const unzoned=local(Date.parse(l.eventStart));
 assert.equal(supplementNBA([l],[],cached.map(q=>({...q,eventStart:unzoned})),now).length,0);
 assert.equal(supplementNBA([{...l,eventStart:unzoned}],[],cached,now).length,0);
 const offset=cached.map(q=>({...q,eventStart:"2026-12-14T12:00:00-08:00"}));
 assert.equal(supplementNBA([l],[],offset,now).length,2);
});

test("incomplete primary rows only block cached recovery when possibly current at the same tip",()=>{
 const fd=cached.map(q=>({...q,league:"NBA",period:l.period,eventId:l.eventId,bookmakerKey:"fanduel"}));
 const incomplete={eventId:l.eventId,bookmakerKey:"bovada",eventStart:l.eventStart,updatedAt:iso(-50)};
 for(const patch of [{updatedAt:iso(-1800000)},{eventStart:iso(3500000)},{eventStart:iso(-1000)}]){
  const primary=[...fd,{...incomplete,...patch}],extra=supplementNBA([l],primary,cached,now);
  assert.equal(extra.length,2);
  assert.deepEqual(consensus(l,priceIndex([...primary,...extra],now),now).prices.map(p=>p.book).sort(),["bovada","fanduel"]);
 }
 for(const patch of [{},{eventStart:undefined},{updatedAt:undefined},{updatedAt:iso(500)},
   {eventStart:"2026-12-14T12:00:00-08:00"},{eventStart:"2026-12-14T20:00:00"},
   {updatedAt:"2026-12-14T18:00:00"}]){
  assert.equal(supplementNBA([l],[...fd,{...incomplete,...patch}],cached,now).length,0);
 }
 // A different book's incomplete current observation cannot suppress this pair.
 assert.equal(supplementNBA([l],[...fd,{...incomplete,bookmakerKey:"draftkings"}],cached,now).length,2);
});

import {retainedPairs,entryPool} from "./sport-views.js";
import {marketStrength} from "./prop-validation.js";
test("current retained directional consensus cannot contradict its actual exact book prices",()=>{
 const primary=["fanduel","draftkings"].flatMap(bookmakerKey=>cached.map(q=>({...q,league:l.league,
   eventId:l.eventId,period:l.period,bookmakerKey})));
 const price=consensus(l,priceIndex(primary,now),now);
 const o={...l,side:"MORE",tier:"standard",books:price.prices.length,quotes:price.prices,
   quoteExpiry:price.until,reference:price.score,consensus:marketStrength(price,"MORE"),
   score:price.score,clearance:"Confirmed starter",confirmedUntil:now+30000,expiresAt:now+30000,blockers:[]};
 const feed=o=>({status:"current",checkedAt:iso(0),offers:[o]});
 assert.equal(retainedPairs(o,now).length,2);
 assert.equal(entryPool(feed(o),now).length,1);
 assert.equal(publishPicks(feed(o),now).picks.length,1);
 const less={...o,side:"LESS",reference:1-price.score,consensus:marketStrength({...price,score:1-price.score},"LESS")};
 assert.equal(retainedPairs(less,now).length,2);
 const bad=[
   {...o,quotes:o.quotes.map(q=>({...q,more:.99}))},
   {...o,quotes:o.quotes.map(q=>({...q,over:-1000,under:-1000,more:.5}))},
   {...o,consensus:{...o.consensus,probability:.99}},
   {...o,consensus:{...o.consensus,spread:.01}},
   {...o,consensus:{...o.consensus,agree:1}},
   {...o,side:"LESS"},
   {...o,books:3},
   {...o,quoteExpiry:o.quoteExpiry+1},
   {...o,reference:.99},
   {...o,quotes:undefined}
 ];
 for(const row of bad){
   assert.equal(retainedPairs(row,now).length,0);
   assert.equal(entryPool(feed(row),now).length,0);
   const board=publishPicks(feed(row),now);
   for(const list of [board.picks,board.research,board.topTen,board.confidenceView.rows])assert.equal(list.length,0);
 }
});

import {historyValue,normal} from "./sport-checks.js";
test("combined football yards never settle contradictory or explicitly malformed components",()=>{
 for(const [league,sport] of [["NFL","football_nfl"],["CFB","football_ncaaf"]]){
  for(const [market,total,parts] of [
    ["Passing + rushing yards","pass_rush_yds",["passing_yards","rushing_yards"]],
    ["Rushing + receiving yards","rush_reception_yds",["rushing_yards","receiving_yards"]]
  ]){
   const offer={...l,league,sport,market,side:"MORE",line:99.5,capturedAt:now,result:"pending"};
   const stat=(stat_type,stat_value)=>({player_id:l.playerId,player_name:l.player,stat_type,stat_value});
   const direct=stat(total,110),a=stat(parts[0],120),b=stat(parts[1],-10);
   const grade=stats=>{
    const row={...offer};
    settle(row,{id:l.eventId,sport_key:sport,status:"final",commence_time:l.eventStart,stats},now+7200000);
    return row;
   };
   for(const stats of [[direct,a,b],[a,b],[direct],[direct,a]]){
    const row=grade(stats);assert.equal(row.result,"win");assert.equal(row.actual,110);
   }
   for(const stats of [[direct,a,b,stat(parts[1],-5)],[direct,a,b,b],[direct,a,stat(parts[1],null)],
     [direct,a,stat(parts[1],1.5)],[direct,a,stat(parts[1],-5)],[a,b,b],[a],[stat(total,null),a,b]]){
    const row=grade(stats);assert.equal(row.result,"pending");assert.equal(row.actual,undefined);
    const cut=replayThresholds([{...row,consensus:.6}],now+7200000)[0];
    assert.equal(cut.recorded,1);assert.equal(cut.n,0);
   }
   const validCut=replayThresholds([{...grade([direct,a,b]),consensus:.6}],now+7200000)[0];
   assert.equal(validCut.recorded,1);assert.equal(validCut.n,1);assert.equal(validCut.wins,1);
   const check=stats=>historyValue({stats},offer,sport);
   assert.equal(check({[total]:110,[parts[0]]:120,[parts[1]]:-10}),110);
   assert.equal(check({[parts[0]]:120,[parts[1]]:-10}),110);
   assert.equal(check({[total]:110,[parts[0]]:120}),110);
   for(const malformed of [null,undefined,1.5,"-10"])
    assert.equal(check({[total]:110,[parts[0]]:120,[parts[1]]:malformed}),undefined);
   assert.equal(check({[total]:null,[parts[0]]:120,[parts[1]]:-10}),undefined);
  }
 }
});

import {track,chooseRetainedReplay} from "./pick-tracker.js";
test("retained final replay prioritizes a gradeable backlog without a provider lookup",async()=>{
 const start=now-8*3600000, eventStart=new Date(start).toISOString(),capturedAt=start-3600000;
 const row={...l,sport:"basketball_nba",eventId:"wanted",eventStart,observedAt:new Date(capturedAt).toISOString(),
  capturedAt,side:"MORE",tier:"standard",kind:"lean",consensus:.6,result:"pending"};
 const cached=(eventId,values)=>({key:JSON.stringify([row.sport,eventId,start]),sport:row.sport,eventId,start,observed:now-1000,values});
 // First cached box has no outstanding prediction; second has a final
 // for the same game but lacks the selected athlete; third can grade.
 const missing={...row,eventId:"missing",lastCheck:now-1000};
 const state={rows:[row,missing],logReplayTurn:1,replayIndex:0,settledHistory:[
  cached("unrelated",[["other","Other Player","points",12]]),
  cached("missing",[["other","Other Player","points",12]]),
  cached("wanted",[["p",l.player,"points",15]])
 ]};
 const probe={...state,replayPriorityTurn:3};
 assert.equal(chooseRetainedReplay(probe,state.settledHistory,now,true).id,"unrelated");
 assert.equal(probe.replayPriorityTurn,0);
 assert.equal(chooseRetainedReplay(probe,state.settledHistory,now,true).id,"wanted");
 probe.replayPriorityTurn=3;probe.replayIndex=0;
 assert.equal(chooseRetainedReplay(probe,state.settledHistory,now,true).id,"missing");
 assert.equal(row.result,"pending"); // selection alone must not settle

 const kv={get:async key=>key==="prop-tracker/v1"?state:null,put:async()=>{}};
 const snapshot={status:"current",checkedAt:iso(0),offers:[]};
 let calls=0;
 await track(kv,snapshot,async()=>{calls++;throw Error("No live lookup expected");},now,true);
 assert.equal(calls,0);
 assert.equal(row.result,"win");assert.equal(row.actual,15);
 assert.equal(missing.result,"pending");
 assert.equal(snapshot.models.gradingQueue.cachedTrackerRecovered,1);
 assert.equal(snapshot.models.gradingQueue.attempted,false);
});

import {enrich} from "./history-cache.js";
test("an unchanged short exact history response cannot hide a still-fresh longer older tail",async()=>{
 const sport="basketball_nba";
 const games=Array.from({length:20},(_,i)=>({event_id:"g"+i,commence_time:iso(-(i+1)*86400000),
   team_abbr:"BOS",season_type:"regular",status:"final",stats:{points:15}}));
 const log=games=>({sport_key:sport,player_id:l.playerId,player_name:l.player,games});
 const old={time:now-7200000,log:log(games)};
 const short={time:now-3600000,log:log(games.slice(0,5))};
 const run=async(entries)=>{
  const offer={...l,books:2,blockers:["history_unverified"]};
  let saved;
  const kv={get:async()=>entries,put:async(k,v)=>{saved=JSON.parse(v);}};
  const c={sport,line:l,offer,price:{score:.6,spread:0,until:now+30000,prices:[{more:.6},{more:.6}]},
    availability:{club:"BOS",until:now+30000}};
  const result=await enrich([c],kv,()=>assert.fail("No provider lookup"),now,0);
  assert.equal(result.calls,0);
  return {offer,saved};
 };
 const key=id=>JSON.stringify([sport,id,l.playerId,normal(l.player)]);
 for(const [a,b] of [["old","new"],["same","same"]]){
  const entries=[[key(a),old],[key(b),short]];
  for(const order of [entries,[...entries].reverse()]){
   const {offer,saved}=await run(order);
   assert.equal(offer.history.games,20);
   assert.ok(offer.history.rates.some(w=>w.n===20));
   assert.ok(saved.some(([id,v])=>id===key(a)&&v.time===old.time));
  }
 }
 // A genuinely newer appearance or a removed interior game must not be
 // silently hidden behind an older log, even when that log is longer.
 const inserted={...games[0],event_id:"new-final",commence_time:iso(-10000000)};
 for(const newer of [log([inserted,...games.slice(0,4)]),log([games[0],...games.slice(2,6)])]){
  const {offer}=await run([[key("old"),old],[key("new"),{...short,log:newer}]]);
  assert.equal(offer.history.games,5);
 }
 // A middle response may contain newer evidence absent from both the
 // oldest and latest response; no order may select the older long tail.
 const middle={time:now-5400000,log:log([inserted,...games.slice(0,4)])};
 const three=[[key("old"),old],[key("middle"),middle],[key("new"),short]];
 for(const entries of [three,[...three].reverse(),[three[1],three[0],three[2]]]){
  const {offer}=await run(entries);
  assert.equal(offer.history.games,5);
 }
 const disputed=await run([[key("old"),old],[key("new"),{...short,log:log([{...games[0],stats:{points:4}},...games.slice(1,5)])}]]);
 assert.ok(disputed.offer.blockers.includes("conflicting_history"));
 assert.equal(disputed.offer.history,undefined);
 const expired=await run([[key("old"),{...old,time:now-21600000}],[key("new"),short]]);
 assert.equal(expired.offer.history.games,5);
});

test("a short exact history retry may improve a sibling market without reducing the initiating market",async()=>{
 const sport="basketball_nba",key=JSON.stringify([sport,l.eventId,l.playerId,normal(l.player)]);
 const games=Array.from({length:10},(_,i)=>({event_id:"retry"+i,commence_time:iso(-(i+1)*86400000),
   team_abbr:"BOS",season_type:"regular",status:"final",stats:i<5?{points:15,rebounds:12}:{rebounds:12}}));
 const log=games=>({sport_key:sport,player_id:l.playerId,player_name:l.player,games});
 const prior={time:now-3600000,log:log(games.slice(0,5))};
 const run=async(replacement)=>{
  let calls=0,written;
  const kv={get:async()=>[[key,prior]],put:async(k,v)=>{written=JSON.parse(v);}};
  const candidates=["Points","Rebounds"].map(market=>{
   const line={...l,market},offer={...line,books:2,blockers:["history_unverified"]};
   return {sport,line,offer,price:{score:.6,spread:0,until:now+30000,prices:[{more:.6},{more:.6}]},
    availability:{club:"BOS",until:now+30000}};
  });
  const result=await enrich(candidates,kv,async()=>{calls++;return log(replacement);},now,1,{retryShort:true});
  assert.equal(calls,1);assert.equal(result.calls,1);
  return {result,written,offers:candidates.map(c=>c.offer)};
 };
 const gained=await run(games);
 assert.equal(gained.offers[0].history.games,5);
 assert.equal(gained.offers[1].history.games,10);
 assert.equal(gained.written.find(([id])=>id===key)[1].time,now);
 // More rebounds must never erase a valid points observation.
 const lost=await run([{...games[0],stats:{rebounds:12}},...games.slice(1)]);
 assert.equal(lost.offers[0].history.games,5);
 assert.equal(lost.offers[1].history.games,5);
 assert.equal(lost.written.find(([id])=>id===key)[1].time,prior.time);
 assert.equal(lost.result.misses.history_short_retry_sibling_loss,1);
 const unchanged=await run(games.slice(0,5));
 assert.equal(unchanged.written.find(([id])=>id===key)[1].time,prior.time);
 assert.equal(unchanged.result.misses.history_short_retry_no_gain,1);
});

test("legacy lookup rotation without side metadata keeps its existing budget",async()=>{
 const candidates=["a","b"].map((sport,i)=>({sport,line:{...l,id:undefined,sides:undefined,player:"P"+i},
   price:{score:.61,until:now+30000,spread:.02},availability:{},offer:{books:2}}));
 let calls=0;
 const result=await enrich(candidates,{get:async()=>[],put:async()=>{}},async()=>{calls++;},now,1);
 assert.equal(calls,1);assert.equal(result.calls,1);
});

test("a later sibling retry updates previously assessed markets within the same scan",async()=>{
 const sport="basketball_nba",key=JSON.stringify([sport,l.eventId,l.playerId,normal(l.player)]);
 const games=Array.from({length:10},(_,i)=>({event_id:"later"+i,commence_time:iso(-(i+1)*86400000),
   team_abbr:"BOS",season_type:"regular",status:"final",stats:{points:15,rebounds:12}}));
 const log=games=>({sport_key:sport,player_id:l.playerId,player_name:l.player,games});
 const prior={time:now-3600000,log:log(games.slice(0,8).map((g,i)=>i<5?g:{...g,stats:{points:15}}))};
 const run=async(replacement)=>{
  let calls=0,written;
  const candidates=["Points","Rebounds"].map(market=>{
   const line={...l,market},offer={...line,books:2,blockers:["history_unverified"]};
   return {sport,line,offer,price:{score:.6,spread:0,until:now+30000,prices:[{more:.6},{more:.6}]},availability:{club:"BOS",until:now+30000}};
  });
  const kv={get:async()=>[[key,prior]],put:async(k,v)=>{written=JSON.parse(v);}};
  const result=await enrich(candidates,kv,async()=>{calls++;return log(replacement);},now,1,{retryShort:true});
  assert.equal(calls,1);assert.equal(result.calls,1);
  return {result,written,offers:candidates.map(c=>c.offer)};
 };
 const accepted=await run(games);
 assert.equal(accepted.offers[0].history.games,10);
 assert.equal(accepted.offers[1].history.games,10);
 assert.equal(accepted.result.assessed,2);
 assert.equal(accepted.written.find(([id])=>id===key)[1].time,now);
 const rejected=await run(games.map((g,i)=>i<4?{...g,stats:{rebounds:12}}:g));
 assert.equal(rejected.offers[0].history.games,8);
 assert.equal(rejected.offers[1].history.games,5);
 assert.equal(rejected.written.find(([id])=>id===key)[1].time,prior.time);
 assert.equal(rejected.result.misses.history_short_retry_sibling_loss,1);
 const conflict=await run([{...games[0],stats:{points:99,rebounds:12}},...games.slice(1)]);
 assert.equal(conflict.result.assessed,0);
 for(const offer of conflict.offers){
  assert.equal(offer.history,undefined);
  assert.ok(offer.blockers.includes("conflicting_history"));
 }
 assert.ok(!conflict.written.some(([id])=>id===key));
});

test("player diagnostics and directional alternate tiers withhold invalid retained exact prices",()=>{
 const primary=["fanduel","draftkings"].flatMap(bookmakerKey=>cached.map(q=>({...q,league:l.league,
   eventId:l.eventId,period:l.period,bookmakerKey})));
 const price=consensus(l,priceIndex(primary,now),now);
 const baseline={...l,side:"MORE",tier:"standard",books:price.prices.length,quotes:price.prices,
   quoteExpiry:price.until,reference:price.score,consensus:marketStrength(price,"MORE"),
   score:.61,confirmedUntil:now+30000,expiresAt:now+30000,blockers:[]};
 const feed=o=>({status:"current",checkedAt:iso(0),offers:[o]});
 for(const tier of ["standard","goblin","demon"]){
  const o={...baseline,tier};
  const valid=diagnose(feed(o),l.player,now)[0];
  assert.equal(valid.consensus.probability,o.consensus.probability);
  assert.equal(valid.quotes.length,2);
  assert.equal(publishPicks(feed(o),now).topTenByTier[tier].length,1);
  for(const invalid of [
   {...o,consensus:{...o.consensus,probability:.99}},
   {...o,quotes:o.quotes.map((q,i)=>i?{...q,at:iso(-1800000)}:q)},
   {...o,quotes:undefined},
   {...o,books:3},
   {...o,quoteExpiry:now}
  ]){
   const r=diagnose(feed(invalid),l.player,now)[0];
   assert.ok(r.reasons.includes("no_fresh_exact_quote"));
   assert.equal(r.consensus,undefined);
   assert.equal(r.quotes,undefined);
   const board=publishPicks(feed(invalid),now);
   assert.equal(board.topTenByTier[tier].length,0);
   assert.equal(board.picks.length,0);
  }
 }
});

test("newer usable checkpoints recover empty or invalid primary boards without provider reads",async()=>{
 const offer={...l,side:"MORE",tier:"standard",blockers:["history_unverified"]};
 const full=(checkedAt,offers=[])=>({checkedAt,offers,version:4});
 const checkpoint=(checkedAt,offers=[offer])=>({...full(checkedAt,offers),incomplete:true});
 const run=async(primary,partial)=>{
  const reads=[];
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{
   get:async k=>{reads.push(k);return k==="free-board/v1"?primary:k==="free-board/partial-v1"?partial:null;}
  }};
  const feed=await combinedFeed(env,()=>assert.fail("no provider read"),now);
  return {feed,reads};
 };
 const later=checkpoint(iso(-1000));
 for(const primary of [full(iso(-300000)),full(iso(-300000),[{...offer,observedAt:iso(-1800000)}]),
    full(iso(60000)),full("invalid"),full("2026-12-15T02:20:00+08:00")]){
  const {feed}=await run(primary,later);
  assert.equal(feed.status,"current");
  assert.equal(feed.checkedAt,later.checkedAt);
  assert.equal(feed.offers[0].observedAt,offer.observedAt);
  assert.equal(feed.scheduledEvidence.supplementalStatus,"checkpoint");
 }
 const intact=await run(full(iso(-300000),[offer]),later);
 assert.equal(intact.feed.scheduledEvidence.supplementalStatus,"published");
 assert.ok(!intact.reads.includes("free-board/partial-v1"));
 for(const partial of [checkpoint(iso(-600000)),checkpoint(iso(-300000)),
   checkpoint(iso(-1000),[{...offer,observedAt:iso(-1800000)}]),checkpoint(iso(1000))]){
  const {feed}=await run(full(iso(-300000)),partial);
  assert.equal(feed.status,"empty");
  assert.equal(feed.offers.length,0);
  assert.equal(feed.checkedAt,iso(-300000));
 }
 const metadata=await run(full(iso(-1800000)),checkpoint(iso(-1000),[]));
 assert.equal(metadata.feed.status,"empty");
 assert.equal(metadata.feed.scheduledEvidence.supplementalStatus,"checkpoint");
 assert.equal(metadata.feed.offers.length,0);
 const unknown=await run(full(iso(60000)),null);
 assert.equal(unknown.feed.status,"stale");
 assert.equal(unknown.feed.checkedAt,undefined);
});

// Exact roster alias regression fixtures.
{

const now=Date.parse("2026-12-30T18:00:00Z"),iso=ms=>new Date(now+ms).toISOString();
const line={league:"NBA",player:"Test Player",playerId:"p",eventId:"e",team:"BOS",opponent:"MIA",
  eventStart:iso(3600000),market:"Points"};
const exact={player_name:line.player,player_id:"p",status:"confirmed",role:"starter"};
const alias={player_name:line.player,status:"expected"};
const team=(players,team_abbr="BOS")=>({team_abbr,status:"confirmed",updated_at:iso(-1000),players});
const run=(teams)=>confirmed(line,{games:[{event_id:"e",teams}]},
  {status:"ok",observedAt:iso(-100),records:[]},now);
test("identical exact-ID rows with a benign same-club ID-less alias retain exact confirmation",()=>{
  assert.ok(run([team([exact])]).until);
  assert.equal(run([team([exact,{...exact},alias])]).until,run([team([exact])]).until);
});
test("a wrong-club ID-less alias cannot be silently discarded",()=>{
  for(const rows of [[exact],[exact,{...exact}]])
    assert.equal(run([team(rows),team([alias],"MIA")]).reason,"player_id_conflict");
});
test("adverse aliases and conflicting exact declarations still block clearance",()=>{
  assert.equal(run([team([exact,{...exact},{...alias,status:"out"}])]).reason,"availability_hold");
  assert.ok(!run([team([exact,{...exact,role:"bench"},alias])]).until);
  assert.equal(run([team([exact,{...exact,player_id:"other"},alias])]).reason,"player_id_conflict");
  assert.ok(!run([team([exact,{...exact}], "CHI")]).until);
});

}

// Combined defensive stat integrity across live, history and retained replay.
{

const now=Date.parse("2026-12-30T18:00:00Z"),iso=ms=>new Date(now+ms).toISOString();
const row={sport:"basketball_nba",league:"NBA",eventId:"e",eventStart:iso(-86400000),
  capturedAt:now-90000000,player:"Test Player",playerId:"p",market:"Steals + Blocks",
  period:"Full game",side:"MORE",line:2.5,result:"pending"};
const box=stats=>({sport_key:row.sport,id:row.eventId,commence_time:row.eventStart,status:"final",
  stats:stats.map(([stat_type,stat_value])=>({player_id:"p",player_name:row.player,stat_type,stat_value}))});
const grade=stats=>{const r={...row};settle(r,box(stats),now);return r;};
test("NBA combined defensive totals reject an impossible partial component across history and final grading",()=>{
  for(const stats of [{blocks_steals:3,blocks:4},{blocks_steals:3,steals:4},{blocks_steals:3,blocks:-1},{blocks_steals:3,blocks:null}]){
    assert.equal(historyValue({stats},row,row.sport),undefined);
    assert.equal(grade(Object.entries(stats)).result,"pending");
  }
});
test("NBA combined defensive totals hold duplicate components and preserve legitimate totals",()=>{
  assert.equal(grade([["blocks_steals",3],["steals",1],["steals",2]]).result,"pending");
  for(const stats of [{blocks_steals:3},{blocks_steals:3,blocks:1},{blocks_steals:3,blocks:1,steals:2},{blocks:1,steals:2}]){
    assert.equal(historyValue({stats},row,row.sport),3);
    assert.equal(grade(Object.entries(stats)).actual,3);
  }
});
test("retained final research hides inconsistent combined counts without discarding independent stats",()=>{
  const state={settledHistory:[]};
  assert.equal(retainFinal(state,box([["blocks_steals",3],["blocks",4]]),row,now-1000),true);
  const offer={...row,eventId:"next",eventStart:iso(3600000),observedAt:iso(-100),tier:"standard"};
  const individual={...offer,market:"Blocks"};
  attachSettledHistory(state,[offer,individual],now);
  assert.equal(offer.settledHistory,undefined);
  assert.equal(individual.settledHistory?.mean,4);
});

}
