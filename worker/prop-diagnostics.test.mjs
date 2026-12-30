import test from "node:test";
import assert from "node:assert/strict";
import {publishPicks} from "./prop-research-feed.js";
import {diagnose} from "./board-review.js";
import {matchup} from "./prop-matchups.js";
import {measurements} from "./prop-performance.js";
import {settle,capture,track} from "./pick-tracker.js";
import {blockerLabel,evidenceLines} from "../prop-panels.js";
import {renderTopTen} from "../verified-picks.js";
const now=Date.parse("2026-12-14T21:00Z"),iso=t=>new Date(now+t).toISOString();
const o={sport:"basketball_nba",league:"NBA",eventId:"123",player:"A Player",playerId:"p",line:10.5,
  side:"MORE",market:"Points",period:"Full game",tier:"standard",observedAt:iso(-500),eventStart:iso(1000000),
  quoteExpiry:now+10000,history:{games:6},books:2,reference:.61,consensus:{n:2,agree:2,probability:.61,spread:.01},
  blockers:["availability_unverified"],rosterIssue:"lineup_expected"};
const board=offers=>publishPicks({status:"current",checkedAt:iso(0),offers},now);
test("funnel conserves counts, independent threshold and eligibility remain separate",()=>{
  const data=board([o,{...o,player:"Other",playerId:"other",tier:"demon"},{...o,player:"Held",playerId:"held",blockers:["availability_hold"]},
    {...o,player:"Confirmed",playerId:"confirmed",confirmedUntil:now+10000,clearance:"Confirmed active",score:.61,blockers:[]},{...o,player:"Started",eventStart:iso(-1)}]);
  assert.equal(data.funnel.above,3);
  assert.equal(data.funnel.cleared,1);
  assert.equal(data.funnel.stages.at(-1).passed,1);
  for(const s of data.funnel.stages) {
    assert.equal(s.input,s.passed+s.rejected);
    assert.equal(s.reasons.reduce((n,r)=>n+r[1],0),s.rejected);
  }
  assert.deepEqual(data.leaders.awaiting.map(x=>x.player),["A Player"]);
  assert.equal(JSON.stringify(data.leaders).includes('"rank"'),false);
});
test("threshold and book replay count a game once per group and exclude future results",()=>{
  const r={...o,capturedAt:now,gradedAt:now+2000000,result:"win",actual:14,consensus:.61,prices:[["fanatics",(120/220)/(120/220+.5),-120,100,iso(-500)]]};
  const groups=measurements([r,r,{...r,eventId:"other",gradedAt:now+5000000},{...r,eventId:"push",result:"push"}],now+3000000);
  const all=groups[0].results;
  assert.equal(all.length,13);assert.equal(all[0].n,1);assert.equal(all.at(-1).n,0);
  assert.ok(Math.abs(all[0].logLoss+Math.log(.61))<1e-8);
  assert.equal(groups.find(g=>g.label==="Book · fanatics").results[0].expected,(120/220)/(120/220+.5));
});
test("role and venue weighting never changes market probability or double-counts ties",()=>{
  const rows=[8,9,10,11,12,13].map((value,i)=>({value,home:!!(i%2),playerTeam:"A",opponent:"B",unit:"minutes",volume:30,season:"2026"}));
  const result=matchup(rows,{homeName:"A",awayName:"B",line:10,sides:[{side:"less"}]});
  const {more,less,push}=result.empirical;
  assert.ok(Math.abs(more+less+push-1)<1e-9 && push>0);
  assert.equal(result.splits.find(g=>g.label==="Away").hits,1);
  assert.match(evidenceLines({...o,...result},now).join(" "),/MORE 61.0% · LESS 39.0%/);
  assert.doesNotMatch(evidenceLines(o,now+12000).join(" "),/Market ·/);
});
test("exact name beyond 30 returns all offers without unrelated spillover",()=>{
  const offers=Array.from({length:49},(_,i)=>({...o,line:i+.5}));
  assert.equal(diagnose({status:"current",offers},"A Player",now).length,49);
  assert.equal(diagnose({status:"current",offers},"Player",now).length,30);
});
test("editions preserve original lines and void only explicit matched DNP or cancellation",()=>{
  const s={rows:[]};capture(s,{offers:[o]},now);
  const later={...o,line:12.5,observedAt:iso(100)};
  capture(s,{offers:[later]},now+200);capture(s,{offers:[later]},now+300);
  assert.equal(s.rows[0].line,10.5);assert.equal(s.rows[0].editions.length,1);
  const box={id:o.eventId,sport_key:o.sport,commence_time:o.eventStart,status:"final",stats:[]};
  const r=s.rows[0];settle(r,box,now+2000000);assert.equal(r.result,"pending");
  settle(r,{...box,stats:[{player_name:o.player,player_id:"p",stat_type:"points",did_not_play:true}]},now+2000000);
  assert.equal(r.result,"void");
  const other={...r,result:"pending"};
  settle(other,{...box,status:"cancelled"},now+2000000);assert.equal(other.result,"void");
});
test("a correction observed during a pending teammate check retains the earlier grade",async()=>{
  const r={...o,capturedAt:now,result:"win",actual:12,gradedAt:now+2000000,consensus:.61,kind:"lean"};
  const state={rows:[r,{...r,player:"Another",playerId:"a",result:"pending"}]};
  await track({get:async()=>state,put:async()=>{}},{offers:[]},async()=>({status:"final",id:o.eventId,
    commence_time:o.eventStart,sport_key:o.sport,stats:[{stat_type:"points",stat_value:9,player_name:o.player,player_id:"p"}]}),now+25000000);
  assert.equal(r.result,"loss");assert.equal(r.corrections[0].result,"win");
});
import {marketStrength} from "./prop-validation.js";
import {contextEstimate} from "./prop-insights.js";
test("search preserves side agreement and suppresses unknown prior counts",()=>{
  for(const side of ["MORE","LESS"]) {
    const prices=[{book:"fanduel",over:-150,under:150,more:.6},{book:"draftkings",over:150,under:-150,more:.4},
      {book:"betmgm",over:-230,under:230,more:230/330}].map(q=>({...q,at:iso(-500)}));
    const score=side==="MORE"?.6:.4,consensus=marketStrength({prices,score},side);
    const [row]=diagnose({status:"current",offers:[{...o,side,consensus,books:prices.length,reference:score,quotes:prices,
      priceMove:{delta:.02,oldAgree:1,oldBooks:2,at:iso(-1000)}}]},"A Player",now);
    assert.match(evidenceLines(row,now).join(" "),new RegExp("agreement 1/2 → "+(side==="MORE"?2:1)+"/3"));
    delete row.priceMove.oldAgree;
    assert.doesNotMatch(evidenceLines(row,now).join(" "),/undefined|agreement/);
  }
});
test("only measured teammate minutes support a comparison and overlapping absences never stack",()=>{
  const games=[30,30,20,20].map((minutes,i)=>({minutes,inactive:i<2?["x","y"]:[],opponent:"A",nextOpponent:"A",date:iso(-1000-i)}));
  const estimate=()=>contextEstimate(games,[20,20,10,10],now,true,["x","y"]);
  assert.equal(estimate().absenceDelta,0);
  for(const g of games.slice(2)) g.played=new Set(["x","y"]);
  assert.equal(estimate().impact.minutes,10);
  assert.equal(estimate().estimate,17.5);
});
import {firstPublications,pairedScores} from "./prop-performance.js";
test("promotion preserves a distinct pregame forecast and counts once per class",()=>{
  const s={rows:[]};
  capture(s,{offers:[o]},now);
  for(const d of [100,200]) capture(s,{offers:[{...o,observedAt:iso(d),confirmedUntil:now+5000,score:.65,blockers:[],
    clearance:"Confirmed starter",consensus:{...o.consensus,probability:.65},simulation:{more:.67,less:.33}}]},now+d);
  const rows=firstPublications(s.rows);
  assert.equal(rows.length,2);
  assert.equal(rows[0].consensus,.61);
  assert.equal(rows[1].availability,"Confirmed starter");
  assert.equal(rows[1].consensus,.65);
  assert.equal(rows[1].simChance,.67);
  assert.equal(rows[1].capturedAt,now+100);
});
test("paired simulation scoring rejects future grades, pushes and repeated games",()=>{
  const row={...o,modelVersion:"v3",capturedAt:now,gradedAt:now+2000000,consensus:.6,simChance:.8,result:"win",actual:14};
  const [g]=pairedScores([row,row,{...row,eventId:"b",gradedAt:now+4000000},{...row,eventId:"c",result:"push"}],now+3000000);
  assert.equal(g.n,1);
  assert.ok(Math.abs(g.market-.16)<1e-9&&Math.abs(g.scenario-.04)<1e-9);
});

