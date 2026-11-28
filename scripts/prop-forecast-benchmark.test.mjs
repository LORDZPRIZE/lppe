import assert from "node:assert/strict";
import {test} from "node:test";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

test("all-sport forecast benchmark pairs exact offers, preserves ties and skips late or void evidence",async()=>{
  const dir = await mkdtemp(join(tmpdir(),"prop-benchmark-"));
  try {
    const path = join(dir,"archive.json");
    const game = {playerId:"1",eventId:"99",market:"assists",period:"full game"};
    const nba = {...game,sport:"NBA"};
    const nhl = {...game,sport:"NHL"};
    const startAt = "2026-11-23T20:00:00Z", settledAt = "2026-11-24T01:00:00Z";
    const offer = {line:3,offerObservedAt:"2026-11-23T19:40:00Z",capturedAt:"2026-11-23T19:45:00Z"};
    const a = {model:"baseline",probabilities:{more:.4,less:.4,push:.2}};
    const b = {model:"challenger",probabilities:{more:.2,less:.2,push:.6}};
    await writeFile(path,JSON.stringify({forecasts:[
      {...nba,...offer,...a}, {...nba,...offer,...b},
      {...nba,...offer,...a,line:4}, {...nba,...offer,...b,line:4,capturedAt:startAt},
      {...nhl,...offer,...a}, {...nhl,...offer,...b}
    ],outcomes:[
      {...nba,startAt,settledAt,status:"final",value:3},
      {...nhl,startAt,settledAt,status:"void"}
    ]}));
    const {status,stdout,stderr} = spawnSync(process.execPath,["scripts/benchmark-prop-forecasts.mjs",path,"baseline","challenger"],{encoding:"utf8"});
    assert.equal(status,0,stderr);
    const {groups} = JSON.parse(stdout);
    assert.equal(groups[0].paired,1);
    assert.equal(groups[0].unpaired,1);
    assert(groups[0].scores.challenger.brier < groups[0].scores.baseline.brier);
    assert.equal(groups[1].void,1);
    assert.equal(groups[1].scores,null);
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
});
