import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import {AUTOMATIC_BUILD_PROJECTION_COVERAGE, projectionCoverageStatus} from "../fanduel-optimizer.js";

const now = Date.parse("2026-12-10T22:00:00Z");
const player = (id,source,selection="available",points=20) => ({id,source,selection,points,
  projectionUpdatedAt:"2026-12-10T21:00:00Z"});

test("automatic builds require non-historical projections for at least half of the eligible pool", () => {
  const low = [
    ...Array.from({length:20},(_,i)=>player("projection-"+i,"Daily Fantasy Fuel")),
    ...Array.from({length:238},(_,i)=>player("historical-"+i,"FanDuel FPPG")),
    player("excluded","Daily Fantasy Fuel","exclude"),
    player("missing","Daily Fantasy Fuel","available",null)
  ];
  assert.equal(AUTOMATIC_BUILD_PROJECTION_COVERAGE,0.5);
  assert.deepEqual(projectionCoverageStatus(low,now),{
    eligible:259,projected:20,ratio:20/259,sufficient:false
  });

  const enough = Array.from({length:20},(_,i)=>player(String(i),i<10 ? "Projection CSV" : "FanDuel FPPG"));
  assert.equal(projectionCoverageStatus(enough,now).sufficient,true);
  assert.equal(projectionCoverageStatus(enough,now+60*60*1000+1).sufficient,false);
  enough[0].projectionUpdatedAt=null;
  enough[1].projectionUpdatedAt="2026-12-10T22:03:00Z";
  enough[2].status="out";
  assert.deepEqual(projectionCoverageStatus(enough,now),{
    eligible:19,projected:7,ratio:7/19,sufficient:false
  });
});

test("missing or invalid points cannot inflate eligible-pool projection coverage", () => {
  const pool=[
    player("fresh","Daily Fantasy Fuel"),
    player("no-points","Daily Fantasy Fuel","available",null),
    player("negative","Daily Fantasy Fuel","available",-1),
    player("held","Daily Fantasy Fuel","exclude",null),
    {...player("out","Daily Fantasy Fuel","available",null),status:"Out"}
  ];
  assert.deepEqual(projectionCoverageStatus(pool,now),{
    eligible:3,projected:1,ratio:1/3,sufficient:false
  });
});

test("automatic salary builds use the injury-filtered pool and manual Build keeps its override", async () => {
  const source=await readFile(new URL("../fanduel-ui.js",import.meta.url),"utf8");
  const workflow=source.slice(source.indexOf("async function buildCurrentLineups"),source.indexOf("function buildVerifiedLineups"));
  assert.match(workflow,/await verifyCurrentAvailability\(\)[\s\S]*if \(sport\.value === "NBA" && loadedLiveSlate\?\.salaryFeed\)[\s\S]*projectionCoverageStatus\(poolForBuild\(\)\)[\s\S]*if \(!coverage\.sufficient\)[\s\S]*if \(automaticBuild\)[\s\S]*Provisional build/);
  assert.match(source,/build\.addEventListener\("click",event => \{\s+buildCurrentLineups\(\)/);
  assert.match(source,/function updateLiveProjections[\s\S]*?buildCurrentLineups\(null,\{automaticBuild:true\}\)/);
  assert.match(source,/async function loadPublicPool[\s\S]*?buildCurrentLineups\(null,\{automaticBuild:!requestedBuild\}\)/);
  assert.match(source,/autoLoad\.addEventListener\("click",\(\) => loadPublicPool\(false,null,"",\{requestedBuild:true\}\)\)/);
  assert.match(source,/return loadPublicPool\(false,snapshot,"",\{requestedBuild\}\)/);
  assert.match(source,/loadSavedMain\.addEventListener\("click",\(\) => loadPublicPool\(true,null,"only",\{requestedBuild:true\}\)\)/);
  assert.match(source,/async function checkNBAChanges[\s\S]*?buildCurrentLineups\([^\n]*\{automaticBuild:true\}\)/);
});
