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
