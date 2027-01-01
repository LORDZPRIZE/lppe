import test from "node:test";
import assert from "node:assert/strict";
import {onRequestGet} from "../functions/api/nba/model.js";
import {mergePropHistory} from "./prop-evidence.js";
import {rollingNBA} from "./prop-insights.js";
import {planRotations,reconcileRotations} from "./rotation-history.js";

const now=Date.parse("2026-12-22T17:00:00Z"),iso=t=>new Date(t).toISOString();
const day=86400000, teams=["BOS","NYK"];
const game=(i)=>({date:iso(now+3600000-i*day),id:String(100+i),season:{type:2},
 status:{type:{state:i?"post":"pre",completed:!!i}},competitions:[{competitors:teams.map(abbreviation=>({team:{abbreviation}}))}]});
const games=Array.from({length:13},(_,i)=>game(i));
const player={id:"p",player:"Fixture Player",team:"BOS"};
const source=async(t,{gap=0,unknown=0,dnp=0,missingDay=0,wrongEvent=0,nonFinal=0,dfs=false}={})=>{
 t.mock.timers.enable({apis:["Date"],now});
 const old=globalThis.caches;globalThis.caches={default:{match:async()=>null,put:async()=>{}}};t.after(()=>{globalThis.caches=old});
 let calls=0;
 t.mock.method(globalThis,"fetch",async raw=>{
   calls++;
   const u=new URL(raw),date=u.searchParams.get("dates");
   if(date){
     const rows=games.filter(g=>g.date.slice(0,10).replaceAll("-","")===date);
     if(missingDay&&rows.some(g=>g.id===String(100+missingDay)))return new Response("",{status:502});
     return Response.json({events:rows});
   }
   const id=u.searchParams.get("event"),i=Number(id)-100;
   if(i===gap)return new Response("",{status:502});
   const athlete={athlete:{id:"p",displayName:player.player},starter:true,stats:["30",String(i===wrongEvent||i===nonFinal?999:i),"3","2","1-3","1","1","1"]};
   if(i===dnp)athlete.didNotPlay=true;
   const other={athlete:{id:"other",displayName:"Other Player"},starter:true,stats:["30","10","3","2","1-3","1","1","1"]};
   return Response.json({header:{id:i===wrongEvent?"wrong":id,competitions:[{status:{type:{completed:i!==nonFinal}}}]},
     boxscore:{players:[{team:{abbreviation:"BOS"},statistics:[{keys:["minutes","points","rebounds","assists","threePointFieldGoalsMade-threePointFieldGoalsAttempted","steals","blocks","turnovers"],
       athletes:i===unknown?[other]:[athlete,other]}]}]}});
 });
 const response=await onRequestGet({request:new Request("https://lppe.pages.dev/api/nba/model?"+(dfs?"dfs=1":"matchup=BOS-NYK"))});
 assert.equal(response.status,200);
 const data=await response.json();
 const result=data.players.find(p=>p.id==="p");assert.ok(result);
 assert.ok(calls<=(dfs?48:40));
 if(dfs)result.dfsGames=data.dfs.find(p=>p.id==="p").games;
 return result;
};

test("an existing targeted NBA request exposes all validated completed observations up to 30 without widening the six-game model",async t=>{
 const p=await source(t);
 assert.equal(p.games.length,6);
 assert.equal(p.researchGames.length,12);
 assert.deepEqual(p.researchGames.map(g=>g.values[0]),Array.from({length:12},(_,i)=>i+1));
});
test("wrong-event and non-final NBA summaries cannot enter the short model or research history",async t=>{
 for(const options of [{wrongEvent:1},{nonFinal:1}])await t.test(JSON.stringify(options),async child=>{
  const p=await source(child,options);
  assert.deepEqual(p.games.map(g=>g.values[0]),[2,3,4,5,6,7]);
  assert.equal(p.researchGames.length,0);
 });
});

