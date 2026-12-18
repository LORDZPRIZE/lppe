import test from "node:test";
import assert from "node:assert/strict";
import {propLineMarkets,propLineBooks,mappedStat,freeHeadroom,explorationSlot,sportDistributionResearch} from "./propline-markets.js";
import {parseSport,collectFreeBoard} from "./free-board.js";
import {consensus,priceIndex,evaluate,historyCheck} from "./sport-checks.js";
import {settle} from "./pick-tracker.js";
import {captureTopTen,topTenPerformance} from "./top-ten-performance.js";
const baseTime=Date.parse("2026-12-15T17:45Z"),now=Array.from({length:7},(_,i)=>baseTime+i*3600000).find(t=>explorationSlot(t)==="tennis"),iso=x=>new Date(now+x).toISOString();
const market=(key,patch={})=>({key,last_update:iso(-5000),period:null,outcomes:["Over","Under"].map(name=>({
  name,description:"Example Player",player_id:"p1",point:2.5,price:name==="Over"?-180:155,dfs_odds_type:"standard",book_outcome_id:"selection-"+name})),...patch});
const event=(sport,bookmakers)=>({id:"game1",sport_key:sport,commence_time:iso(4*3600000),home_team:"BOS",away_team:"MIA",bookmakers});
test("documented extra markets preserve exact units, reject partial periods, copy books and milestone outcomes",()=>{
  const m=market("player_field_goals_made");
  const data=parseSport([event("football_nfl",[
    {key:"prizepicks",markets:[m,market("player_pass_tds",{period:"h1"}),market("player_kicking_points",{outcomes:[{name:"3+",point:2.5,description:"Example Player"}]})]},
    {key:"bovada",markets:[m]},{key:"betonlineag",markets:[m]},{key:"draftkings",same_prices_as:"bovada",markets:[m]}
  ])],"nfl",now);
  assert.equal(data.lines.length,2);assert.equal(data.lines[0].market,"Field goals made");
  assert.equal(data.lines[0].expanded,true);assert.equal(data.quotes.length,4);
  const price=consensus(data.lines[0],priceIndex(data.quotes,now),now);
  assert.equal(price.prices.length,2);
  assert.equal(mappedStat("football_nfl","Field goals made"),"field_goals_made");
  assert.equal(mappedStat("hockey_nhl","Points"),"points_nhl");
  assert.ok(!propLineBooks.includes("caesars")&&!propLineBooks.includes("bet365")&&!propLineBooks.includes("circa"));
  const result=evaluate(data.lines[0],price,{until:now+100000,club:"BOS"},{support:price.score},now);
  assert.equal(result.score,undefined);assert.ok(result.blockers.includes("research_market_unvalidated"));
});
test("new market grade uses identical player and event, includes legitimate negative football yardage",()=>{
  const row={sport:"football_nfl",league:"NFL",player:"Example Player",playerId:"p1",eventId:"game1",eventStart:iso(1000),
    market:"Field goals made",period:"Full game",side:"MORE",line:2.5,capturedAt:now,result:"pending"};
  const box={status:"final",sport_key:row.sport,id:row.eventId,commence_time:row.eventStart,
    stats:[{stat_type:"field_goals_made",player_id:"p1",player_name:row.player,stat_value:3}]};
  settle(row,box,now+21600000);
  assert.equal(row.result,"win");
  const neg={...row,market:"Rushing yards",side:"LESS",line:2.5,result:"pending"};
  settle(neg,{...box,stats:[{...box.stats[0],stat_type:"rushing_yards",stat_value:-2}]},now+21600000);
  assert.equal(neg.result,"win");
});
test("free quota evidence is required and multi-sport rotation consumes one existing history slot",async t=>{
  const headers=new Headers({"X-Daily-Limit":"1000","X-Daily-Remaining":"200"});
  assert.ok(freeHeadroom(headers));assert.ok(!freeHeadroom(new Headers()));
  assert.ok(!freeHeadroom(new Headers({"X-Daily-Limit":"5000","X-Daily-Remaining":"200"})));
  assert.ok(!freeHeadroom(new Headers({"X-Daily-Limit":"1000","X-Daily-Remaining":"24"})));
  assert.equal(new Set(Array.from({length:7},(_,i)=>explorationSlot(now+i*3600000))).size,7);
  t.mock.method(Date,"now",()=>now);
  const calls=[],mem=new Map(),storage=new Map();
  storage.put=storage.set;
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async k=>mem.get(k),put:async(k,v)=>mem.set(k,JSON.parse(v))}};
  t.mock.method(globalThis,"fetch",async url=>{
    const u=new URL(url);calls.push(u);
    const sport=u.pathname.split("/")[3];
    if(sport.startsWith("soccer_")||sport==="tennis") {
      const m=market(sport==="tennis"?"player_aces":"player_shots");
      return Response.json([event(sport,[{key:"prizepicks",markets:[m]},{key:"bovada",markets:[m]}])],{headers});
    }
    return Response.json([],{headers});
  });
  await collectFreeBoard(env,now,()=>assert.fail(),storage);
  const snap=mem.get("free-board/v1");
  assert.equal(calls.length,10);assert.equal(snap.historyStats.exploration,1);
  assert.ok(calls.at(-1).pathname.includes(explorationSlot(now)));
  const family=explorationSlot(now).split("_")[0];
  assert.ok(snap.offers.every(o=>o.league===family.toUpperCase()&&o.marketResearch&&!o.score));
  assert.equal(snap.offers.length,2);
  assert.ok(snap.reports[family].includes("current"));
});
test("sport-specific shadow distributions score chronologically and stay separate from ranking",()=>{
  const counts=[1,0,2,1,2,0,2,3,1,2];
  const c=sportDistributionResearch(counts,1.5,"more","basketball_nba","Steals");
  const less=sportDistributionResearch(counts,1.5,"less","basketball_nba","Steals");
  assert.equal(c.kind,"poisson_count");assert.equal(c.windows,5);
  assert.ok(Math.abs(c.estimate+less.estimate-1)<1e-9);
  const y=sportDistributionResearch([10,25,40,15,65,30,24,50,38,61],35.5,"more","football_nfl","Receiving yards");
  assert.equal(y.kind,"yardage_normal");
  assert.ok(y.brier>=0&&y.brier<=1);
  assert.equal(sportDistributionResearch(counts,1,"more","basketball_nba","Steals"),null);
  const o={league:"NFL",sport:"football_nfl",market:"Field goals made",eventId:"one",playerId:"p1",player:"Example",eventStart:iso(600000),
    observedAt:iso(-1000),period:"Full game",side:"MORE",line:2.5,tier:"standard",quoteExpiry:now+6000,
    consensus:{probability:.7,n:2},history:{distributionTrial:{...c,estimate:.8}}};
  const state={};captureTopTen(state,{topTen:[o]},now);
  Object.assign(state.topTenRows[0],{result:"win",actual:3,gradedAt:now+21600000});
  const result=topTenPerformance(state.topTenRows,now+21600000)[0];
  assert.equal(result.trialScores.n,1);
  assert.ok(result.trialScores.modelBrier<result.trialScores.marketBrier);
});
test("tennis uses per-player markets only; no match-total or partial-set crossover",()=>{
  const m=market("player_aces");
  const {lines,quotes}=parseSport([event("tennis",[
    {key:"prizepicks",markets:[m,market("total_games"),market("player_games_won",{period:"s1"})]},
    {key:"draftkings",markets:[m,market("player_aces",{period:"s1"})]}
  ])],"tennis",now);
  assert.equal(lines.length,2);assert.equal(lines[0].league,"TENNIS");assert.equal(lines[0].market,"Aces");
  assert.equal(quotes.length,2);assert.equal(mappedStat("tennis","Double faults"),"dblfaults");
});
test("expansion uses no more than the original three discretionary reads with a populated history queue",async t=>{
  const headers=new Headers({"X-Daily-Limit":"1000","X-Daily-Remaining":"200"});
  t.mock.method(Date,"now",()=>now);
  const calls=[],mem=new Map(),storage=new Map();storage.put=storage.set;
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async k=>mem.get(k),put:async(k,v)=>mem.set(k,JSON.parse(v))}};
  t.mock.method(globalThis,"fetch",async url=>{
    const u=new URL(url);calls.push(u.pathname);
    const sport=u.pathname.split("/")[3];
    if(u.pathname.endsWith("/lineups"))return Response.json({games:[]},{headers});
    if(u.pathname.includes("/players/"))return Response.json(null,{headers});
    if(sport==="football_nfl") {
      const m=market("player_receptions"),rows=[1,2,3,4].map(i=>({...event(sport,["prizepicks","draftkings","fanduel"].map(key=>({key,markets:[{
        ...m,outcomes:m.outcomes.map(o=>({...o,description:"Player "+i,player_id:"p"+i}))}]}))),id:"event"+i}));
      return Response.json(rows,{headers});
    }
    return Response.json([],{headers});
  });
  await collectFreeBoard(env,now,()=>assert.fail(),storage);
  const stats=mem.get("free-board/v1").historyStats;
  assert.equal(stats.exploration,1);assert.equal(stats.calls,2);
  assert.equal(calls.filter(path=>path.includes("/players/")).length,2);
  assert.equal(calls.length,13);
});

test("one NBA payload includes all independent books while shared and copied prices count once",t=>{
  t.mock.method(globalThis,"fetch",()=>{throw Error("Unexpected request");});
  const m=market("player_threes_attempted");
  const books=["prizepicks","draftkings","fanduel","betmgm","bovada","unibet","ballybet","betparx"];
  const rows=[event("basketball_nba",[...books.map(key=>({key,markets:[m]})),{key:"fanatics",same_prices_as:"draftkings",markets:[m]}])];
  const {lines,quotes}=parseSport(rows,"nba",now,true);
  assert.equal(lines[0].expanded,true);
  assert.equal(quotes.length,14);
  assert.equal(consensus(lines[0],priceIndex(quotes,now),now).prices.length,5);
});
