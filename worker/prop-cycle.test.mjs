import test from "node:test";
import {PROPLINE_SPORTS} from './player-availability.js';
import {collectFreeBoard,combinedFeed} from './free-board.js';
import {publishPicks} from './prop-research-feed.js';
import assert from 'node:assert/strict';
const now=Date.parse("2026-12-14T21:15:00Z");
test("scheduled free board verifies eight supported leagues with positive evidence and rejects all holds",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
const iso=t=>new Date(now+t).toISOString();
const eventStart=iso(4*3600000);
const sportMap={...PROPLINE_SPORTS,esports:'esports'};
const players=Object.keys(sportMap);
const store=new Map(),storage={get:async()=>null,put:async()=>{}};
const reports={},cached=[];
const env={PROPLINE_API_KEY:'fixture',PRIZEPICKS_BOARD:{get:async k=>store.get(k),put:async(k,v)=>store.set(k,JSON.parse(v))}};
const fmt={hockey:['player_shots_on_goal','Shots on goal','shots_on_goal'],baseball:['batter_hits','Hits','hits'],football:['player_receptions','Receptions','receptions'],basketball:['player_points','Points','points'],esports:['player_kills','Map 1 kills','kills_map_1']};
for(const league of players) {
 const sport=sportMap[league],player='Player '+league;
 const [key,market,stat]=fmt[sport.split('_')[0]];
 reports[league]={status:'ok',records:[{athlete:player,athleteId:league,team:'BOS',eventId:league,sourceUpdatedAt:iso(-5000),status:'Active',statusCategory:'active'}]};
 const games=Array.from({length:20},(_,i)=>({event_id:String(i+1),team_abbr:'BOS',status:'final',season_type:'regular',commence_time:iso(-86400000*(i+1)),stats:{[stat]:i<14?13:9}}));
 cached.push([JSON.stringify([sport,league,league,'player'+league]),{time:now-20000,log:{player_id:league,sport_key:sport,player_name:player,games}}]);
}
store.set("availability/live/v1/"+Math.floor((now-1000)/900000),{reports,observedAt:iso(-1000)});
store.set('free-history/v1',cached);
let calls=[];
t.mock.method(globalThis,"fetch",async url=>{
 const {pathname,host}=new URL(url);
 assert.equal(host,"api.prop-line.com");
 const sport=pathname.split('/')[3],league=players.find(k=>sportMap[k]===sport);
 calls.push(pathname);
 const player='Player '+league;
 if(pathname.endsWith('/lineups')) return Response.json({games:[{event_id:league,teams:[{team_abbr:'BOS',updated_at:iso(-15000),status:'expected',players:[{player_id:league,player_name:player,role:'starter',status:'expected'}]}]}]});
 const [market]=fmt[sport.split('_')[0]];
 return Response.json([{id:league,sport_key:sport,tour:"CS2",commence_time:eventStart,home_team:'BOS',away_team:'MIA',bookmakers:(league==='nba'?['prizepicks','fanduel']:['prizepicks','fanduel','draftkings']).map(key=>({key,title:key,markets:[{key:market,last_update:iso(-5000),outcomes:['Over','Under'].map(name=>({description:player,player_id:league,point:10.5,price:name==='Over'?-180:155,book_outcome_id:name,dfs_odds_type:'standard',name}))}]}))}]);
});
const context=async(b,opt)=>{
 assert.equal(opt.cachedQuotesOnly,true);
 return {players:[{player:'Player nba',id:'123',team:'BOS',games:[12,13,12,11,9,10].map((n,i)=>({minutes:32,starter:true,date:iso(-(i+1)*86400000),values:[n,2,1,1],opponent:'MIA'}))}],schedule:[{id:42,start:eventStart,teams:['BOS','MIA']}],quotes:['MORE','LESS'].map(side=>({side,bookmakerKey:'bovada',player:'Player nba',market:'Points',line:10.5,eventId:'vendor',homeTeam:'BOS',awayTeam:'MIA',eventStart,source:'sportsbook',updatedAt:iso(-2000),americanOdds:side==='MORE'?-180:155}))};
};
for(const hold of [false,true]) {
 if(hold) for(const r of Object.values(reports)) r.records[0].statusCategory='out';
 calls=[];
 await collectFreeBoard(env,now,context,storage);
 const feed=await combinedFeed(env,()=>assert.fail(),now);
 const data=publishPicks(feed,now);

 assert.ok(!data.picks.some(o=>o.league==="CS2"));
 assert.equal(data.picks.length,hold?0:8);
 assert.equal(calls.length,12);
}
});