test("DFS history also excludes wrong-event and non-final summaries",async t=>{
 for(const options of [{wrongEvent:1,dfs:true},{nonFinal:1,dfs:true}])await t.test(JSON.stringify(options),async child=>{
  const p=await source(child,options);
  assert.deepEqual(p.games.map(g=>g.values[0]),[2,3,4,5,6,7]);
  assert.deepEqual(p.dfsGames.map(g=>g.fd),[2,3,4,5,6,7].map(points=>points+1.2*3+1.5*2+3*2-1));
 });
});
test("research stops before an unknown, missing final or scoreboard gap; an explicit DNP is excluded without bridging unknowns",async t=>{
 for(const [options,expected] of [[{gap:7},6],[{unknown:7},6],[{missingDay:7},6],[{dnp:4},11]]){
   await t.test(JSON.stringify(options),async child=>{
     const p=await source(child,options);
     assert.equal(p.researchGames.length,expected);
     if(options.dnp)assert.ok(!p.researchGames.some(g=>g.values[0]===4));
   });
 }
});
test("validated long samples survive source merge and rotation cache without replacing model history",async()=>{
 const researchGames=games.slice(1).map((g,i)=>({date:g.date,minutes:30,values:[i+1,3,2,1]}));
 const model=researchGames.slice(0,6),short={...player,games:model,researchGames:researchGames.slice(0,5)};
 const long={...player,games:model,researchGames};
 const [merged]=mergePropHistory([{players:[short]},{players:[long]}]);
 assert.equal(merged.researchGames.length,12);
 const conflict={...long,researchGames:researchGames.filter((_,i)=>i!==4)};
 const [guarded]=mergePropHistory([{players:[long]},{players:[conflict]}]);
 assert.equal(guarded.researchGames.length,4);
 let saved;const kv={get:async()=>saved,put:async(k,v)=>{saved=JSON.parse(v)}};
 await rollingNBA([merged],kv,now,String);
 assert.equal(merged.rolling30.length,12);
 const matchup=new Map([["BOS-NYK",Date.parse(games[0].date)]]),schedule=[{id:"g",start:games[0].date}];
 saved=null;
 const plan=await planRotations(kv,matchup,now);
 await reconcileRotations(kv,plan,[{players:[long],schedule}],schedule,now);
 assert.equal(saved["BOS-NYK"].players[0].games.length,6);
 assert.equal(saved["BOS-NYK"].players[0].researchGames.length,12);
});

test("NBA publication uses verified long rates for both exact directions without changing the short sample or granting confirmation",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const {collectFreeBoard}=await import("./free-board.js");
 const data=new Map(),storage=new Map();storage.put=storage.set;
 const env={PROPLINE_API_KEY:"fixture",PRIZEPICKS_BOARD:{get:async k=>data.get(k),put:async(k,v)=>data.set(k,JSON.parse(v))}};
 const start=games[0].date,observed=iso(now-1000);
 const rows=[{id:"venue",sport_key:"basketball_nba",commence_time:start,home_team:"BOS",away_team:"NYK",
  bookmakers:["prizepicks","fanduel","draftkings"].map(key=>({key,title:key,markets:[{key:"player_points",last_update:observed,
    outcomes:["Over","Under"].map(name=>({description:player.player,player_id:player.id,point:6.5,
      price:name==="Over"?-180:155,book_outcome_id:name,dfs_odds_type:"standard",name}))}]}))}];
 let calls=0;
 t.mock.method(globalThis,"fetch",async url=>{calls++;assert.match(new URL(url).pathname,/\/odds$/);return Response.json(rows)});
 const history=games.slice(1).map((g,i)=>({date:g.date,minutes:30,starter:true,values:[i+1,3,2,1],opponent:"NYK"}));
 const context=(researchGames)=>async()=>({players:[{...player,games:history.slice(0,6),researchGames}],
   schedule:[{id:"actual",start,teams}],quotes:[],availability:{checkedAt:observed,reports:[]}});
 const shard=await collectFreeBoard(env,now,context(history),storage,null,{only:"nba",oddsOnly:true});
 assert.equal(calls,1);
 const more=shard.offers.find(o=>o.side==="MORE"),less=shard.offers.find(o=>o.side==="LESS");
 assert.ok(more&&less);assert.equal(more.history.games,6);
 assert.deepEqual(more.history.rates.map(r=>r.n),[5,10]);
 for(const rate of more.history.rates)assert.equal(rate.hits+less.history.rates.find(r=>r.n===rate.n).hits+rate.pushes,rate.n);
 assert.equal(shard.offers.filter(o=>o.confirmedUntil>now).length,0);
 const missing=await collectFreeBoard(env,now,context([]),storage,null,{only:"nba",oddsOnly:true});
 assert.equal(calls,2);
 assert.ok(missing.offers.every(o=>o.history?.rates?.length===0&&o.history.games===6));
});

