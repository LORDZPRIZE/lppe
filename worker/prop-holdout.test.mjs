import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
import {propHoldout} from "./prop-holdout.js";

const reference = Date.parse("2026-12-15T00:00:00Z");
const dates = ["2026-12-02T00:00:00Z","2026-12-09T00:00:00Z"].map(Date.parse);
function sample(group,game,player,p=.9) {
  const start=dates[group]+game*60000;
  return [{version:"nba-history-v1",capturedAt:start-60000,assessedAt:start-30000},{
    sport:"NBA",eventId:group+"-"+game,playerId:String(player),stat:"points",start,line:20.5,
    decisions:[{side:"more",tier:"standard",status:"pass"}],outcome:{result:"more"},
    forecasts:{stats:{more:.6},market:{more:.65},roleChallenger:{more:p}}
  }];
}

test("review needs enough games and improvement against both baselines in each completed week",()=>{
  for (const [probability,expected] of [[.9,"ready_for_review"],[.63,"keep_baseline"]]) {
    const review=propHoldout(reference);
    for (let week=0;week<2;week++) for (let game=0;game<10;game++) for (let player=0;player<3;player++) {
      review.record(...sample(week,game,player,week ? probability : .9));
    }
    const [lane]=review.summary().groups;
    assert.equal(lane.status,expected);
    assert.deepEqual(lane.cohorts.map(({games,samples})=>[games,samples]),[[10,30],[10,30]]);
  }
});

test("late, duplicate, changed versions, alternate and current-week evidence cannot inflate coverage",()=>{
  const review=propHoldout(reference);
  for (let i=0;i<40;i++) review.record(...sample(0,1,i));
  const [capture,row]=sample(1,0,0);
  review.record(capture,row);
  review.record(capture,{...row,id:"changed-provider-id"});
  review.record({...capture,assessedAt:row.start},{...row,playerId:"late"});
  review.record({...capture,version:"draft"},{...row,playerId:"other-version"});
  review.record(capture,{...row,playerId:"alt",decisions:[{side:"more",tier:"goblin"}]});
  review.record(capture,{...row,playerId:"live-week",start:reference});
  const [lane]=review.summary().groups;
  assert.equal(lane.status,"collecting");
  assert.deepEqual(lane.cohorts.map(({games,samples})=>[games,samples]),[[1,40],[1,1]]);
});

test("paired paper score uses the earliest actual assessment, regardless of archive order",()=>{
 const review=propHoldout(reference);
 const [first,row]=sample(0,0,0,.9);
 // The later sample is eligible and more confident, but must not replace the first comparable forecast.
 const later={...first,capturedAt:row.start-20000,assessedAt:row.start-10000};
 review.record(later,{...row,decisions:[{side:"more",tier:"standard",status:"eligible"}],
  forecasts:{...row.forecasts,roleChallenger:{more:.99}}});
 review.record(first,row);
 const [lane]=review.summary().groups;
 const cohort=lane.cohorts[0];
 assert.equal(cohort.samples,1);
 assert.equal(cohort.eligible,0);
 assert.equal(cohort.passed,1);
 assert.equal(cohort.meanForecast.role,.9);
 assert.equal(cohort.observedHitRate,1);
 assert.ok(Math.abs(cohort.brier.role-.01)<1e-10);
 assert.ok(Math.abs(cohort.brier.market-.1225)<1e-10);
 assert.equal(lane.cohorts[1].brier.market,null);
});

test("games receive equal weight in Brier loss while calibration means count each frozen side",()=>{
 const review=propHoldout(reference);
 for(let player=0;player<9;player++) review.record(...sample(0,0,player,.9));
 const [capture,row]=sample(0,1,0,.9);
 review.record(capture,{...row,outcome:{result:"less"}});
 const cohort=review.summary().groups[0].cohorts[0];
 assert.equal(cohort.games,2);
 assert.equal(cohort.samples,10);
 assert.ok(Math.abs(cohort.brier.role-.41)<1e-10);
 assert.ok(Math.abs(cohort.meanForecast.role-.9)<1e-10);
 assert.equal(cohort.observedHitRate,.9);
});

test("scorecard explains the matched weekly sample without adding a feed request",async ()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const source=html.slice(html.indexOf("function propHoldoutCohortText"),html.indexOf("const autoPropScorecard ="));
 assert.doesNotMatch(source,/\b(fetch|XMLHttpRequest|setInterval)\s*\(/);
 const label=vm.runInNewContext(source+"\npropHoldoutCohortText");
 const formatter=new Intl.NumberFormat("en-US",{style:"percent",maximumFractionDigits:1});
 const item={start:"2026-11-30T00:00:00Z",games:2,samples:8,eligible:1,passed:7,
   brier:{market:.235,stats:.243,role:.223},meanForecast:{role:.7},observedHitRate:.625};
 assert.match(label(item,formatter),/2 games \/ 8 sides \(1 eligible, 7 passed\)/);
 assert.match(label(item,formatter),/market 0\.235, stats 0\.243, role 0\.223/);
 assert.match(label(item,formatter),/70% vs\. 62\.5% observed/);
 assert.doesNotMatch(label({...item,samples:0},formatter),/Brier/);
});

test("calibration groups the earliest exact sides by probability and compares the same outcomes",()=>{
 const review=propHoldout(reference);
 const probabilities=[.49,.50,.59,.60,.69,.70,1];
 for (const [index,p] of probabilities.entries()) {
   const [capture,row]=sample(0,index%2,index,p);
   review.record(capture,index%2 ? {...row,outcome:{result:"less"}} : row);
 }
 const [lane]=review.summary().groups;
 const bands=lane.cohorts[0].calibration;
 assert.deepEqual(bands.map(band=>[band.samples,band.games,band.hits]),[[1,1,1],[2,2,1],[2,2,1],[2,2,1]]);
 assert.equal(bands[2].meanMarket,.65);
 assert.ok(Math.abs(bands[2].meanRole-.645)<1e-10);
 assert.equal(bands[2].observed,.5);
 assert.equal(lane.cohorts[1].calibration[0].observed,null);
 assert.equal(lane.status,"collecting");
});

test("calibration labels distinguish reported results from missing samples",async()=>{
 const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
 const source=html.slice(html.indexOf("function propCalibrationBandText"),html.indexOf("const autoPropScorecard ="));
 const label=vm.runInNewContext(source+"\npropCalibrationBandText");
 const format=new Intl.NumberFormat("en-US",{style:"percent",maximumFractionDigits:1});
 const band={lower:.6,upper:.7,samples:3,games:2,meanRole:.65,meanMarket:.58,observed:2/3};
 assert.equal(label(band,format),"60% to under 70% role forecasts: 3 sides across 2 games · role 65%, market 58%, observed 66.7%");
 assert.match(label({...band,lower:.7,upper:1},format),/^70% or higher/);
 assert.equal(label({...band,samples:0,observed:null},format),null);
});

test("eligible hit rate excludes passed sides and stays unknown for an empty cohort",()=>{
  const review=propHoldout(reference);
  const [capture,row]=sample(0,1,1);
  row.decisions[0].status="eligible";
  review.record(capture,row);
  review.record(...sample(0,1,2));
  review.record(capture,{...row,playerId:"3",outcome:{result:"less"}});
  const [week,empty]=review.summary().groups[0].cohorts;
  assert.equal(week.eligibleHits,1);
  assert.equal(week.eligibleHitRate,.5);
  assert.equal(week.observedHitRate,2/3);
  assert.equal(empty.eligibleHitRate,null);
});
