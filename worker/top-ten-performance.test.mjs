import test from "node:test";
import assert from "node:assert/strict";
import {captureTopTen,topTenPerformance} from "./top-ten-performance.js";
import {track} from "./pick-tracker.js";
const now=Date.parse("2026-12-15T17:00Z"),iso=delta=>new Date(now+delta).toISOString();
const offer={sport:"hockey_nhl",league:"NHL",eventId:"game1",playerId:"p1",player:"Player One",eventStart:iso(600000),
  observedAt:iso(-2000),period:"Full game",market:"Shots on goal",side:"MORE",line:2.5,tier:"standard",
  consensus:{probability:.7,n:3,agree:3,spread:.01},reference:.7,books:3,quoteExpiry:now+600000,verified:false};
const box={sport_key:offer.sport,id:offer.eventId,commence_time:offer.eventStart,status:"final",
  stats:[{player_id:"p1",player_name:offer.player,stat_type:"shots_on_goal",stat_value:3}]};
test("Top 10 freezes the first exact side and excludes ungradable or expired offers",()=>{
  const state={};
  captureTopTen(state,{topTen:[offer,{...offer,line:3},{...offer,tier:"demon"},{...offer,playerId:null},
    {...offer,period:"1st period"},{...offer,market:"Unknown"},{...offer,quoteExpiry:now}]},now);
  captureTopTen(state,{topTen:[{...offer,verified:true,consensus:{probability:.85,n:3}},{...offer,line:3.5}]},now+1000);
  assert.equal(state.topTenRows.length,2);
  assert.equal(state.topTenRows[0].consensus,.7);
  assert.equal(state.topTenRows[0].verified,false);
});
test("Top 10 grades using only the tracker request already made, never adds a lookup",async()=>{
  const mem=new Map(),kv={get:async k=>mem.get(k),put:async(k,v)=>mem.set(k,JSON.parse(v))};
  let calls=0;
  const lookup=async()=>{calls++;return box;};
  const snapshot={offers:[offer,{...offer,player:"Player Two",playerId:"p2",eventId:"game2",blockers:["books_disagree"]}]};
  await track(kv,snapshot,lookup,now);
  assert.equal(calls,0);
  // Disputed props no longer enter the overall list. Preserve the
  // ungraded second event as an earlier publication in the archive.
  const archive=mem.get("prop-tracker/v1");
  assert.equal(archive.topTenRows.length,1);
  captureTopTen(archive,{topTen:[{...snapshot.offers[1],blockers:[]}]},now);
  const later={offers:[]};
  await track(kv,later,lookup,now+21600000);
  assert.equal(calls,1);
  const rows=mem.get("prop-tracker/v1").topTenRows;
  assert.equal(rows.length,2);
  assert.equal(rows[0].result,"win");
  assert.equal(rows[1].result,"pending");
  assert.equal(later.models.topTenPerformance[0].wins,1);
  assert.equal(later.models.topTenPerformance[0].pending,1);
  await track(kv,{offers:[]},lookup,now+4*86400000);
  assert.equal(calls,1);
  assert.equal(mem.get("prop-tracker/v1").topTenRows[1].result,"unresolved");
});
test("calibration separates raw outcomes from independent games, and ignores post-lock or unknown results",()=>{
  const state={};
  captureTopTen(state,{topTen:[offer,{...offer,line:3.5},{...offer,eventId:"game2",verified:true}]},now);
  const gradedAt=now+21600000;
  Object.assign(state.topTenRows[0],{result:"win",actual:3,gradedAt});
  Object.assign(state.topTenRows[1],{result:"loss",actual:3,gradedAt});
  Object.assign(state.topTenRows[2],{result:"win",actual:3,gradedAt});
  const groups=topTenPerformance(state.topTenRows,gradedAt);
  const all=groups[0];
  assert.equal(all.wins,2);assert.equal(all.losses,1);
  assert.equal(all.n,2);assert.equal(all.eventWins,2);assert.ok(Math.abs(all.brier-.09)<1e-9);
  assert.equal(groups.find(g=>g.label==="Unverified at capture").n,1);
  assert.equal(topTenPerformance(state.topTenRows,now)[0].n,0);
});
test("expired Top 10 records are archived without altering original tracker counts",async()=>{
  const mem=new Map(),kv={get:async k=>mem.get(k),put:async(k,v)=>mem.set(k,JSON.parse(v))};
  await track(kv,{offers:[offer]},()=>assert.fail(),now);
  await track(kv,{offers:[]},()=>assert.fail(),now+31*86400000);
  const state=mem.get("prop-tracker/v1");
  assert.equal(state.topTenRows.length,0);
  assert.equal(state.archivedTotals.pending,1);
  assert.ok([...mem.entries()].some(([k,v])=>k.includes("/archive/")&&v.some(r=>r.kind==="top_ten")));
});
test("first forecast per game stays fixed even if only a later side settles",()=>{
  const state={};captureTopTen(state,{topTen:[offer,{...offer,line:3.5}]},now);
  Object.assign(state.topTenRows[1],{result:"loss",actual:3,gradedAt:now+21600000});
  const all=topTenPerformance(state.topTenRows,now+21600000)[0];
  assert.equal(all.losses,1);assert.equal(all.n,0);assert.equal(all.eventCount,1);
});

test("Top Ten market accuracy excludes contradictory and future final statistics",()=>{
 const state={};
 captureTopTen(state,{topTen:[offer,{...offer,eventId:"game2"},{...offer,eventId:"game3"},{...offer,eventId:"game4"}]},now);
 const gradedAt=now+21600000;
 Object.assign(state.topTenRows[0],{result:"win",actual:3,gradedAt});
 Object.assign(state.topTenRows[1],{result:"win",actual:1,gradedAt});
 Object.assign(state.topTenRows[2],{result:"loss",actual:-1,gradedAt});
 Object.assign(state.topTenRows[3],{result:"win",actual:3,gradedAt:gradedAt+1});
 const groups=topTenPerformance(state.topTenRows,gradedAt);
 const market=groups.find(g=>g.label==="Market · NHL Shots on goal");
 assert.equal(market.recorded,4);
 assert.equal(market.wins,1);assert.equal(market.losses,0);
 assert.equal(market.pending,3);assert.equal(market.n,1);
 assert.equal(groups[0].n,1);
});

test("Top Ten paper capture and rolling diagnostics require explicit source clock offsets",()=>{
 const state={};
 const bad=[{...offer,observedAt:offer.observedAt.slice(0,-1)},{...offer,eventStart:offer.eventStart.slice(0,-1)}];
 captureTopTen(state,{topTen:bad},now);
 assert.equal(state.topTenRows.length,0);
 captureTopTen(state,{topTen:[offer]},now);
 const gradedAt=now+21600000,valid={...state.topTenRows[0],result:"win",actual:3,gradedAt};
 const rows=[valid,{...valid,eventId:"bad1",observedAt:bad[0].observedAt},{...valid,eventId:"bad2",eventStart:bad[1].eventStart}];
 const all=topTenPerformance(rows,gradedAt)[0];
 assert.equal(all.recorded,1);assert.equal(all.n,1);
});