import worker from './lppe-api.js';
test("free scan starts after current availability cache publication even when archival fails",async t=>{
  t.mock.method(globalThis,"fetch",async()=>Response.json({players:[],count:0}));
  const events=[],tasks=[];
  const env={PROPLINE_API_KEY:"fixture",AVAILABILITY_DB:{prepare(){throw Error("offline")}},
    PRIZEPICKS_BOARD:{get:async()=>null,put:async k=>{
      if(k.startsWith("availability/live")) {await Promise.resolve();events.push("availability");}
    }},
    PRIZEPICKS_REFRESH:{getByName:()=>({fetch:async url=>{events.push(new URL(url).pathname);return new Response(null,{status:204})}})}};
  await worker.scheduled({scheduledTime:now,cron:"*/15 * * * *"},env,{waitUntil:p=>tasks.push(p)});
  await Promise.all(tasks);
  assert.ok(events.includes("availability"));
  assert.ok(events.indexOf("/research")>events.indexOf("availability"));
});

test("fresh board is persisted even when the historical tracker fails",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const writes=[],kv=new Map(),storage=new Map();
  storage.put=storage.set;
  const event={id:"nhl-game",sport_key:"hockey_nhl",commence_time:new Date(now+3600000).toISOString(),home_team:"BOS",away_team:"NYR",
    bookmakers:[{key:"prizepicks",markets:[{key:"player_shots_on_goal",last_update:new Date(now-1000).toISOString(),
      outcomes:[{name:"Over",description:"Fixture Player",point:2.5,dfs_odds_type:"standard",player_id:"p"}]}]}]};
  const provider=t.mock.method(globalThis,"fetch",async url=>Response.json(url.includes("hockey_nhl/odds")?[event]:[]));
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{
    get:async key=>{if(key==="prop-tracker/v1") {assert.ok(kv.has("free-board/v1"));throw Error("archive unavailable");}return kv.get(key);},
    put:async(key,v)=>{writes.push(key);kv.set(key,JSON.parse(v));}
  }};
  await collectFreeBoard(env,now,()=>assert.fail(),storage);
  const calls=provider.mock.callCount();
  const data=await combinedFeed(env,()=>assert.fail(),now);
  assert.equal(data.status,"current");
  assert.equal(data.offers[0].player,"Fixture Player");
  assert.equal(provider.mock.callCount(),calls);
  assert.equal(writes.filter(k=>k==="free-board/v1").length,1);
  assert.equal((await combinedFeed(env,()=>assert.fail(),now+1800000)).status,"stale");
});

import {PrizePicksRefresh} from "./lppe-api.js";
import {parseSport} from "./free-board.js";
import {priceIndex,consensus} from "./sport-checks.js";
import {comparisons} from "./board-review.js";

