import assert from "node:assert/strict";
import test from "node:test";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {makeNflSnapshot,readStoredNflSnapshots,saveNflSnapshot,selectNflSnapshot} from "../fanduel-nfl-snapshot.js";

function snapshot(slateId="main",capturedAt=1000,lockAt=capturedAt+1000) {
  const players=Array.from({length:9},(_,i)=>({id:"137393-"+i,name:"Player "+i,team:"T"+(i%4),
    positions:[i===0 ? "QB" : i===8 ? "D" : "RB"],salary:5000,points:i===8 ? null : 10+i,
    source:i===8 ? "FanDuel FPPG" : "Projection CSV",projectionUpdatedAt:"2026-12-06T12:00:00Z"}));
  const request={players,sport:"NFL",count:1,tournament:false,difference:1,highCeiling:false,options:{stack:0}};
  const result={lineups:[{picks:players.map(player=>({player}))}]};
  return makeNflSnapshot({slateId,name:"Main",capturedAt,lockAt},request,result,capturedAt+100);
}

function storage() {
  return Object.create({getItem(key){return this[key] ?? null},setItem(key,value){this[key]=value},removeItem(key){delete this[key]}});
}

test("NFL snapshot preserves pregame projections, provenance, settings and generated lineups",()=>{
  const value=snapshot();
  assert.equal(value.sport,"NFL");
  assert.equal(value.capturedAt,1000);
  assert.equal(value.finishedAt,1100);
  assert.equal(value.lockAt,2000);
  assert.equal(value.players.length,9);
  assert.equal(value.players[0].source,"Projection CSV");
  assert.equal(value.players[8].points,null);
  assert.equal(value.settings.count,1);
  assert.equal(value.lineups[0].length,9);
});

test("NFL snapshot rejects post-lock captures, duplicate IDs and malformed lineups",()=>{
  assert.throws(()=>snapshot("main",2100,2000),/pre-lock/);
  const value=snapshot();
  assert.throws(()=>makeNflSnapshot({slateId:"main",name:"Main",capturedAt:1000,lockAt:2000},
    {players:[...value.players,value.players[0]],sport:"NFL"},{lineups:[{picks:[{player:value.players[0]}]}]},1200),/duplicate player/i);
  assert.throws(()=>selectNflSnapshot([{...value,lineups:[["unknown"]]}],{slateId:"main",lockAt:2000}),/lineup/);
});

test("NFL snapshots keep the latest build per slate and cap browser storage at twelve slates",()=>{
  const store=storage();
  for (let i=0;i<12;i++) saveNflSnapshot(store,snapshot("slate-"+i,1000+i));
  saveNflSnapshot(store,snapshot("slate-3",3000));
  assert.equal(readStoredNflSnapshots(store).length,12);
  assert.equal(readStoredNflSnapshots(store)[0].slateId,"slate-3");
  saveNflSnapshot(store,snapshot("new-slate",4000));
  const remaining=readStoredNflSnapshots(store);
  assert.equal(remaining.length,12);
  assert.equal(remaining.some(item=>item.slateId==="slate-0"),false);
  assert.equal(selectNflSnapshot(remaining,{slateId:"new-slate",lockAt:5000}).slateId,"new-slate");
  assert.throws(()=>selectNflSnapshot(remaining,{slateId:"new-slate",lockAt:4999}),/exactly one/);
});

test("NFL benchmark consumes the saved pre-lock pool and scores the saved LPPE lineup",()=>{
  const positions=["QB","RB","RB","WR","WR","WR","TE","RB","DEF"];
  const players=positions.map((position,index)=>({id:"137393-"+index,name:"Player "+index,team:index<3?"A":index<6?"C":index===6?"D":"B",
    game:index<3||index===8?"A/B":"C/D",positions:[position],salary:5000,points:12+index,ceiling:15+index,
    selection:"available",source:"Projection CSV",projectionUpdatedAt:"1970-01-01T00:00:00Z"}));
  const request={players,sport:"NFL",count:1,tournament:false,difference:1,highCeiling:false,options:{stack:0}};
  const result={lineups:[{picks:players.map(player=>({player}))}]};
  const archived=makeNflSnapshot({slateId:"137393",name:"NFL Main",capturedAt:1000,lockAt:2000},request,result,1100);
  const folder=mkdtempSync(join(tmpdir(),"lppe-nfl-snapshot-"));
  try {
    writeFileSync(join(folder,"snapshot.json"),JSON.stringify([archived]));
    writeFileSync(join(folder,"actuals.csv"),"ID,Actual FPTS\n"+players.map((player,index)=>player.id+","+(20+index)).join("\n"));
    const manifest={sport:"NFL",count:1,slates:[{name:"NFL Main",snapshot:"snapshot.json",slateId:"137393",
      lockAt:new Date(2000).toISOString(),actuals:"actuals.csv"}]};
    writeFileSync(join(folder,"manifest.json"),JSON.stringify(manifest));
    const report=JSON.parse(execFileSync(process.execPath,["scripts/benchmark-nfl.mjs",join(folder,"manifest.json")],{encoding:"utf8"}));
    const saved=report.results[0].strategies.find(item=>item.strategy==="Saved LPPE build");
    assert.equal(saved.lineupScores[0],216);
    assert.match(report.results[0].provenance.sha256.snapshot,/^[a-f0-9]{64}$/);
    assert.equal(report.results[0].provenance.preLockTimestampsVerified,true);
  } finally { rmSync(folder,{recursive:true,force:true}); }
});
