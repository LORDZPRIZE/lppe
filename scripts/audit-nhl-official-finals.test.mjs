import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,readFileSync,statSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {auditOfficialNhlFinals} from "./audit-nhl-official-finals.mjs";

const start="2026-12-24T03:00:00.000Z",now=Date.parse("2026-12-27T17:00:00Z"),
  captured=Date.parse("2026-12-23T20:00:00Z"),receiptAt="2026-12-24T09:00:00Z";
const date="2026-12-23",host="https://api-web.nhle.com/v1/";
const mkrow=(player_id,player,market="Shots on goal",more={})=>{
  const r={sport:"hockey_nhl",league:"NHL",event_id:"provider-game",event_start:start,player_id,player,market,
    period:"Full game",tier:"standard",side:"MORE",line:1.5,observed_at:"2026-12-23T19:59:00Z",captured_at:captured,
    model_version:"pregame-v4",result:null,...more};
  return {...r,prediction_key:JSON.stringify([r.sport,r.event_id,Date.parse(r.event_start),r.player_id,r.market,r.period,r.tier,r.side,r.line,r.model_version])};
};
const skater=(id,n,over={})=>({playerId:id,name:{default:n},toi:"15:12",sog:2,points:1,goals:0,assists:1,...over});
const goalie=(id,n,over={})=>({playerId:id,name:{default:n},toi:"60:00",saves:24,shotsAgainst:27,goalsAgainst:3,...over});
const game=(id,away,home,over={})=>({id,startTimeUTC:start,awayTeam:{id:away,abbrev:"AW"+(away===1?"Y":"X")},homeTeam:{id:home,abbrev:"HO"+(home===2?"M":"X")},gameState:"OFF",gameScheduleState:"OK",...over});
const box=(g,skaters,keepers=[])=>({...g,gameDate:date,limitedScoring:false,
  playerByGameStats:{awayTeam:{forwards:skaters,defense:[],goalies:keepers},homeTeam:{forwards:[],defense:[],goalies:[]}}});
const sourceBox=b=>({source:host+"gamecenter/"+b.id+"/boxscore",capturedAt:receiptAt,payload:b});
const g1=game(1001,1,2),g2=game(1002,3,4);
const b1=()=>box(g1,[skater(111,"A. Sample"),skater(222,"B. Example")],[goalie(333,"C. Reserve",{toi:"00:00",saves:0,shotsAgainst:0,goalsAgainst:0})]);
const b2=()=>box(g2,[skater(444,"D. Other"),skater(555,"E. Other")]);
const manifest=(a=b1(),b=b2())=>({schedules:[{source:host+"schedule/"+date,capturedAt:receiptAt,payload:{gameWeek:[{date,numberOfGames:2,games:[g1,g2]}]}}],
  boxes:[sourceBox(a),sourceBox(b)]});
const a=()=>mkrow("nhl:111","Alex Sample");
const b=()=>mkrow("nhl:222","Blake Example","Assists",{side:"LESS",line:0.5});
const audit=(rows,m=manifest())=>auditOfficialNhlFinals(rows,m,now);

