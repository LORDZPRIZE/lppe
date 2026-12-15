import test from "node:test";
import assert from "node:assert/strict";
import {buildNBATournament,recentRateSpread,addRotations} from "../fanduel-nba-tournament.js";
import {checkPriorExports,fillFanDuelEntries,readFanDuelEntries} from "../fanduel-entry-export.js";
import {portfolioAudit,compareWinners,replayHistory} from "../fanduel-portfolio.js";
import {reviewPlayerCeilings} from "../fanduel-nba-review.js";
import {profiles} from "../fanduel-optimizer.js";

const pool=Array.from({length:60},(_,i)=>({id:"123-"+i,name:"Player "+i,team:"ABCDEFGH"[i%8],
  game:String(Math.floor((i%8)/2)),positions:[["PG","SG","SF","PF","C"][i%5]],salary:4050+i*45,
  points:24+i*.25,selection:i===10?"exclude":"available",maxExposure:i===59?40:100,recentSpread:.29}));
const header=["entry_id","contest_id","contest_name","entry_fee",...profiles.NBA.roster.map(s=>s[0])].join(",");
const template=readFanDuelEntries([header,...Array.from({length:40},(_,i)=>[i+1,"123-45","test",1,...Array(9).fill("")].join(","))].join("\n"),"NBA");

test("40 NBA tournament rosters survive a CSV round trip with global and player limits",()=>{
  const a=buildNBATournament(pool,40,2,18000,{exposure:60,fieldSize:250,bounded:true});
  assert.equal(a.lineups.length,40);
  const result=fillFanDuelEntries(template,"123-45",a.lineups);
  const restored=readFanDuelEntries(result.csv,"NBA").entries;
  assert.equal(new Set(restored.map(e=>e.rosterKey)).size,40);
  assert.ok(restored.every(e=>e.rosterKey));
  for(const p of pool) {
    const uses=result.assignments.filter(e=>e.slots.some(s=>s.playerId===p.id)).length;
    assert.ok(uses<=(p.selection==="exclude"?0:p.maxExposure===40?16:24));
  }
  assert.throws(()=>fillFanDuelEntries(template,"123-45",[a.lineups[0],a.lineups[0]]),/same players/);
  const old={contestId:"123-45",entries:[{...result.assignments[0],entryId:"90",slots:[...result.assignments[0].slots].reverse()}]};
  assert.throws(()=>checkPriorExports([old],template,"123-45",result),/already exported/);
  checkPriorExports([{...old,contestId:"123-46"}],template,"123-45",result);
  checkPriorExports([{...old,entries:result.assignments}],template,"123-45",result);
});

test("paired player P90 uses identical draws and only prior games",()=>{
  const games=[5,15,9,40].map((x,i)=>({minutes:30,values:[x,6,4],date:new Date(Date.UTC(2025,0,i+1)).toISOString()}));
  assert.equal(recentRateSpread(games.slice(0,3)),null);
  assert.ok(recentRateSpread(games)>.24);
  const [p]=addRotations([{name:"Test Player",team:"ATL"}],[{player:"Test Player",team:"ATL",games}],Date.UTC(2025,0,4));
  assert.equal(p.recentSpread,null);
  const run=recentRate=>buildNBATournament(pool,3,2,8000,{fieldSize:150,bounded:true,recentRate}).ownershipForecast;
  const a=run(false),b=run(true);
  assert.ok(a.some(p=>p.p90!==p.alternateP90));
  assert.deepEqual(a.map(p=>p.alternateP90),b.map(p=>p.p90));
  assert.deepEqual(a.map(p=>p.p90),b.map(p=>p.alternateP90));
});

test("paired loss only grades settled matching pre-lock evidence and comparison uses actual winner",()=>{
  const rows=[{entryid:"1",entryname:"A",points:"50",rank:"1",lineup:"PG John (123-1)",contestinfo:"Seats Filled",contestvalue:"2",player:"John (123-1)",fpts:"50"},
    {entryid:"2",entryname:"B (1/1)",points:"30",rank:"2",lineup:"PG Bob (123-2)",contestinfo:"Start Time",contestvalue:"2026-12-14 19:00:00 ET"}];
  const snapshot={capturedAt:"2026-12-14T23:00:00Z",lockAt:"2026-12-15T00:00:00Z",ownershipForecast:[{id:"123-1",p90:40,alternateP90:60,rateModel:"standard"}]};
  assert.deepEqual(reviewPlayerCeilings(rows,snapshot).paired,{n:1,standard:9,recent:1});
  assert.equal(reviewPlayerCeilings(rows,{...snapshot,capturedAt:snapshot.lockAt}),null);
  assert.deepEqual(compareWinners(rows,"b").winnerOnly,["John"]);
  rows[0].contestvalue="3";
  assert.equal(compareWinners(rows,"b"),null);
  assert.equal(reviewPlayerCeilings(rows,snapshot).paired,undefined);
});

test("historical replay keeps paid entries and ignores roster order",()=>{
  const picks=pool.slice(0,9).map(p=>({playerId:p.id,name:p.name}));
  const entries=[{lineup:picks,payout:.5},{lineup:[...picks].reverse(),payout:.5}];
  const record={entries,settled:true,sport:"NBA",entryFee:.25,grossWinnings:1};
  const [r]=replayHistory([record,{...record,settled:false}]);
  assert.equal(r.repeated,1);assert.equal(r.repeatedFees,.25);assert.equal(r.repeatedPrizes,.5);
  assert.equal(portfolioAudit([{lineup:null}]),null);
  assert.equal(entries.length,2);
});
