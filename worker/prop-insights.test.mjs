import test from "node:test";
import assert from "node:assert/strict";
import {audit,movement,defenses,contextEstimate,splits} from "./prop-insights.js";
import {confirmed} from "./sport-checks.js";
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
