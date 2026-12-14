import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {blockedPlayerIds,playerHeld,importPlayers,availabilityHold,availabilityHoldIds,useCurrentNBAProjection} from "../fanduel-optimizer.js";

for (const status of ["D - ankle","SUSP (league)","Not Active (coach)","not_playing: injury","Unavailable (illness)","Practice Squad"]) {
  assert.equal(availabilityHold(status),true,status);
  const player={id:"1",team:"HOU",name:"Test Runner"};
  assert.deepEqual([...availabilityHoldIds([player],[{leagueKey:"nfl",team:"HOU",athlete:player.name,status}],"NFL")],["1"]);
}
for (const status of ["Active","Available","Probable","Day off pending"]) assert.equal(availabilityHold(status),false,status);

// Exercise the actual click handler with stubbed browser and download functions.
const ui=readFileSync(new URL("../fanduel-ui.js",import.meta.url),"utf8");
const start=ui.indexOf('bulkButton.addEventListener("click"');
const end=ui.indexOf("\n});",start);
assert.ok(start>=0 && end>start);
const handler=ui.slice(start,end+4);
const riskCode=ui.slice(ui.indexOf("function checkedRisk("),ui.indexOf("function updateBulkExport("));
const riskFor=value=>Function("sport","availabilityLabel",riskCode+";return checkedRisk")({value},()=>"Active");
for (const flag of [{active:false},{isActive:false},{rosterStatus:"Practice Squad"},{injuryIndicator:"O"},{injuryStatus:"IR"},{statusCategory:"Out"}]) {
  const held={id:"A",name:"One",team:"HOU",status:"Active",...flag};
  assert.equal(playerHeld(held),true);
  assert.deepEqual([...blockedPlayerIds([{id:"A",status:"Active"},held])],["A"]);
  assert.deepEqual([...availabilityHoldIds([held],[{...flag,leagueKey:"nfl",athlete:"One",team:"HOU"}],"NFL")],["A"]);
}
assert.equal(playerHeld({status:"Active",active:true}),false);
const pool=importPlayers("Id,Name,Position,Salary,Team,FPPG,Active\n1,One,RB,5000,HOU,9,false\n2,Two,RB,5100,HOU,10,true","", "NFL");
assert.deepEqual(pool.players.map(p=>p.selection),["exclude","available"]);
const row={picks:[{player:{name:"One",id:"1",source:"Projection CSV"}}]};
assert.match(riskFor("NBA")([row,row]),/2\/2.*unverified/);
row.picks[0].player.projectionUpdatedAt=new Date(0).toISOString();
assert.throws(()=>riskFor("NBA")([row]),/expired/);
assert.equal(riskFor("NFL")([row]),"");
async function run(age,sport="NBA",historicalPoints=22) {
  let click,downloads=0;
  const player={id:"1",name:"Test",source:"Daily Fantasy Fuel",historicalPoints,
    projectionUpdatedAt:age===null?null:new Date(Date.now()-age).toISOString()};
  const lineups=[{picks:[{player}]}];
  const noop=()=>{};
  const env={checkedRisk:riskFor(sport),bulkButton:{addEventListener:(_,fn)=>click=fn},lineups,checkedLineups:new Set(lineups),
    bulkTemplate:{sport},bulkContest:{value:"1"},updateBulkExport:noop,slateLockAt:Infinity,
    fillFanDuelEntries:()=>({count:1}),availabilityLeagueForSport:{NBA:"nba",NFL:"nfl"},
    verifyCurrentAvailability:async()=>{},poolForBuild:()=>[useCurrentNBAProjection(player)],
    useCurrentNBAProjection,downloadCSV:()=>downloads++,updateExactExportHistory:noop,
    removeIneligibleLineups:noop,bulkUpcoming:{},bulkStatus:{}};
  Function(...Object.keys(env),'"use strict";let bulkBusy;'+handler)(...Object.values(env));
  await click();
  if (!downloads) assert.match(env.bulkStatus.textContent,/Projection expired|held out/);
  return downloads;
}
assert.equal(await run(60000),1);
for (const age of [7200001,null,-180000]) assert.equal(await run(age),0);
assert.equal(await run(7300000,"NBA",null),0);
assert.equal(await run(7300000,"NFL"),1);

const refreshSource=ui.slice(ui.indexOf("async function refreshSavedProjections("),ui.indexOf("async function loadPublicPool("));
const refreshWith=fetch=>Function("fetch",refreshSource+";return refreshSavedProjections")(fetch);
const now=Date.now(),signal=new AbortController().signal;
const saved={poolType:"salary feed",label:"Main",date:"2026-12-14",lockAt:now+3600000,projectionCoverage:{updatedAt:new Date(now-8000000).toISOString()}};
const current={...saved,players:Array.from({length:9},(_,i)=>({id:"123-"+i})),listedPlayerCount:9,projectionCoverage:{matched:5,updatedAt:new Date(now-30000).toISOString()}};
const update=data=>refreshWith(async()=>({ok:true,json:async()=>data}))(saved,"123",signal,now);
assert.equal(await update(current),current);
for(const invalid of [{date:"2026-12-13"},{lockAt:now},{listedPlayerCount:10},{players:Array(9).fill({id:"124-1"})},{projectionCoverage:saved.projectionCoverage}])
  assert.equal(await update({...current,...invalid}),saved);
let calls=0;
const unavailable=refreshWith(async()=>{calls++;throw Error("offline")});
assert.equal(await unavailable(current,"123",signal,now),current);
assert.equal(calls,0);
assert.equal(await unavailable(saved,"123",signal,now),saved);
assert.equal(calls,1);
