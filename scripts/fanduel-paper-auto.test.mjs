import test from "node:test";
import assert from "node:assert/strict";
import {paperNBAReady,paperNBARecord,paperNBARetryDue,PAPER_COUNT} from "../fanduel-nba-paper-auto.js";
import {readNBAArchive} from "../fanduel-nba-review.js";

const lockAt=Date.parse("2026-12-09T00:00:00Z");
const slate={id:"137690",name:"Main · 2026-12-08",label:"Main",completeSalaryPool:true};
const now=lockAt-20*60000;
test("the paper automation runs only on a visible, verified NBA Main before lock",()=>{
  const input={enabled:true,visible:true,busy:false,slate,lockAt,now};
  assert.equal(paperNBAReady(input),true);
  for(const patch of [{enabled:false},{visible:false},{busy:true},{now:lockAt-36*60000},{now:lockAt-2*60000},
    {now:lockAt},{slate:{...slate,label:"After Hours"}},{slate:{...slate,completeSalaryPool:false}}]){
    assert.equal(paperNBAReady({...input,...patch}),false);
  }
});

test("capture requires two complete distinct legal-shape portfolios before lock and creates a readable archive",()=>{
  const portfolio=offset=>Array.from({length:PAPER_COUNT},(_,i)=>({picks:Array.from({length:9},(_,j)=>({
    slot:8-j,player:{id:"137690-"+(offset+i*9+j)}
  }))}));
  const data={simulation:{},lineups:portfolio(0),baseline:portfolio(300)};
  const input={data,slate,lockAt,startedAt:now,finishedAt:now+1000,fieldSize:1000};
  const result=paperNBARecord(input);
  assert.equal(result.automaticTop3.lineups.length,20);
  assert.equal(result.automaticTop3Baseline.capturedAt,result.automaticTop3.capturedAt);
  assert.equal(result.automaticTop3.lineups[0][0].id,"137690-8");
  assert.equal(readNBAArchive(JSON.stringify([result])).length,1);
  assert.equal(paperNBARecord({...input,finishedAt:lockAt}),null);
  assert.equal(paperNBARecord({...input,data:{...data,baseline:data.baseline.slice(1)}}),null);
  assert.equal(paperNBARecord({...input,data:{...data,simulation:undefined}}),null);
  assert.equal(paperNBARecord({...input,data:{...data,lineups:Array(20).fill(data.lineups[0])}}),null);
});


test("paper captures retry transient failures with a five-minute cooldown", () => {
  assert.equal(paperNBARetryDue(null,now),true);
  assert.equal(paperNBARetryDue(String(now),now+60_000),false);
  assert.equal(paperNBARetryDue(String(now),now+300_000),true);
  assert.equal(paperNBARetryDue("invalid",now),true);
});