test("exact player lookup carries a current availability veto across markets and retires expired clearance",()=>{
  const positive={...o,market:"Assists",score:.64,blockers:[],rosterIssue:undefined,
    clearance:"Confirmed starter",confirmedUntil:now+5000,expiresAt:now+5000};
  const hold={...o,market:"Points",blockers:["availability_hold"],rosterIssue:"nba_official_hold"};
  const check=(offers,at=now)=>diagnose({status:"current",offers},"A Player",at);
  const held=check([positive,hold]).find(r=>r.market==="Assists");
  assert.ok(held.reasons.includes("availability_hold"));
  assert.equal(held.clearance,undefined);
  assert.equal(held.confirmedUntil,undefined);
  assert.equal(positive.clearance,"Confirmed starter");
  const expired=check([positive],now+5000)[0];
  assert.ok(expired.reasons.includes("evidence_expired"));
  assert.equal(expired.clearance,undefined);
  assert.equal(expired.confirmedUntil,undefined);
  for(const mismatch of [{eventStart:iso(1200000)},{observedAt:iso(-1800000)},{observedAt:iso(1)}]){
    assert.equal(check([positive,{...hold,...mismatch}]).find(r=>r.market==="Assists").clearance,"Confirmed starter");
  }
});

test("dashboard explanations prefer availability vetoes to superseded clearance",()=>{
  const held={...o,verified:true,confirmedUntil:now+5000,expiresAt:now+5000,
    clearance:"Confirmed starter",rosterIssue:"lineup_expected",blockers:["availability_hold","conflicting_history"]};
  assert.match(evidenceLines(held,now)[0],/An availability report flags this player/);
  assert.doesNotMatch(evidenceLines(held,now)[0],/Confirmed starter|lineup is projected/);
  assert.match(evidenceLines({...held,rosterIssue:"nba_official_hold"},now)[0],/The official NBA report flags/);
  assert.match(evidenceLines({...held,blockers:[],rosterIssue:undefined},now)[0],/Confirmed starter/);
  assert.equal(blockerLabel("full_reassessment_required"),"New availability evidence needs a full prop check");
  assert.equal(blockerLabel("evidence_expired"),"The previous evidence has expired");
  const node=()=>({children:[],append(child){this.children.push(child);},replaceChildren(){this.children=[];}});
  const nodes=new Map();
  const doc={createElement:node,getElementById:id=>{
    if(!nodes.has(id))nodes.set(id,node());
    return nodes.get(id);
  }};
  renderTopTen(doc,{topTenByTier:{standard:[held]}},now,true);
  const output=JSON.stringify(nodes.get("probabilityTopTen"));
  assert.match(output,/Unverified · Research only/);
  assert.match(output,/Saved game logs disagree on a final statistic/);
  assert.doesNotMatch(output,/Verified · Passed LPPE checks/);
});

