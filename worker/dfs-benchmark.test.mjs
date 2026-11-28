import {test} from "node:test";
import assert from "node:assert/strict";
import {benchmarkSummary,gradeContest,rivals} from "./dfs-benchmark.js";
import {refreshBenchmark} from "./dfs-intelligence.js";
import worker from "./lppe-api.js";

const lockAt = "2026-11-21T17:00:00Z";
const inputCutoffAt = "2026-11-21T16:45:00Z";
const settledAt = "2026-11-21T23:00:00Z";
const now = Date.parse("2026-11-22T01:00:00Z");
const ids = [1,2,3,4,5,6,7,8].map(n=>"51-"+n);
const positions = ["QB","RB","RB","WR","WR","WR","QB","QB"];
function fixture() {
  const good = ids.slice(0,7), bad = [...ids.slice(0,6),ids[7]];
  const portfolios = ["lppe",...rivals].map(engine=>({
    engine,version:"fixture-v1",capturedAt:"2026-11-21T16:50:00Z",inputCutoffAt,
    lineups:[engine === "lppe" ? good : bad],
    projections:[{id:ids[0],points:engine === "lppe" ? 10 : 7}]
  }));
  return {
    id:"41",slateId:"51",site:"fanduel",format:"classic",final:true,complete:true,lockAt,inputCutoffAt,settledAt,
    seatsFilled:3,entryLimit:2,entries:[
      {id:"1",rank:1,score:70},{id:"2",rank:2,score:40},{id:"3",rank:2,score:40}
    ],
    salaryPool:ids.map((id,i)=>({id,salary:6000,team:["A","B","C"][i%3],positions:[positions[i]]})),
    playerScores:ids.map((id,i)=>({id,score:i === 7 ? 0 : 10})),portfolios
  };
}

test("same contest and shared pre-lock inputs pair all five rivals with exact competition ties",async()=>{
  const report = await gradeContest(fixture(),"NCAAF",now);
  assert.equal(report.lppe.bestRank,1);
  assert.equal(report.lppe.firstAndAllTop10,true);
  assert.equal(report.pairs.sabersim.bestRank,2);
  assert.equal(report.lppe.top1,false);
  assert.match(report.inputSha256,/^[a-f0-9]{64}$/);
  const summary = benchmarkSummary([report]);
  for (const rival of rivals) {
    assert.equal(summary[rival].wins,1);
    assert.equal(summary[rival].ties,0);
    assert.deepEqual(summary[rival].projection,{pairedContests:1,playerObservations:1,lppeMAE:0,rivalMAE:3});
  }
});

test("paper ranks include the entire hypothetical portfolio",async()=>{
  const contest = fixture();
  const [lppe, ...others] = contest.portfolios;
  lppe.lineups.push(others[0].lineups[0]);
  for (const other of others) other.lineups.push(lppe.lineups[0]);
  const report = await gradeContest(contest,"NCAAF",now);
  assert.deepEqual(report.lppe.ranks,[1,3]);
  assert.deepEqual(report.pairs.sabersim.ranks,[3,1]);
  assert.equal(benchmarkSummary([report]).sabersim.ties,1);
  assert.equal(benchmarkSummary([report,{...report,id:"42"}]).sabersim.winRate95,null);
});

test("incomplete, unfinalized, duplicate, wrong-slate, future and inconsistent fields fail closed",async()=>{
  for (const corrupt of [
    x=>x.complete=false, x=>x.seatsFilled++, x=>x.entries[1].rank=3,
    x=>x.entries[1].id=x.entries[0].id, x=>x.settledAt="2026-11-22T05:00:00Z",
    x=>x.playerScores[0].id="53-1", x=>x.playerScores.push(x.playerScores[0])
  ]) {
    const contest = fixture();
    corrupt(contest);
    assert.equal(await gradeContest(contest,"NCAAF",now),null);
  }
});

test("missing scores or mismatched timing, position, salary, count, or engine capture remain unpaired",async()=>{
  for (const corrupt of [
    x=>x.playerScores.pop(), x=>x.portfolios[1].capturedAt=lockAt,
    x=>x.portfolios[1].inputCutoffAt="2026-11-21T16:46:00Z",
    x=>x.salaryPool[7].positions=["P"], x=>x.salaryPool[7].salary=29000,
    x=>x.portfolios[1].lineups.push(x.portfolios[0].lineups[0]),
    x=>x.portfolios.push(x.portfolios[1])
  ]) {
    const contest = fixture();
    corrupt(contest);
    const report = await gradeContest(contest,"NCAAF",now);
    assert.equal(report.pairs.sabersim,undefined);
    assert.equal(benchmarkSummary([report]).sabersim.paired,0);
  }
});

test("configured ingestion archives results idempotently and exposes aggregate status only",async t=>{
  const data = new Map(), writes = [];
  const env = {DFS_BENCHMARK_URL:"https://provider.example/benchmarks",DFS_PROVIDER_TOKEN:"fixture",
    DFS_ARCHIVE:{get:async k=>JSON.parse(data.get(k) ?? "null"),put:async(k,v)=>{writes.push(k);data.set(k,v);}}};
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    assert.equal(url.searchParams.get("sport"),"NCAAF");
    assert.equal(options.headers.Authorization,"Bearer fixture");
    return Response.json({sport:"NCAAF",contests:[fixture()]});
  });
  for (let i=0;i<2;i++) await refreshBenchmark(env,"NCAAF",now);
  assert.equal(writes.filter(key=>key.includes("/contests/")).length,1);
  const request = new Request("https://example.test/api/dfs/benchmark");
  assert.equal((await (await worker.fetch(request,{})).json()).reason,"missing_storage");
  assert.equal((await (await worker.fetch(request,{DFS_ARCHIVE:env.DFS_ARCHIVE})).json()).reason,"missing_feed");
  const response = await (await worker.fetch(request,env)).json();
  const cfb = response.statuses.find(s=>s.sport==="NCAAF");
  assert.equal(cfb.status,"graded");
  assert.equal(cfb.summary.sabersim.wins,1);
  assert.equal(cfb.reports,undefined);
  assert.equal(JSON.stringify(response).includes("fixture-v1"),false);
});
