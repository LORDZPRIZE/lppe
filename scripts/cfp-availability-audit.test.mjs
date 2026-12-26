import test from "node:test";
import assert from "node:assert/strict";
import {auditCfpAvailability} from "./cfp-availability-audit.mjs";
const now=Date.parse("2026-12-30T23:20:00Z"),iso=d=>new Date(now+d).toISOString();
const event={competition:"CFP",eventId:"e1",eventStart:iso(60*60000),gameDate:"2026-12-30",home:"Example University",away:"Other College"};
const person={name:"Example Athlete",team:event.home,jersey:"11",playerId:"espn:42",verifiedAt:iso(-60000)};
const row={athlete:person.name,team:person.team,opponent:event.away,jersey:"#11",gameDate:event.gameDate,status:"Available"};
const line={league:"CFB",eventId:event.eventId,eventStart:event.eventStart,player:person.name,playerId:person.playerId,team:event.home,opponent:event.away};
const report={sourceUrl:"https://app.hdintelligence.com/?conf=CFP&source=CFP&sport=Football&type=report",stage:"game_day",publishedAt:iso(-600000),capturedAt:iso(-120000),rows:[row]};
const fresh=()=>({report:structuredClone(report),events:[{...event}],athletes:[{...person}],lines:[{...line}],injuries:{status:"ok",observedAt:iso(-60000),records:[]}});
test("only exact explicit fresh CFP positive reaches existing confirmation gate",()=>{
 const d=fresh();d.lines.push({...line,player:"Missing",playerId:"espn:99"});
 const result=auditCfpAvailability(d,now);
 assert.equal(result.cleared,1);assert.equal(result.explicitAvailable,1);
 assert.deepEqual(result.lines.map(r=>r.reason),["participation_confirmed_for_research","no_explicit_exact_report"]);
 assert.equal("verified" in result.lines[0],false);
});
test("all game-day adverse states preserve holds",()=>{
 for(const status of ["Out","Out (1st Half)","Game Time Decision"]){
  const d=fresh();d.report.rows[0].status=status;
  const r=auditCfpAvailability(d,now);assert.equal(r.explicitHolds,1);assert.equal(r.cleared,0);
 }
});
test("current source publication must be documented not inferred from capture",()=>{
 for(const patch of [{publishedAt:undefined},{publishedAt:iso(-1800000)},
  {capturedAt:iso(1)},{publishedAt:iso(-1000)}, {stage:"archive"},{sourceUrl:"https://unverified.example.com"}]){
  const d=fresh();Object.assign(d.report,patch);
  assert.equal(auditCfpAvailability(d,now).status,"blocked");
 }
});
test("mismatched fixture, competition, player, jersey, team and duplicate mappings cannot clear",()=>{
 const changes=[
  d=>d.events[0].competition="bowl",
  d=>{d.events[0].eventStart=iso(3*3600000);d.lines[0].eventStart=d.events[0].eventStart;},
  d=>d.events.push({...event,eventId:"another"}),
  d=>d.lines[0].eventStart=iso(3600001),
  d=>d.lines[0].team="Wrong Team",
  d=>d.lines[0].playerId="espn:43",
  d=>d.lines[0].player="Other Athlete",
  d=>d.report.rows[0].gameDate="2026-12-29",
  d=>d.report.rows[0].jersey="#12",
  d=>d.athletes[0].verifiedAt=iso(-86400000),
  d=>d.athletes.push({...person}),
  d=>d.athletes.push({...person,team:event.away}),
  d=>d.report.rows.push({...row,status:"Out"})
 ];
 for(const change of changes){const d=fresh();change(d);assert.equal(auditCfpAvailability(d,now).cleared,0);}
});
test("current injury holds, invalid feed and older evidence never become availability",()=>{
 for(const change of [
  d=>d.injuries.records.push({athlete:person.name,athleteId:person.playerId,team:person.team,status:"Out",statusCategory:"out",eventId:event.eventId}),
  d=>d.injuries.records.push({athlete:person.name,athleteId:person.playerId,team:person.team,status:"Questionable",statusCategory:"questionable"}),
  d=>d.injuries.status="error",
  d=>d.injuries.observedAt=iso(-1800000),
  d=>d.report.rows=[],
  d=>d.report.rows[0].status="Probable",
  d=>d.lines[0].eventId="wrong-event"
 ]){const d=fresh();change(d);assert.equal(auditCfpAvailability(d,now).cleared,0);}
});
test("exact duplicates deduplicate; audit never mutates source data",()=>{
 const d=fresh();d.report.rows.push({...row});
 const before=structuredClone(d);const r=auditCfpAvailability(d,now);
 assert.equal(r.matched,1);assert.equal(r.cleared,1);assert.deepEqual(d,before);
});
