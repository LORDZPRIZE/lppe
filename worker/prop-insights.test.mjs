import test from "node:test";
import assert from "node:assert/strict";
import {audit,movement,defenses,contextEstimate,splits} from "./prop-insights.js";
import {confirmed} from "./sport-checks.js";
import {nbaExplicitGameClearance} from "./prop-evidence.js";
import {batchSensitivity} from "../fanduel-optimizer.js";
import {renderVerified} from "../verified-picks.js";
const now=Date.parse("2026-12-12T17:00Z"),iso=t=>new Date(now+t).toISOString();
const o={sport:"basketball_nba",league:"NBA",eventId:7,player:"A",playerId:"a",market:"Points",period:"Full game",tier:"standard",
  side:"MORE",line:14.5,observedAt:iso(-500),eventStart:iso(300000)};
test("confirmed bench is evidence, projected bench and scratches are not",()=>{
  const p={role:"bench",player_name:"A",player_id:"a",status:"confirmed"};
  const roster={games:[{event_id:7,teams:[{players:[p],team_abbr:"DEN",updated_at:iso(-1000),status:"confirmed"}]}]};
  const check=()=>confirmed(o,roster,{status:"ok",records:[],observedAt:iso(-500)},now);
  assert.ok(check().until>now);
  p.status="expected";assert.ok(check().reason);
  p.status="confirmed";p.role="scratch";assert.equal(check().reason,"availability_hold");
});
test("unique prior standard observation only, split direction and page display",()=>{
  const prev={...o,observedAt:iso(-60000),line:13.5};
  for(const prior of [[prev,prev],[{...prev,side:"LESS"}],[{...prev,observedAt:iso(0)}]]) {
    movement([o],prior);assert.equal(o.previous,undefined);
  }
  movement([o],[prev]);assert.equal(o.previous.line,13.5);
  const rates=splits(Array.from({length:20},(_,i)=>i),"LESS",17);
  assert.deepEqual(rates.map(r=>r.hits),[2,7,12,17]);
  const nodes={},make=()=>({children:[],append(el){this.children.push(el)},replaceChildren(){this.children=[]}});
  renderVerified({createElement:make,getElementById:k=>nodes[k]??=make()},{status:"current",checkedAt:iso(-500),picks:[],sports:["NBA"],unranked:[],missing:[],research:[
    {...o,quotes:[{at:iso(-500),book:"X",over:100,under:-110}],books:1,quoteExpiry:now+50000,history:{rates}}]},now);
  assert.match(JSON.stringify(nodes.verifiedList),/Previous line 13.5/);
  assert.match(JSON.stringify(nodes.verifiedList),/Last 20/);
});
test("completed games only, deduplication, venue and absences",()=>{
  const games=Array.from({length:4},(_,i)=>({id:i+1,date:iso(-(i+1)*86400000),season:{type:2},status:{type:{completed:i<3}},
    competitions:[{competitors:[{score:100,team:{abbreviation:"A"}},{score:90,team:{abbreviation:"B"}}]}],
    inactive:i<2?["p"]:[],club:"A",home:true}));
  const d=defenses([...games,...games],now,x=>x);
  assert.deepEqual(d.map(x=>[x.club,x.n,x.rank]),[["A",3,1],["B",3,2]]);
  const c=contextEstimate(games,[20,20,10,10],now,true,["p"]);
  assert.equal(c.similar,3);assert.equal(c.without,2);assert.ok(c.estimate>15);
});
test("calibration separates kinds and ignores unresolved outcomes and small samples",()=>{
  const row={...o,kind:"lean",consensus:.62,result:"loss"};
  const rows=Array(29).fill(row);
  assert.deepEqual(audit([...rows,{...row,result:"push"},{...row,kind:"verified"}]),[]);
  const a=audit([...rows,row]);
  assert.equal(a.length,2);assert.ok(a.every(x=>x.review&&Math.abs(x.brier-.3844)<1e-6));
});
test("paired simulation detects a one-batch reversal",()=>{
  assert.deepEqual(batchSensitivity([[8,2,10],[1,2,10],[1,2,10]]),{low:-.1,high:.25});
  assert.equal(batchSensitivity([[1,2,3]]),null);
});