test("per-sport isolated collectors preserve cross-sport board despite one crashed shard",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const iso=dt=>new Date(now+dt).toISOString(),mem=new Map(),storage=new Map(),routes=[],calls=[];
  storage.put=storage.set;
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async k=>mem.get(k),put:async(k,v)=>mem.set(k,JSON.parse(v))}};
  const shards=new Map();
  env.PRIZEPICKS_REFRESH={getByName:name=>({fetch:async(url,init)=>{
    routes.push([name,new URL(url).pathname]);
    if(name==="board-publication-v1") return new Response(null,{status:204});
    if(name==="free-sport-v1/ncaam") {
      assert.ok(mem.get("free-board/partial-v1")?.offers.length);
      // A reset after the first large sports cannot block the remaining sports.
      throw Error("simulated isolate memory reset");
    }
    if(!shards.has(name)) shards.set(name,new PrizePicksRefresh({storage:new Map()},env));
    return shards.get(name).fetch(new Request(url,init));
  }})};
  const games={
    basketball_nba:"player_points",hockey_nhl:"player_shots_on_goal",football_nfl:"player_receptions"
  };
  t.mock.method(globalThis,"fetch",async url=>{
    const {pathname}=new URL(url);calls.push(pathname);
    const sport=pathname.split("/")[3],market=games[sport];
    if(!market||!pathname.endsWith("/odds")) return Response.json([]);
    return Response.json([{id:sport,sport_key:sport,commence_time:iso(4*3600000),home_team:"BOS",away_team:"MIA",bookmakers:[
      {key:"prizepicks",markets:[{key:market,last_update:iso(-1000),outcomes:[{name:"Over",description:"Player "+sport,player_id:sport,point:2.5,dfs_odds_type:"standard"}]}]}
    ]}]);
  });
  const writer=new PrizePicksRefresh({storage},env);
  await writer.fetch(new Request("https://refresh.internal/research",{method:"POST",body:String(now)}));
  const data=mem.get("free-board/v1");
  assert.equal(data.reports.ncaam,"collector failed");
  assert.ok(data.offers.some(o=>o.league==="NHL"));
  assert.ok(data.offers.some(o=>o.league==="NBA"));
  assert.equal(routes.filter(([,path])=>path==="/collect-sport").length,9);
  assert.equal(calls.filter(p=>p.endsWith("/odds")).length,8);
  const before=calls.length;
  // Prefer intact full publication; use same-slot partial recovery when it
  // is missing, without pretending coverage or expiry was extended.
  assert.equal((await combinedFeed(env,()=>assert.fail(),now)).offers.length,3);
  mem.delete("free-board/v1");
  const partial=await combinedFeed(env,()=>assert.fail(),now);
  assert.equal(partial.status,"current");
  assert.ok(partial.offers.some(o=>o.league==="NBA"));
  assert.ok(!partial.offers.some(o=>o.league==="NHL"));
  assert.equal((await combinedFeed(env,()=>assert.fail(),now+1800000)).offers.length,0);
  assert.equal(calls.length,before);
});

test("compacted live quotes preserve exact pairs, conflicts and standard line comparisons",()=>{
  const iso=dt=>new Date(now+dt).toISOString(),out=(description,point,name,more=-125)=>({description,point,name,price:name==="Over"?more:105,player_id:description});
  const market=(outcomes)=>({key:"player_points",last_update:iso(-1000),outcomes});
  const game={id:"g",sport_key:"basketball_nba",commence_time:iso(3600000),home_team:"BOS",away_team:"MIA",bookmakers:[
    {key:"fanduel",markets:[market([out("Player One",12.5,"Over"),out("Player One",12.5,"Under"),out("Unrelated",1.5,"Over"),out("Unrelated",1.5,"Under"),out("Player Two",2.5,"Over"),out("Player Two",2.5,"Under"),out("Player Two",3.5,"Over"),out("Player Two",3.5,"Under")])]},
    {key:"draftkings",markets:[market([out("Player One",12.5,"Over"),out("Player One",12.5,"Under")])]},
    {key:"prizepicks",markets:[market([{...out("Player One",10.5,"Over"),dfs_odds_type:"standard"},{...out("Player Two",2.5,"Over"),dfs_odds_type:"goblin"}])]}
  ]};
  const full=parseSport([game],"nba",now),small=parseSport([game],"nba",now,true);
  assert.deepEqual(small.lines,full.lines);
  assert.ok(small.quotes.length<full.quotes.length);
  assert.equal(small.quotes.length,6);
  for(const line of small.lines){
    assert.deepEqual(consensus(line,priceIndex(small.quotes,now),now),consensus(line,priceIndex(full.quotes,now),now));
    if(line.sides[0].tier==="standard") assert.deepEqual(comparisons(small.quotes,now)(line),comparisons(full.quotes,now)(line));
  }
});

test("quarter-hour recovery is limited to the existing shared free allowance",async t=>{
  t.mock.timers.enable({apis:["Date"],now:now+900000});
  const storage=new Map([["researchSlot",now]]);storage.put=storage.set;storage.transaction=fn=>fn(storage);
  const mem=new Map(),env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async k=>mem.get(k),put:async(k,v)=>mem.set(k,JSON.parse(v))}};
  const provider=t.mock.method(globalThis,"fetch",async()=>Response.json([]));
  const writer=new PrizePicksRefresh({storage},env);
  const close=()=>writer.fetch(new Request("https://refresh.internal/close-review",{method:"POST",body:String(now+900000)}));
  await close();
  assert.equal(mem.get("free-board/v1").slot,now);
  assert.equal(storage.get("freeBoardPublishedSlot"),now);
  assert.equal(storage.get("boardRecovery").count,1);
  assert.equal(provider.mock.callCount(),9);
  await close();
  assert.equal(provider.mock.callCount(),9);
  // A failed publication with the daily allowance already used stays closed.
  mem.clear();storage.delete("freeBoardPublishedSlot");
  storage.set("boardRecovery",{day:new Date(now).toISOString().slice(0,10),count:2,slot:now-1800000});
  await close();
  assert.equal(provider.mock.callCount(),9);
});

