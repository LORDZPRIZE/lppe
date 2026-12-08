import {test} from "node:test";
import assert from "node:assert/strict";
import {auditStress} from "./prop-paper-stress.mjs";

const asOf="2026-12-08T23:20:00Z";
const now=Date.parse(asOf);
const base={id:"off-1",sport:"NBA",market:"points",period:"full_game",tier:"standard",
  eventId:"g1",playerId:"p1",side:"MORE",line:25.5,source:"exact cached board",
  startAt:"2026-12-09T00:00:00Z",observedAt:"2026-12-08T23:18:00Z",
  base:{minutes:35,points:28,source:"frozen model",modelVersion:"test-fixture",observedAt:"2026-12-08T23:16:00Z"},
  availability:{status:"none_identified",source:"fixture official status",observedAt:"2026-12-08T23:17:00Z"}};
const run=(offer,extra={})=>auditStress({asOf,offers:[offer],...extra},now);
const graded=offer=>run(offer).assessments[0];

test("an apparent half-point cushion fails under the combined line and minutes stress",()=>{
  const result=graded({...base,base:{...base.base,points:26.2}});
  assert.equal(result.state,"fragile");
  assert.equal(result.scenarios.find(x=>x.scenario==="half_point_move").holds,true);
  assert.equal(result.scenarios.find(x=>x.scenario==="minutes_and_line").holds,false);
});

test("LESS uses the harder lower line and higher minutes; unchanged base is preserved",()=>{
  const result=graded({...base,side:"LESS",base:{...base.base,points:21}});
  assert.equal(result.state,"holds_under_test");
  assert.equal(result.assumptions.adverseMinutes,37);
  assert.equal(result.scenarios.find(x=>x.scenario==="minutes_and_line").line,25);
  assert.equal(result.scenarios[0].projection,21);
});

test("a modeled teammate return can reverse an otherwise durable paper result",()=>{
  const result=graded({...base,availability:{...base.availability,status:"modeled",teammateId:"p3",returnPoints:23}});
  assert.equal(result.state,"fragile");
  assert.equal(result.scenarios.find(x=>x.scenario==="teammate_returns").holds,false);
});

test("missing, stale, late, unsupported, and prospective inputs remain unassessed",()=>{
  for (const offer of [{...base,tier:"goblin"},{...base,startAt:asOf},
    {...base,observedAt:"2026-12-08T22:50:00Z"},{...base,observedAt:"2026-12-08T23:21:00Z"},
    {...base,base:null},{...base,availability:null},
    {...base,availability:{...base.availability,status:"modeled",teammateId:"p3"}}]) {
    assert.equal(graded(offer).state,"unassessed");
  }
  assert.throws(()=>auditStress({asOf:"2026-12-08T23:25:00Z",offers:[base]},now),/non-future/);
});

test("shared teammates and games are flagged without assuming independent legs",()=>{
  const availability={...base.availability,status:"modeled",teammateId:"p3",returnPoints:26};
  const a={...base,availability},b={...base,availability,id:"off-2",playerId:"p2"};
  const c={...base,id:"off-3",eventId:"g2",playerId:"p4"};
  const result=run(a,{offers:[a,b,c],paperGroups:[{name:"paper",legs:[a,b,c]}]});
  assert.equal(result.paperGroups[0].state,"dependency_flagged");
  assert.deepEqual(result.paperGroups[0].risks.map(row=>row.reasons),[["same_game","shared_teammate_return"]]);
  assert.throws(()=>run(a,{offers:[a,a]}),/Duplicate/);
  assert.throws(()=>run(a,{paperGroups:[{name:"paper",legs:[a,c]}]}),/Unknown/);
});

test("same player and threshold market are flagged even on opposite sides",()=>{
  const b={...base,side:"LESS"};
  const result=run(base,{offers:[base,b],paperGroups:[{name:"paper",legs:[base,b]}]});
  assert.deepEqual(result.paperGroups[0].risks[0].reasons,["same_game","same_player","same_player_market"]);
});