import {gameReports,rollingNBA} from "./prop-insights.js";
import {settle} from "./pick-tracker.js";
test("exact NHL points and goals can settle assists without guessing missing or conflicting goals",()=>{
  const row={...o,league:"NHL",sport:"hockey_nhl",market:"Assists",line:.5,result:"pending",capturedAt:now};
  const pt={player_id:"a",player_name:"A",stat_type:"points_nhl",stat_value:2};
  const goal={...pt,stat_type:"goals",stat_value:1};
  const grade=stats=>settle(row,{id:7,sport_key:row.sport,status:"final",commence_time:o.eventStart,stats},now+7200000);
  for(const stats of [[pt],[pt,goal,goal],[pt,{...goal,player_id:"b"}],[pt,{...goal,stat_value:3}]]) {
    grade(stats);assert.equal(row.result,"pending");
  }
  grade([pt,goal]);assert.equal(row.result,"win");
});
test("NBA rolling history deduplicates, excludes future and team changes and keeps 20",async()=>{
  let saved;
  const kv={get:async()=>saved,put:async(k,s)=>saved=JSON.parse(s)};
  const p={id:"1",team:"A",games:Array.from({length:23},(_,i)=>({date:iso((1-i)*86400000),minutes:33,values:[i,1,2,3]}))};
  await rollingNBA([p],kv,now,String);
  assert.equal(p.rolling.length,20);
  assert.equal(p.rolling.at(-1)[0],2);
  p.games=p.games.slice(2,5);
  await rollingNBA([p],kv,now,String);
  assert.equal(p.rolling.length,20);
  p.team="B";
  await rollingNBA([p],kv,now,String);
  assert.equal(p.rolling.length,3);
});
test("game report preserves source date and rejects a different event or stale report",()=>{
  const r={date:iso(-1000),status:"Available",athlete:{id:"1",displayName:"A"}};
  const s={header:{id:7,competitions:[{status:{type:{state:"pre"}}}]},injuries:[{team:{abbreviation:"ABC"},injuries:[r]}]};
  const read=id=>gameReports(s,{id,date:o.eventStart},now);
  assert.equal(read(7)[0].updatedAt,r.date);
  assert.equal(read(7)[0].eventId,"7");
  assert.deepEqual(read(8),[]);
  r.date=iso(-1800000);assert.deepEqual(read(7),[]);
});

test("NBA rolling cache never fills a known internal gap or a newer missing game",async()=>{
  const games=Array.from({length:14},(_,i)=>({date:iso(-(i+1)*86400000),minutes:31,values:[i,4,5,1]}));
  for(const sample of [games.slice(1,6),[games[0],...games.slice(2,6)],games.slice(0,5)]){
    let saved;
    const kv={get:async()=>saved,put:async(k,s)=>saved=JSON.parse(s)};
    const p={id:"1",team:"A",researchGames:games};
    await rollingNBA([p],kv,now,String);
    p.researchGames=sample;
    await rollingNBA([p],kv,now,String);
    assert.equal(p.rolling.length,sample[0]!==games[0]?0:sample[1]!==games[1]?1:14);
  }
});

const localClock=value=>{
 const d=new Date(value),pad=n=>String(n).padStart(2,"0");
 return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())+"T"+pad(d.getHours())+":"+pad(d.getMinutes())+":"+pad(d.getSeconds());
};
test("NBA collector preserves exact adverse declarations with unknown clocks through independent clearance",()=>{
 const start=o.eventStart, game={id:"7",date:start}, player={id:"1",player:"A",team:"BOS"};
 const offer={eventId:"odds-7",playerId:"p1",player:"A",team:"BOS",opponent:"NYK",eventStart:start};
 const active={date:iso(-1000),status:"Available",athlete:{id:"1",displayName:"A"}};
 const summary={header:{id:"7",competitions:[{status:{type:{state:"pre"}}}]},injuries:[{team:{abbreviation:"BOS"},injuries:[active]}]};
 const ctx={schedule:[{id:"7",start,teams:["BOS","NYK"]}],players:[player],availability:{reports:[]}};
 assert.ok(nbaExplicitGameClearance(offer,{...ctx,gameReports:gameReports(summary,game,now)},now));
 for(const date of [undefined,null,localClock(now-1000),"invalid"]){
  const adverse={...active,date,status:"Questionable"};
  summary.injuries[0].injuries=[active,adverse];
  const rows=gameReports(summary,game,now);
  assert.equal(rows.length,2);
  assert.equal(rows[1].status,"Questionable");
  assert.equal(nbaExplicitGameClearance(offer,{...ctx,gameReports:rows},now),null);
  // Unknown-clock adverse rows are not transferable to another player.
  assert.ok(nbaExplicitGameClearance(offer,{...ctx,gameReports:[rows[0],{...rows[1],id:"other",player:"Someone Else"}]},now));
 }
});
test("NBA collector never accepts unknown-clock positives or non-exact game clocks",()=>{
 const game={id:"7",date:o.eventStart},r={date:iso(-1000),status:"Available",athlete:{id:"1",displayName:"A"}};
 const summary={header:{id:"7",competitions:[{status:{type:{state:"pre"}}}]},injuries:[{team:{abbreviation:"BOS"},injuries:[r]}]};
 for(const date of [undefined,null,localClock(now-1000),"invalid"]){
  r.date=date;
  assert.deepEqual(gameReports(summary,game,now),[]);
 }
 r.status="Out";
 for(const date of [iso(-1800000),iso(1000)]){
  r.date=date;
  assert.deepEqual(gameReports(summary,game,now),[]);
 }
 r.date=undefined;
 assert.deepEqual(gameReports(summary,{...game,date:localClock(Date.parse(game.date))},now),[]);
 assert.deepEqual(gameReports(summary,{...game,id:"other"},now),[]);
});