test("ranked publication and coverage exclude expired constituent quotes and explicit expired clearance",()=>{
 const quotes=[{book:"draftkings",at:iso(-1000),over:-145,under:125,more:.57},
   {book:"fanduel",at:iso(-1000),over:-145,under:125,more:.57}];
 const base={...o,blockers:[],score:.61,quoteExpiry:now+10000,confirmedUntil:now+10000,clearance:"Confirmed active",expiresAt:now+10000,quotes};
 const stale={...base,player:"Expired price",playerId:"price",quotes:[{...quotes[0],at:iso(-1800000)},quotes[1]]};
 const expired={...base,player:"Expired clearance",playerId:"clearance",confirmedUntil:now};
 const fresh={...base,player:"Current",playerId:"current"};
 const result=board([stale,expired,fresh]);
 assert.deepEqual(result.picks.map(r=>r.player),["Current"]);
 assert.ok(!result.research.some(r=>r.player==="Expired price"));
 assert.ok(!result.topTen.some(r=>r.player==="Expired price"));
 assert.equal(result.exclusions.no_fresh_exact_quote,1);
 assert.equal(result.coverage[0].priced,2);
 assert.equal(result.coverage[0].confirmed,1);
 assert.equal(result.funnel.matched,2);
 assert.equal(result.funnel.byLeague[0].confirmed,1);
});