test("separate opponent histories reach ten games per club within the same 40-request matchup budget",async t=>{
 for(const variant of ["complete","missing player","wrong event","sparse","short model"])await t.test(variant,async child=>{
   child.mock.timers.enable({apis:["Date"],now});
   const old=globalThis.caches;
   globalThis.caches={default:{match:async()=>null,put:async()=>{}}};
   child.after(()=>{globalThis.caches=old});
   const finals=teams.flatMap((club,side)=>Array.from({length:10},(_,i)=>{
     const daysAgo=variant==="sparse"&&i===9?19:i+1;
     return {...game(daysAgo),id:club+(i+1),club,points:i+1,competitions:[{competitors:[club,side?"CHI":"MIA"]
       .map(abbreviation=>({team:{abbreviation}}))}]};
   }));
   const dates=[],summaries=[];
   child.mock.method(globalThis,"fetch",async raw=>{
     const url=new URL(raw),date=url.searchParams.get("dates");
     if(date){
       dates.push(date);
       return Response.json({events:[game(0),...finals].filter(g=>g.date.slice(0,10).replaceAll("-","")===date)});
     }
     const id=url.searchParams.get("event"),g=finals.find(r=>r.id===id);
     summaries.push(id);
     const playerId=variant==="missing player"&&id==="BOS10"?"other":g.club;
     const absent=variant==="short model"&&g.club==="BOS"&&g.points>=6&&g.points<=9;
     const athlete={athlete:{id:playerId,displayName:g.club+" Player"},didNotPlay:absent,
       stats:["30",String(g.points),"2","3","1-2"]};
     return Response.json({header:{id:variant==="wrong event"&&id==="BOS10"?"other":id,
       competitions:[{status:{type:{completed:true}}}]},
       boxscore:{players:[{team:{abbreviation:g.club},statistics:[{
         keys:["minutes","points","rebounds","assists","threePointFieldGoalsMade-threePointFieldGoalsAttempted"],
         athletes:[athlete,{athlete:{id:"bench",displayName:"Bench Player"},stats:["5","1","0","0","0-0"]}]
       }]}]}});
   });
   const response=await onRequestGet({request:new Request("https://lppe.pages.dev/api/nba/model?matchup=BOS-NYK")});
   const data=await response.json();
   const selected=data.players.filter(p=>teams.includes(p.id));
   assert.equal(selected.length,2);
   assert.equal(dates.length+summaries.length,40);
   assert.deepEqual(data.researchBudget,{scheduleReads:dates.length,summaryReads:summaries.length,
     researchOnly:variant==="sparse"?0:2});
   assert.equal(new Set(summaries).size,summaries.length);
   for(const p of selected){
     if(variant==="short model"&&p.team==="BOS"){
       assert.deepEqual(p.games.map(g=>g.values[0]),[1,2,3,4,5]);
       assert.deepEqual(p.researchGames.map(g=>g.values[0]),[1,2,3,4,5,10]);
       continue;
     }
     assert.deepEqual(p.games.map(g=>g.values[0]),[1,2,3,4,5,6]);
     const expected=variant==="sparse"||p.team==="BOS"&&variant!=="complete"?9:10;
     assert.equal(p.researchGames.length,expected);
   }
 });
});

