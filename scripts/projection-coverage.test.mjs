import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import {AUTOMATIC_BUILD_PROJECTION_COVERAGE, projectionCoverageStatus} from "../fanduel-optimizer.js";

const player = (id,source,selection="available",points=20) => ({id,source,selection,points});

test("automatic builds require non-historical projections for at least half of the eligible pool", () => {
  const low = [
    ...Array.from({length:20},(_,i)=>player("projection-"+i,"Daily Fantasy Fuel")),
    ...Array.from({length:238},(_,i)=>player("historical-"+i,"FanDuel FPPG")),
    player("excluded","Daily Fantasy Fuel","exclude"),
    player("missing","Daily Fantasy Fuel","available",null)
  ];
  assert.equal(AUTOMATIC_BUILD_PROJECTION_COVERAGE,0.5);
  assert.deepEqual(projectionCoverageStatus(low),{
    eligible:258,projected:20,historical:238,ratio:20/258,sufficient:false
  });

  const enough = Array.from({length:20},(_,i)=>player(String(i),i<10 ? "Projection CSV" : "FanDuel FPPG"));
  assert.equal(projectionCoverageStatus(enough).sufficient,true);
});

test("the live NBA salary workflow pauses only the automatic build when projection coverage is low", async () => {
  const source=await readFile(new URL("../fanduel-ui.js",import.meta.url),"utf8");
  const start=source.indexOf("const projectionReadiness=projectionCoverageStatus(selectedPlayers)");
  const end=source.indexOf("} catch (error)",start);
  const workflow=source.slice(start,end);
  assert.match(workflow,/data\.poolType==="salary feed"[\s\S]*!projectionText[\s\S]*!projectionReadiness\.sufficient/);
  assert.match(workflow,/Automatic build paused:[\s\S]*press Build[\s\S]*else buildCurrentLineups\(\)/);
});