test("rolling score and threshold diagnostics reserve the first pregame selection and reject invalid actuals",async()=>{
  const {pairedScores}=await import('./prop-performance.js');
  const {replayThresholds}=await import('./pick-tracker.js');
  const notional={...o,modelVersion:'v3',capturedAt:now,gradedAt:now+2000000,consensus:.61,simChance:.8,
    result:'win',actual:14};
  const first={...notional,result:'pending',actual:undefined,gradedAt:undefined};
  const later={...notional,capturedAt:now+100,observedAt:iso(100)};
  const invalid={...notional,eventId:'invalid',actual:5};
  const valid={...notional,eventId:'valid',actual:14};
  const rows=[later,invalid,first,valid];const at=now+3000000;
  const overall=measurements(rows,at).find(g=>g.label==='All tracked sides').results[0];
  assert.equal(overall.n,1);assert.equal(overall.recorded,3);
  const pendingOnly=pairedScores([first,later],at)[0];
  assert.deepEqual([pendingOnly.n,pendingOnly.recorded,pendingOnly.market,pendingOnly.scenario],[0,1,null,null]);
  const trial=pairedScores(rows,at)[0];assert.equal(trial.n,1);assert.equal(trial.recorded,3);
  assert.equal(replayThresholds(rows,at)[0].n,1);assert.equal(replayThresholds(rows,at)[0].recorded,3);
  // A later selection is eligible only when the first one didn't meet this
  // predeclared threshold, never because its final was more favorable.
  const low={...first,consensus:.51};
  assert.equal(replayThresholds([low,later],at)[0].n,1);
});

test("book research diagnostics require reproducible two-sided prices and a fresh pregame observation",()=>{
  const p=(120/220)/(120/220+.5);
  const row={...o,capturedAt:now,gradedAt:now+2000000,result:'win',actual:14,consensus:.61,
    prices:[['fanduel',p,-120,100,iso(-500)],['draftkings',.99,-120,100,iso(-500)],
      ['betmgm',p,-120,100,iso(-1800000)],['bet365',p,-120,100,iso(-500).slice(0,-1)]]};
  const groups=measurements([row],now+3000000);
  assert.ok(groups.some(g=>g.label==='Book · fanduel'));
  assert.ok(!groups.some(g=>g.label==='Book · draftkings'||g.label==='Book · betmgm'||g.label==='Book · bet365'));
});

test("versioned rolling scores reject timezone-less pregame observations and event starts",async()=>{
 const {pairedScores}=await import('./prop-performance.js');
 const {replayThresholds}=await import('./pick-tracker.js');
 const row={...o,modelVersion:"v3",capturedAt:now,gradedAt:now+2000000,consensus:.61,simChance:.8,result:"win",actual:14};
 const rows=[row,{...row,eventId:"bad1",observedAt:row.observedAt.slice(0,-1)},
  {...row,eventId:"bad2",eventStart:row.eventStart.slice(0,-1)}];
 const at=now+3000000;
 for(const g of [measurements(rows,at)[0].results[0],pairedScores(rows,at)[0],replayThresholds(rows,at)[0]]){
  assert.equal(g.recorded,1);assert.equal(g.n,1);
 }
});