for(const readFails of [false,true])test("targeted withdrawal preserves other fresh sports"+(readFails?" when roster hold storage fails":""),async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  t.mock.method(globalThis,"fetch",()=>assert.fail("no extra provider requests"));
  const iso=dt=>new Date(now+dt).toISOString(),mem=new Map(),storage=new Map();
  storage.put=storage.set;
  const row=(sport,league)=>({sport,league,eventId:sport,eventStart:iso(3600000),observedAt:iso(-60000),
    player:"Fixture",market:"Points",period:"Full game",tier:"standard",side:"MORE",line:2.5});
  mem.set("free-board/v1",{checkedAt:iso(-900000),slot:now-900000,rotation:["basketball_nba","hockey_nhl"],
    offers:[row("basketball_nba","NBA"),row("hockey_nhl","NHL")],reports:{nba:"current",nhl:"current"}});
  const holdsKey="roster-holds/v1",priorHolds={nhl:[{athlete:"Held Skater"}]};
  mem.set(holdsKey,priorHolds);
  let holdWrites=0;
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{
    get:async k=>{
      if(readFails&&k===holdsKey)throw new Error("fixture cache read unavailable");
      return mem.get(k);
    },
    put:async(k,v)=>{
      if(k===holdsKey)holdWrites++;
      mem.set(k,JSON.parse(v));
    }
  }};
  let calls=0;
  await collectFreeBoard(env,now,()=>assert.fail(),storage,"coverage",{collectSport:async({league})=>{
    calls++;assert.equal(league,"nba");return {offers:[],candidates:[],report:"no events",headroom:false};
  }});
  assert.equal(calls,1);
  assert.equal(storage.get("freeBoardPublishedSlot"),now);
  assert.equal(holdWrites,readFails?0:1);
  assert.deepEqual(mem.get(holdsKey),priorHolds);
  assert.deepEqual(mem.get("free-board/v1").offers.map(o=>o.league),["NHL"]);
  assert.equal(mem.get("free-board/v1").reports.nba,"no events");
  assert.equal(mem.get("free-board/v1").offers[0].observedAt,iso(-60000));
});

test("full scan retains fresh failed-shard rows as research only, never expired or authoritatively empty rows",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  t.mock.method(globalThis,"fetch",()=>assert.fail("no extra provider requests"));
  const iso=dt=>new Date(now+dt).toISOString(),mem=new Map(),storage=new Map();
  storage.put=storage.set;
  const row=(sport,league,age,id)=>({sport,league,eventId:id,eventStart:iso(3600000),observedAt:iso(-age),
    player:"Fixture",market:"Points",period:"Full game",tier:"standard",side:"MORE",line:2.5,score:.7,confirmedUntil:now+60000});
  mem.set("free-board/v1",{checkedAt:iso(-900000),slot:now-900000,offers:[
    row("basketball_nba","NBA",60000,"fresh"),row("basketball_nba","NBA",1800000,"expired"),row("hockey_nhl","NHL",60000,"empty")]});
  const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async k=>mem.get(k),put:async(k,v)=>mem.set(k,JSON.parse(v))}};
  let calls=0;
  await collectFreeBoard(env,now,()=>assert.fail(),storage,null,{collectSport:async({league})=>{
    calls++;return {offers:[],candidates:[],report:league==="nba"?"collector failed":"no events",headroom:false};
  }});
  assert.equal(calls,9);
  const out=mem.get("free-board/v1");
  assert.deepEqual(out.offers.map(o=>o.eventId),["fresh"]);
  assert.equal(out.offers[0].observedAt,iso(-60000));
  assert.equal(out.offers[0].score,undefined);
  assert.deepEqual(out.offers[0].blockers,["refresh_failed"]);
  assert.equal(out.reports.nba,"collector failed");
});