test("pregame ESPN lineup retains exact athlete and game IDs and excludes conflicting or non-game rows",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const old=globalThis.caches;globalThis.caches={default:{match:async()=>null,put:async()=>{}}};t.after(()=>{globalThis.caches=old});
 const athletes=Array.from({length:5},(_,i)=>({starter:true,athlete:{id:String(i+1),displayName:"Player "+(i+1)}}));
 const group={team:{abbreviation:"BOS"},statistics:[{athletes}]};
 const summary={header:{id:games[0].id,competitions:[{status:{type:{state:"pre"}}}]},boxscore:{players:[group]}};
 let value=summary,calls=0;
 t.mock.method(globalThis,"fetch",async raw=>{
  calls++;
  const u=new URL(raw);
  assert.equal(u.hostname,"site.api.espn.com");
  return Response.json(u.pathname.endsWith("/scoreboard")?{events:[games[0]]}:value);
 });
 const read=async v=>{value=v;calls=0;const response=await onRequestGet({request:new Request("https://lppe.pages.dev/api/nba/model?starters=1")});assert.equal(calls,2);return (await response.json()).teams;};
 const good=await read(summary);
 assert.deepEqual(good,[{team:"BOS",eventId:games[0].id,start:games[0].date,checkedAt:iso(now),starters:athletes.map(a=>a.athlete.displayName),
  starterIds:athletes.map(a=>({id:a.athlete.id,player:a.athlete.displayName}))}]);
 assert.deepEqual(await read({...summary,header:{...summary.header,id:"wrong"}}),[]);
 const withRows=rows=>({...summary,boxscore:{players:[{...group,statistics:[{athletes:rows}]}]}});
 for(const patch of [{didNotPlay:true},{active:false},{inactive:true},{status:"Expected"},{status:"Out"}, {athlete:{displayName:"Player 1"}},{athlete:{id:"2",displayName:"Player 1"}}]){
  assert.deepEqual(await read(withRows([{...athletes[0],...patch},...athletes.slice(1)])),[]);
 }
 assert.deepEqual(await read(withRows([...athletes,{...athletes[0],starter:false}])),[]);
 assert.deepEqual(await read({...summary,boxscore:{players:[{...group,team:{abbreviation:"DEN"}}]}}),[]);
});

test("pregame lineup response distinguishes partial summary transport and identity failures from verified empty evidence",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const old=globalThis.caches;globalThis.caches={default:{match:async()=>null,put:async()=>{}}};t.after(()=>{globalThis.caches=old});
 const schedule=["valid","failed","wrong","started",null].map(id=>({...games[0],id}));
 let board={events:schedule},calls=[];
 t.mock.method(globalThis,"fetch",async raw=>{
  const u=new URL(raw);calls.push(u.href);
  if(u.pathname.endsWith("/scoreboard"))return Response.json(board);
  const id=u.searchParams.get("event");
  if(id==="failed")return new Response(null,{status:503});
  return Response.json({header:{id:id==="wrong"?"other":id,competitions:[{status:{type:{state:id==="started"?"in":"pre"}}}]},
    injuries:id==="valid"?[{team:{abbreviation:"BOS"},injuries:[{athlete:{id:"p",displayName:"Fixture Player"},status:"Available",date:iso(now-1000)}]}]:[]});
 });
 const read=()=>onRequestGet({request:new Request("https://lppe.pages.dev/api/nba/model?starters=1")});
 const response=await read(),value=await response.json();
 assert.equal(response.status,200);assert.equal(calls.length,5);
 assert.equal(value.reports.length,1);assert.equal(value.reports[0].eventId,"valid");
 assert.deepEqual(value.summaryCoverage,{checkedAt:iso(now),attempted:5,requested:4,matched:1,failed:1,eventMismatch:2,notPregame:1});
 calls=[];board={events:[]};
 assert.deepEqual((await (await read()).json()).summaryCoverage,{checkedAt:iso(now),attempted:0,requested:0,matched:0,failed:0,eventMismatch:0,notPregame:0});
 assert.equal(calls.length,1);
 calls=[];board={notEvents:[]};
 assert.equal((await read()).status,502);assert.equal(calls.length,1);
});
