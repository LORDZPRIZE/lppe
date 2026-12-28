import test from "node:test";
import assert from "node:assert/strict";
import {coverageInventory,historicalLineResearch} from "./prop-coverage-inventory.js";
import {publishPicks,normalizeResearchFeed} from "./prop-research-feed.js";

const now=Date.parse("2026-12-15T23:00:00Z");
const iso=t=>new Date(t).toISOString();
const base={league:"NFL",eventId:"1",player:"Example",market:"Receptions",period:"Full game",tier:"standard",line:4.5,
  side:"MORE",eventStart:iso(now+3600000),observedAt:iso(now-60000)};
const priced={...base,consensus:{probability:.72,n:1},quoteExpiry:now+1000};
test("coverage counts exact sides once and distinguishes missing data from unsupported feeds",()=>{
  const rows=[base,priced,{...priced,side:"LESS",quoteExpiry:now},{...priced,market:"Receiving yards",line:50.5,
    consensus:{probability:.6,n:2},confirmedUntil:now+5000,history:{games:10},score:.6},
    {...base,league:"NEW LEAGUE"}];
  const out=coverageInventory(rows,{nba:"no events"},now,o=>Number.isFinite(o.score),[priced]);
  const get=league=>out.find(o=>o.league===league);
  assert.equal(get("NFL").sides,3);
  assert.equal(get("NFL").more,2);assert.equal(get("NFL").less,1);
  assert.equal(get("NFL").priced,2);assert.equal(get("NFL").twoBooks,1);
  assert.equal(get("NFL").history,1);assert.equal(get("NFL").verified,1);assert.equal(get("NFL").topTen,1);
  assert.equal(get("NFL").markets.length,2);
  assert.equal(get("NBA").status,"no_current_rows");assert.equal(get("NBA").report,"no events");
  assert.equal(get("TENNIS").status,"not_observed");assert.equal(get("PGA").status,"not_observed");assert.equal(get("NEW LEAGUE").status,"observed");
});
test("current-line probability research uses earlier samples only and never invents results",()=>{
  const a=historicalLineResearch([1,1,1,1,1,9,9,9],4.5,"more");
  assert.equal(a.n,8);assert.equal(a.windows,3);
  assert.equal(a.fullProbability,5/12);
  assert.equal(a.recentProbability,5/9);
  assert.equal(a.scope,"retrospective_current_line");
  assert.ok(a.fullBrier>=0 && a.fullBrier<=1);
  assert.equal(historicalLineResearch([1,2,3],4.5,"more"),null);
  assert.equal(historicalLineResearch(Array(10).fill(4),4,"more"),null);
  const b=historicalLineResearch([1,1,1,1,1,9,9,9],4.5,"less");
  assert.ok(Math.abs(a.fullProbability+b.fullProbability-1)<1e-12);
});
test("availability hold cannot be bypassed by a duplicate source missing the athlete ID",()=>{
  const comparable={...priced,consensus:{probability:.72,n:2,agree:2,spread:.01}};
  const held={...comparable,playerId:"known",blockers:["availability_hold"]};
  const alternate={...comparable,player:"EXAMPLE",market:"Receiving yards"};
  const other={...comparable,player:"Other",market:"Receiving yards"};
  const result=publishPicks({status:"current",offers:[held,alternate,other]},now);
  assert.deepEqual(result.topTen.map(o=>o.player),["Other"]);
  assert.equal(result.coverageInventory.find(o=>o.league==="NFL").topTen,1);
});
test("explicit unavailable offer stays blocked across normalized event times and player casing",()=>{
  const rejected={...base,player:"EXAMPLE",eventStart:base.eventStart.replace(".000Z","+00:00"),available:false};
  assert.equal(normalizeResearchFeed({offers:[base,rejected]},now).offers.length,0);
});

test("coverage uses the same four-game research and explicit clearance gates as the scheduled comparison",()=>{
 const baseRow={...priced,sport:"basketball_nba",league:"NBA",books:2,consensus:{probability:.62,n:2,agree:2,spread:.01},
   reference:.62,history:{games:6},confirmedUntil:now+1000,clearance:"Confirmed active",blockers:[]};
 const rows=[baseRow,{...baseRow,player:"Unavailable",blockers:["injury_report_unavailable"]},
   {...baseRow,player:"No proof",clearance:undefined},{...baseRow,player:"Long sample",history:{games:10}}];
 const result=publishPicks({status:"current",offers:rows},now);
 const inventory=result.coverageInventory.find(g=>g.league==="NBA");
 assert.equal(result.funnel.withHistory,4);
 assert.equal(inventory.history,4);
 assert.equal(inventory.history8Plus,1);
 assert.equal(result.funnel.cleared,2);
 assert.equal(result.funnel.byLeague[0].confirmed,2);
 assert.equal(result.coverage[0].confirmed,2);
 assert.equal(inventory.confirmed,2);
});
