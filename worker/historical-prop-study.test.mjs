import test from "node:test";
import assert from "node:assert/strict";
import {historicalCoverage,walkForwardResearch} from "./historical-prop-study.js";
const start=Date.parse("2026-12-01T12:00Z"),day=86400000,now=start+25*day;
function row(i,patch={}){
  const at=start+i*3600000;
  return {league:"NBA",sport:"basketball_nba",eventId:"g"+i,player:"Player A",playerId:"p1",market:"Points",side:"MORE",kind:"lean",modelVersion:"fixture-v1",tier:"standard",period:"Full game",line:10.5,consensus:.6,
    capturedAt:at,observedAt:new Date(at-5000).toISOString(),eventStart:new Date(at+60000).toISOString(),gradedAt:at+120000,actual:10,result:"loss",...patch};
}
test("retained coverage counts actual unique historical sides, not unobserved sports",()=>{
  const a=row(1),b=row(2,{league:"NFL",sport:"football_nfl",market:"Receptions"});
  const g=historicalCoverage([a,a,b,row(3,{observedAt:new Date(now).toISOString()})],now);
  assert.equal(g.length,2);assert.equal(g.find(x=>x.league==="NBA").exactSides,1);assert.deepEqual(g.find(x=>x.league==="NFL").markets,["Receptions"]);
});
test("walk-forward learns only strictly earlier settlements, retains ungraded first forecasts",()=>{
  const rows=Array.from({length:15},(_,i)=>row(i));
  let out=walkForwardResearch(rows,now)[0];assert.equal(out.n,5);assert.ok(out.trialBrier<out.marketBrier);assert.equal(out.status,"collecting");
  const later=rows.map(x=>({...x,gradedAt:now-1}));out=walkForwardResearch(later,now)[0];assert.equal(out.n,0);
  const first={...rows[0],result:"pending",actual:undefined};
  out=walkForwardResearch([first,...rows.slice(1),{...rows[0],capturedAt:rows[0].capturedAt+1000}],now)[0];
  assert.equal(out.recorded,15);assert.equal(out.settled,14);assert.equal(out.n,4);
});
test("does not pool different model versions, sports or side directions",()=>{
  const base=Array.from({length:12},(_,i)=>row(i));
  const g=walkForwardResearch([...base,row(13,{modelVersion:"different"}),row(14,{side:"LESS",result:"win"})],now);
  assert.equal(g.length,3);assert.equal(g.filter(x=>x.n>0).length,1);
});
test("coverage endpoint reads old tracker data without provider access",async t=>{
  const {default:worker}=await import("./lppe-api.js");
  t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected provider call"));
  t.mock.method(Date,"now",()=>now);
  const response=await worker.fetch(new Request("https://fixture.example/api/prizepicks/coverage"),{
    PRIZEPICKS_BOARD:{get:async()=>({rows:[row(1)]})}
  });
  const data=await response.json();
  assert.deepEqual(data.checks,{});assert.equal(data.historicalCoverage.length,1);assert.equal(data.historicalCoverage[0].league,"NBA");
});