test("independent NBA starter evidence cannot erase a roster veto",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const iso=d=>new Date(now+d).toISOString(),start=iso(3600000),player="Example Starter",sport="basketball_nba";
 const kv=new Map(),storage=new Map();storage.put=storage.set;kv.put=(k,v)=>kv.set(k,JSON.parse(v));
 kv.set("availability/live/v1/"+Math.floor(now/900000),{observedAt:iso(0),reports:{nba:{status:"ok",records:[]}}});
 const context=async()=>({schedule:[{id:77,start,teams:["BOS","MIA"]}],
   starters:[{team:"BOS",eventId:"77",start,checkedAt:iso(-1000),starters:[player,"Two","Three","Four","Five"],starterIds:[player,"Two","Three","Four","Five"].map((player,i)=>({player,id:"espn"+(i+1)}))}],
   players:[{id:"espn1",player,team:"BOS",games:[12,13,12,11,9,10].map((v,i)=>({
     date:iso(-(i+1)*86400000),minutes:32,values:[v,2,1,1],starter:true,opponent:"MIA"}))}]});
 const athlete={player_id:"a1",player_name:player,role:"starter",status:"expected"};
 const game={event_id:"evt",commence_time:start,teams:[{team_abbr:"BOS",status:"expected",updated_at:iso(-1000),players:[athlete]}]};
 const odds=[{id:"evt",sport_key:sport,commence_time:start,home_team:"BOS",away_team:"MIA",
   bookmakers:["prizepicks","fanduel","draftkings"].map(key=>({key,title:key,markets:[{
     key:"player_points",last_update:iso(-1000),outcomes:["Over","Under"].map(name=>({name,description:player,
     player_id:"a1",point:10.5,price:name==="Over"?-180:155,book_outcome_id:name,dfs_odds_type:"standard"}))}]}))}];
 t.mock.method(globalThis,"fetch",async url=>Response.json(url.endsWith("/lineups")?{games:[game]}:odds));
 const run=async()=> (await collectFreeBoard({PRIZEPICKS_BOARD:kv,PROPLINE_API_KEY:"fixture"},now,context,storage,null,{only:"nba"})).offers[0];
 assert.ok((await run()).confirmedUntil>now);
 for(const [patch,reason] of [[{},"availability_unverified"],[{player_id:"other"},"player_id_conflict"],[{minutes_limit:12},"availability_hold"]]){
   game.teams[0].players=[{...athlete,...patch}];
   game.commence_time=Object.keys(patch).length?start:iso(7200000);
   const row=await run();
   assert.equal(row.confirmedUntil,undefined);
   assert.equal(row.score,undefined);
   assert.equal(row.clearance,undefined);
   assert.ok(row.blockers.includes(reason));
 }
});

test("overlapping recovery requests claim the shared allowance only once and cannot retry after newer publication",async t=>{
  t.mock.timers.enable({apis:["Date"],now:now+900000});
  const storage=new Map([["researchSlot",now]]);
  storage.put=storage.set;
  let tail=Promise.resolve();
  storage.transaction=fn=>{
    const next=tail.then(()=>fn(storage));
    tail=next.catch(()=>{});
    return next;
  };
  const coord=new PrizePicksRefresh({storage},{PROPLINE_API_KEY:"fixture"});
  let calls=0;
  coord.refreshFreeBoard=async()=>{calls++;};
  const results=await Promise.all(Array.from({length:5},()=>coord.retryFreeBoard(now,now+900000)));
  assert.equal(results.filter(Boolean).length,1);
  assert.equal(calls,1);
  assert.equal(storage.get("boardRecovery").count,1);
  storage.delete("boardRecovery");
  storage.set("freeBoardPublishedSlot",now+900000);
  assert.equal(await coord.retryFreeBoard(now,now+900000),false);
  assert.equal(calls,1);
  storage.delete("freeBoardPublishedSlot");
  storage.transaction=async()=>{throw Error("storage unavailable")};
  assert.equal(await coord.retryFreeBoard(now,now+900000),false);
  delete storage.transaction;
  assert.equal(await coord.retryFreeBoard(now,now+900000),false);
  assert.equal(calls,1);
});
