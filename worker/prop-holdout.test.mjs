import assert from "node:assert/strict";
import {test} from "node:test";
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