test("exact UTC after local midnight, two stable athletes and official abbreviated names settle only pending immutable rows",()=>{
  const rows=[a(),b(),mkrow("nhl:111","Alex Sample","Points",{line:1}),mkrow("nhl:222","Blake Example","Points",{result:"win"})];
  const orig=structuredClone(rows),m=manifest(),saved=structuredClone(m),r=audit(rows,m);
  assert.deepEqual(r.candidates.map(x=>[x.grade.result,x.grade.actual]),[["win",2],["loss",1],["push",1]]);
  assert.equal(r.counts.pending,3);assert.equal(r.counts.ready,3);
  assert.equal(r.candidates[0].evidence.officialGameId,1001);
  assert.match(r.candidates[0].evidence.final.payloadSha256,/^[a-f0-9]{64}$/);
  assert.deepEqual(rows,orig);assert.deepEqual(m,saved);
});
test("settled athlete anchors are usable, not rewritten; exact opposing sides stay distinct",()=>{
  const rows=[{...a(),result:"loss"},b(),mkrow("nhl:222","Blake Example","Assists",{side:"MORE",line:0.5})];
  assert.deepEqual(audit(rows).candidates.map(x=>x.grade.result),["loss","win"]);
});
test("a missing same-time final, wrong start, wrong team, partial scoring or non-OFF status holds all affected groups",()=>{
  const rows=[a(),b()];
  for(const m of [
    {...manifest(),boxes:[sourceBox(b1())]},
    manifest({...b1(),startTimeUTC:"2026-12-24T03:01:00Z"}),
    manifest({...b1(),homeTeam:g2.homeTeam}),
    manifest({...b1(),limitedScoring:true}),
    manifest({...b1(),gameState:"FINAL"}),
    manifest({...b1(),gameScheduleState:"PPD"})
  ])assert.equal(audit(rows,m).counts.noExactFinal,2);
});
test("require two independent athletes, not two sides, and reject cross-game or duplicate event claims",()=>{
  assert.equal(audit([a(),mkrow("nhl:111","Alex Sample","Points")]).counts.ambiguousEvent,2);
  assert.equal(audit([a(),mkrow("nhl:444","Drew Other")]).counts.ambiguousEvent,2);
  const rows=[a(),b(),mkrow("nhl:111","Alex Sample","Points",{event_id:"other-provider"}),mkrow("nhl:222","Blake Example","Points",{event_id:"other-provider"})];
  assert.equal(audit(rows).counts.ambiguousEvent,4);
});
test("absent player and zero TOI never become losses, wins or voids",()=>{
  const r=audit([a(),b(),mkrow("nhl:999","Missing Person"),mkrow("nhl:333","Cameron Reserve","Saves",{side:"LESS",line:0.5})]);
  assert.equal(r.counts.ready,2);assert.equal(r.counts.missingPlayer,1);assert.equal(r.counts.missingStatistic,1);
});
test("missing, fractional, negative and contradictory stats stay pending; valid independent shots survive",()=>{
  for(const changes of [{assists:undefined},{assists:0.5},{assists:-1},{points:0,assists:1}]){
    const x=b1();Object.assign(x.playerByGameStats.awayTeam.forwards[1],changes);
    const r=audit([a(),b()],manifest(x));assert.equal(r.counts.ready,1);assert.equal(r.counts.missingStatistic,1);
  }
  const x=b1();x.playerByGameStats.awayTeam.forwards[0].sog=0;
  assert.equal(audit([a(),b()],manifest(x)).candidates[0].grade.actual,0);
});
test("duplicate names or athlete IDs, conflicting same-game receipts and forged sources are not usable",()=>{
  const x=b1();x.playerByGameStats.homeTeam.defense.push(skater(111,"A. Sample"));
  assert.equal(audit([a(),b()],manifest(x)).counts.noExactFinal,2);
  assert.equal(audit([a(),mkrow("nhl:222","Wrong Name")]).counts.identityConflict,2);
  const m=manifest();m.boxes.push(sourceBox({...b1(),limitedScoring:true}));
  assert.equal(audit([a(),b()],m).counts.noExactFinal,2);
  const fake=manifest();fake.boxes[0].source="https://example.test/boxscore";
  assert.throws(()=>audit([a(),b()],fake),/identity/);
});
test("different official schedule starts for the same game hold both time envelopes",()=>{
  const m=manifest();
  m.schedules.push({...m.schedules[0],payload:{gameWeek:[{date,numberOfGames:1,games:[{...g1,startTimeUTC:"2026-12-24T03:01:00Z"}]}]}});
  assert.equal(audit([a(),b()],m).counts.noExactFinal,2);
});
test("incomplete schedule counts and future or missing evidence clock fail closed",()=>{
  const x=manifest();x.schedules[0].payload.gameWeek[0].numberOfGames=3;
  assert.throws(()=>audit([a(),b()],x),/Incomplete/);
  for(const capturedAt of ["2026-12-28T00:00:00Z","2026-12-24T09:00:00",null]){
    const m=manifest();m.boxes[0].capturedAt=capturedAt;
    assert.throws(()=>audit([a(),b()],m),/receipt/);
  }
});
test("invalid archive identity or capture cannot qualify as a second participant",()=>{
  for(const bad of [{...b(),captured_at:Date.parse(start)},{...b(),prediction_key:"wrong"},{...b(),observed_at:"2026-12-23T21:00:00Z"}]){
    const r=audit([a(),bad]);assert.equal(r.counts.ready,0);assert.equal(r.counts.invalidForecast,1);
  }
  assert.throws(()=>audit([a(),a(),b()]),/Duplicate/);
});
test("CLI uses real immutable SQLite archive schema, creates private report once and changes no data",t=>{
  const d=mkdtempSync(join(tmpdir(),"lppe-nhl-test-"));t.after(()=>rmSync(d,{recursive:true,force:true}));
  const arch=join(d,"private.sqlite"),manifestPath=join(d,"receipt.json"),out=join(d,"review.json");
  const db=new DatabaseSync(arch);
  db.exec(readFileSync(new URL("../research-history/0001-paper-archive.sql",import.meta.url),"utf8"));
  const insert=db.prepare("INSERT INTO pp_paper_forecasts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  for(const r of [a(),b()])insert.run(r.prediction_key,r.sport,r.league,r.event_id,r.event_start,r.player_id,r.player,
    r.market,r.period,r.tier,r.side,r.line,r.observed_at,r.captured_at,r.model_version,0.54,2,0,1,"[]");
  db.close();
  writeFileSync(manifestPath,JSON.stringify(manifest()));
  const initial=readFileSync(arch),args=[new URL("./audit-nhl-official-finals.mjs",import.meta.url).pathname,arch,manifestPath,out,new Date(now).toISOString()];
  const run=spawnSync(process.execPath,args,{encoding:"utf8"});
  assert.equal(run.status,0,run.stderr);
  const report=JSON.parse(readFileSync(out));assert.equal(report.counts.ready,2);
  assert.equal(statSync(out).mode&0o777,0o600);
  assert.deepEqual(readFileSync(arch),initial);
  assert.notEqual(spawnSync(process.execPath,args,{encoding:"utf8"}).status,0);
  assert.deepEqual(JSON.parse(readFileSync(out)),report);
});

test("same stable athlete with two different forecast names sharing one NHL abbreviation is quarantined",()=>{
  const r=audit([a(),b(),mkrow("nhl:111","Adam Sample","Points")]);
  assert.equal(r.counts.ready,0);
  assert.equal(r.counts.identityConflict,3);
});
